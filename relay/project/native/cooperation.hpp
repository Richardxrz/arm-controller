#pragma once

#include <QByteArray>
#include <QByteArrayView>
#include <QCryptographicHash>
#include <QLocale>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <limits>
#include <optional>
#include <utility>
#include <vector>

// Qt 保存端独立校验 .relaycoop v1。仅允许固定字段和环境读数，不拟合或推断时钟关系。
namespace relay::cooperation {
inline constexpr qsizetype maxBytes = 12 * 1024 * 1024;
inline constexpr qsizetype maxHeaderBytes = 128 * 1024;
inline constexpr int maxPoints = 300000;
struct Summary { int sources = 0, points = 0, marks = 0; };

namespace detail {
inline constexpr double maxMs = 9007199254740991.0;

// 固定顺序、无空白、无转义。游标只在精确匹配后移动，不拆分整份文件或建立 JSON 树。
struct Reader {
    QByteArrayView input;
    bool take(QByteArrayView word) {
        if(!input.startsWith(word)) return false;
        input.slice(word.size());
        return true;
    }
    bool take(char c) {
        if(!input.startsWith(c)) return false;
        input.slice(1);
        return true;
    }
    static bool digit(char c) { return c >= '0' && c <= '9'; }
    bool natural(quint32 &out) {
        if(input.isEmpty() || !digit(input.front())) return false;
        quint64 value = 0;
        qsizetype n = 0;
        while(n < input.size() && digit(input[n])) {
            value = value * 10 + (input[n++] - '0');
            if(value > 0xffffffffULL || (n > 1 && input.front() == '0')) return false;
        }
        out = quint32(value);
        input.slice(n);
        return true;
    }
    bool positive(int &out, int limit = 0x7fffffff) {
        quint32 n;
        if(!natural(n) || !n || n > quint32(limit)) return false;
        out = int(n);
        return true;
    }
    // .relayio 保留 -0，配置中的零由 JSON.stringify 写成 0。
    bool number(double &out, bool signedZero = false) {
        qsizetype n = 0;
        while(n < input.size()) {
            const char c = input[n];
            if(!digit(c) && c != '-' && c != '+' && c != '.' && c != 'e') break;
            if(++n > 25) return false;
        }
        if(!n) return false;
        const auto raw = input.first(n);
        input.slice(n);
        const bool negative = raw.front() == '-';
        const auto digits = raw.sliced(negative ? 1 : 0);
        if(digits.isEmpty() || !digit(digits.front())) return false;
        // 15 位以内的原样十进制整数能精确表示，不必逐点分配新字符串。
        if(digits.size() <= 15 && std::all_of(digits.begin(), digits.end(), digit)) {
            if(digits.front() == '0' && (digits.size() > 1 || (negative && !signedZero))) return false;
            out = 0;
            for(char c : digits) out = out * 10 + (c - '0');
            if(negative) out = -out;
            return true;
        }
        bool ok = false;
        out = raw.toDouble(&ok);
        if(!ok || !std::isfinite(out) || out == 0) return false;
        const auto magnitude = std::abs(out);
        const bool scientific = magnitude < 1e-6 || magnitude >= 1e21;
        auto canonical = QByteArray::number(out, scientific ? 'e' : 'f', QLocale::FloatingPointShortest);
        // JS 的一位负指数不补零。拒绝舍入后才相等的数、非规范小数和指数。
        if(scientific && magnitude >= 1e-9 && magnitude < 1e-6 && canonical.at(canonical.size()-2) == '0')
            canonical.remove(canonical.size()-2,1);
        return raw == canonical;
    }
    bool budget(bool strict = false) {
        double v;
        return number(v) && v <= maxMs && (strict ? v > 0 : v >= 0);
    }
};

struct Pair { int reference, local; };
struct Group { std::vector<Pair> anchors, checks; };
enum class Quantity { temperature, humidity, illuminance };
struct Lane {
    Quantity quantity;
    double first, gap;
    int count;
    std::vector<Group> groups;
};
struct Plan {
    Summary summary;
    std::array<Lane,4> lanes;
    int cursor;
};

inline bool readPairs(Reader &r, std::vector<Pair> &pairs, Summary &summary) {
    if(r.take(']')) return true;
    do {
        Pair pair;
        if(pairs.size() >= 32 || ++summary.marks > 1024 ||
           !r.take(R"({"referenceLine":)") || !r.positive(pair.reference) ||
           !r.take(R"(,"localLine":)") || !r.positive(pair.local) ||
           !r.take(R"(,"uncertaintyMs":)") || !r.budget() || !r.take('}')) return false;
        if(!pairs.empty() && (pair.reference <= pairs.back().reference || pair.local <= pairs.back().local))
            return false;
        pairs.push_back(pair);
    } while(r.take(','));
    return r.take(']');
}

inline bool readGroups(Reader &r, Lane &lane, Summary &summary) {
    if(r.take(']')) return true;
    if(summary.sources == 0) return false;
    do {
        if(lane.groups.size() >= 64) return false;
        Group g;
        if(!r.take(R"({"anchors":[)") || !readPairs(r,g.anchors,summary) || g.anchors.empty() ||
           !r.take(R"(,"checks":[)") || !readPairs(r,g.checks,summary)) return false;
        if(r.take(R"(,"maxSeparationMs":)") && !r.budget()) return false;
        if(!r.take('}')) return false;
        if(!lane.groups.empty()) {
            const auto previous = lane.groups.back().anchors.back();
            if(previous.reference >= g.anchors.front().reference || previous.local >= g.anchors.front().local)
                return false;
        }
        // 独立复核的两侧行都必须严格位于同一对相邻锚点之间。
        std::size_t right = 1;
        for(const auto &check : g.checks) {
            while(right < g.anchors.size() && g.anchors[right].reference <= check.reference) ++right;
            if(right == g.anchors.size() || check.reference <= g.anchors[right-1].reference ||
               check.local <= g.anchors[right-1].local || check.local >= g.anchors[right].local) return false;
        }
        lane.groups.push_back(std::move(g));
    } while(r.take(','));
    return r.take(']');
}

inline bool readPlan(QByteArrayView text, Plan &plan) {
    Reader r{text};
    if(!r.take(R"({"format":"relay-cooperation","version":1,"model":"affine-ms-1","cursorLine":)") ||
       !r.positive(plan.cursor) || !r.take(R"(,"policy":{"minSpanMs":)") || !r.budget(true) ||
       !r.take(R"(,"maxDriftPpm":)") || !r.budget(true) ||
       !r.take(R"(,"maxResidualMs":)") || !r.budget() ||
       !r.take(R"(,"wanderMs":)") || !r.budget() ||
       !r.take(R"(,"maxSeparationMs":)") || !r.budget() || !r.take(R"(},"lanes":[)")) return false;
    auto &s = plan.summary;
    do {
        if(s.sources >= 4 || !r.take(R"({"slot":")") || !r.take(char('A' + s.sources)) ||
           !r.take(R"(","quantity":)")) return false;
        auto &lane = plan.lanes[s.sources];
        if(r.take(R"("temperature")")) lane.quantity = Quantity::temperature;
        else if(r.take(R"("humidity")")) lane.quantity = Quantity::humidity;
        else if(r.take(R"("illuminance")")) lane.quantity = Quantity::illuminance;
        else return false;
        if(!r.take(R"(,"firstMs":)") || !r.number(lane.first) || std::abs(lane.first) > maxMs ||
           !r.take(R"(,"maxGapMs":)") || !r.number(lane.gap) || lane.gap <= 0 || lane.gap > maxMs ||
           !r.take(R"(,"count":)") || !r.positive(lane.count,maxPoints - s.points) ||
           !r.take(R"(,"groups":[)") || !readGroups(r,lane,s) || !r.take('}')) return false;
        ++s.sources;
        s.points += lane.count;
    } while(r.take(','));
    return s.sources >= 2 && r.take("]}") && r.input.isEmpty();
}

inline bool readUnit(Reader &r, Quantity quantity) {
    if(quantity == Quantity::humidity) return r.take(R"("%")");
    if(quantity == Quantity::illuminance) return r.take(R"("lx")");
    return r.take(R"("°C")") || r.take(R"("C")") || r.take(R"("°F")") || r.take(R"("K")");
}

struct Point {
    double time = 0;
    int line = 0, segment = 0;
    bool split = false, duplicate = false;
};
using Track = std::vector<Point>;

// 与单通道离线诊断保持一致。只计算分段边界，不以时间邻近替用户配对。
inline void segment(Track &rows, std::vector<double> &positive) {
    double threshold = 0;
    if(positive.size() >= 5) {
        std::sort(positive.begin(),positive.end());
        const auto mid = positive.size()/2;
        const double median = positive.size()%2 ? positive[mid] : (positive[mid-1]+positive[mid])/2;
        threshold = 3 * median;
    }
    for(std::size_t i = 1; i < rows.size(); ++i) {
        const double t = rows[i].time, prev = rows[i-1].time;
        const bool integers = std::trunc(t)==t && std::trunc(prev)==prev && std::trunc(threshold)==threshold;
        const double tolerance = integers ? 0 : 4*std::numeric_limits<double>::epsilon()*std::max({t,prev,threshold});
        const bool gap = threshold > 0 && t-prev > threshold+tolerance;
        rows[i].segment = rows[i-1].segment + int(rows[i].split || gap);
    }
}

inline bool readTrack(QByteArrayView text, const Lane &lane, Track &rows, bool checkSegments,
                      QByteArrayView &channel) {
    Reader r{text};
    if(!r.take(R"({"format":"relayio","version":1,"kind":)")) return false;
    const bool sequenceAllowed = r.take(R"("serial")") || r.take(R"("text")");
    if(!sequenceAllowed && !r.take(R"("log")")) return false;
    if(!r.take(R"(,"origin":)") || !(r.take(R"("demo")") || r.take(R"("snapshot")")) ||
       !r.take(R"(,"channels":[{"unit":)")) return false;
    channel = r.input;
    if(!readUnit(r,lane.quantity) ||
       !r.take(R"(,"points":[)") || r.input.size() < qsizetype(lane.count)*8) return false;
    rows.reserve(lane.count);
    std::vector<double> positive;
    if(checkSegments) positive.reserve(lane.count);
    bool zero = false;
    double lastRelative = 0;
    std::optional<quint32> lastSequence;
    for(int i = 0; i < lane.count; ++i) {
        Point point;
        double value;
        if((i && !r.take(',')) || !r.take('[') || !r.number(point.time,true) ||
           point.time < 0 || point.time > maxMs || !r.take(',') || !r.number(value,true) ||
           !r.take(',') || !r.positive(point.line)) return false;
        std::optional<quint32> sequence;
        if(r.take(',')) {
            point.split = r.take('1');
            if(!point.split && !r.take('0')) return false;
            if(r.take(',')) {
                quint32 n = 0;
                if(!sequenceAllowed || (!r.take("-0") && !r.natural(n))) return false;
                sequence = n;
            } else if(!point.split) return false;
        }
        if(!r.take(']')) return false; // 无到达时间、额外字段或其他通道。
        zero |= point.time == 0;
        const double relative = i ? lane.first + (point.time - rows.front().time) : lane.first;
        if(std::abs(relative) > maxMs) return false;
        if(i) {
            auto &prev = rows.back();
            const double delta = point.time - prev.time;
            if(point.line <= prev.line || (delta != 0 && relative == lastRelative)) return false;
            if(delta == 0) prev.duplicate = point.duplicate = true;
            const bool lost = sequence.has_value() != lastSequence.has_value() ||
                (sequence && lastSequence && *sequence != quint32(*lastSequence + 1u));
            point.split |= delta <= 0 || delta > lane.gap || lost;
            if(checkSegments && delta > 0) positive.push_back(delta);
        }
        lastSequence = sequence;
        lastRelative = relative;
        rows.push_back(point);
    }
    if(!zero || !r.take("]}]}") || !r.input.isEmpty()) return false;
    if(checkSegments) segment(rows,positive);
    return true;
}

// 经过格式校验的单通道内容只可能在零的符号上存在同值异文。
// 按原字节比较单位和每个单元，不受 kind、origin 或首行偏移影响。
inline bool sameChannel(QByteArrayView a, QByteArrayView b) {
    if(a == b) return true;
    auto normalizeZero = [](QByteArrayView &s) {
        if(s.startsWith("-0,") || s.startsWith("-0]")) s.slice(1);
    };
    while(!a.isEmpty() && !b.isEmpty()) {
        if(a.front() != b.front()) {
            normalizeZero(a);
            normalizeZero(b);
            if(a.front() != b.front()) return false;
        }
        a.slice(1);
        b.slice(1);
    }
    return a.isEmpty() && b.isEmpty();
}

inline const Point *findLine(const Track &rows, int line) {
    const auto it = std::lower_bound(rows.begin(),rows.end(),line,
        [](const Point &p,int key){return p.line < key;});
    return it != rows.end() && it->line == line ? &*it : nullptr;
}

inline bool matches(const Group &group, const Track &reference, const Track &local) {
    int a = -1, b = -1;
    for(const auto list : {&group.anchors,&group.checks}) {
        for(const auto &pair : *list) {
            const auto left = findLine(reference,pair.reference);
            const auto right = findLine(local,pair.local);
            if(!left || !right || left->duplicate || right->duplicate) return false;
            if(a < 0) { a = left->segment; b = right->segment; }
            if(a != left->segment || b != right->segment) return false;
        }
    }
    return true;
}
} // namespace detail

inline std::optional<Summary> inspect(QByteArrayView bytes) {
    constexpr QByteArrayView magic("RELAYCOOP1 ");
    constexpr auto preamble = magic.size() + 64 + 1;
    if(bytes.size() <= preamble || bytes.size() > maxBytes ||
       !bytes.startsWith(magic) || bytes[preamble-1] != '\n') return {};
    auto body = bytes.sliced(preamble);
    const auto headerEnd = body.indexOf('\n');
    if(headerEnd < 1 || headerEnd > maxHeaderBytes) return {};
    // 校验正文的完整 UTF-8 字节。摘要用于发现损坏，不能证明发送者身份。
    if(QCryptographicHash::hash(body,QCryptographicHash::Sha256).toHex() != bytes.sliced(magic.size(),64)) return {};
    detail::Plan plan;
    if(!detail::readPlan(body.first(headerEnd),plan)) return {};
    body.slice(headerEnd+1);
    detail::Track reference;
    std::array<QByteArrayView,4> channels;
    for(int i = 0; i < plan.summary.sources; ++i) {
        const auto end = body.indexOf('\n');
        if((end < 0) != (i == plan.summary.sources-1)) return {};
        const auto &lane = plan.lanes[i];
        detail::Track local;
        const auto record = end < 0 ? body : body.first(end);
        const bool checkSegments = i ? !lane.groups.empty() : plan.summary.marks > 0;
        if(!detail::readTrack(record,lane,local,checkSegments,channels[i])) return {};
        for(int j = 0; j < i; ++j)
            if(lane.count == plan.lanes[j].count && detail::sameChannel(channels[i],channels[j])) return {};
        if(!i) {
            if(!detail::findLine(local,plan.cursor)) return {};
            reference = std::move(local);
        } else {
            for(const auto &group : lane.groups)
                if(!detail::matches(group,reference,local)) return {};
        }
        if(end >= 0) body.slice(end+1);
    }
    return plan.summary;
}
} // namespace relay::cooperation
