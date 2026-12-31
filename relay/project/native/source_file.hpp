#pragma once

#include <QByteArray>
#include <QByteArrayView>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLocale>
#include <QSet>
#include <QString>
#include <cmath>
#include <optional>

// Serial, pad and log snapshots are separate from projects and recordings.
// The writer accepts only relative, numerical, identifier-free v1 data.
namespace relay::observation {
inline constexpr qsizetype maxBytes = 12 * 1024 * 1024;
inline constexpr qsizetype maxChannels = 256;
inline constexpr qsizetype maxPoints = 300000;
inline constexpr double maxMs = 9007199254740991.0;
struct Summary {
    qsizetype channels, points;
};

inline bool unitSupported(const QString &unit) {
    static const QSet<QString> units{
        "", "ratio", "%", "C", "°C", "°F", "K", "lx", "Pa", "hPa", "kPa", "bar", "ppm",
        "V", "mV", "µV", "A", "mA", "µA", "W", "mW", "kW", "J", "Wh", "Ah", "mAh", "Ω", "kΩ",
        "Hz", "kHz", "MHz", "s", "ms", "µs", "us", "ns", "m", "cm", "mm", "µm", "m/s", "mm/s",
        "m/s²", "m/s^2", "g", "kg", "N", "N·m", "Nm", "°", "deg", "rad", "°/s", "deg/s",
        "rad/s", "rpm", "dB", "dBA", "T", "mT", "µT"
    };
    return units.contains(unit);
}

// Qt 的 JSON 解析器接受 .5、1. 等非标准数字，还会先把长小数舍入成整数。
// 在转换为 double 之前验证原文。只移动输入游标，不保存每个样本的字串或标记。
inline bool scanNumber(const char *&p, const char *end, int column, qsizetype &projected, bool exact) {
    const auto digit = [](char c) { return c >= '0' && c <= '9'; };
    const char *start = p;
    if(*p == '-') ++p;
    if(p == end || !digit(*p)) return false;
    const char *whole = p++;
    if(*whole == '0' && p != end && digit(*p)) return false;
    while(p != end && digit(*p)) ++p;
    const auto width = p - whole;
    int fraction = 0;
    if(p != end && *p == '.') {
        ++p;
        const char *part = p;
        while(p != end && digit(*p)) ++p;
        if(p == part) return false;
        fraction = int(p - part);
    }
    const char *mantissaEnd = p;
    int exponent = 0;
    bool shortForm = false;
    if(p != end && (*p == 'e' || *p == 'E')) {
        ++p;
        const bool negative = p != end && *p == '-';
        const bool positive = p != end && *p == '+';
        if(negative || positive) ++p;
        if(p == end || !digit(*p)) return false;
        do {
            // 超过整个文件长度的十进制位移无须继续累乘。
            if(exponent <= maxBytes) exponent = 10 * exponent + (*p - '0');
            ++p;
        } while(p != end && digit(*p));
        if(negative) exponent = -exponent;
        // JS 以一位非零整数、显式符号和这个指数范围输出科学记数法。
        shortForm = !(width == 1 && *whole != '0' && (exponent < -6 || (positive && exponent >= 21)));
    }
    if(column < 0 || (column >= 2 && column <= 4)) {
        // 去掉小数点并移动指数后，小数部分只能是零。保留 1.0、100e-2 等精确整数。
        auto shifted = fraction - exponent;
        while(shifted > 0 && mantissaEnd != whole) {
            const auto ch = *--mantissaEnd;
            if(ch == '.') continue;
            if(ch != '0') return false;
            --shifted;
        }
    }
    // 例如 1e20 重新导出时会展开为 21 位。长整数也可能向上舍入，多出一位。
    // JS 的有限双精度数最多 25 字节。第一遍只估上界，不做额外数值转换。
    // 双精度至少保留 15 位十进制有效数字，只有前 15 位均为 9 时才有跨位进位的可能。
    const bool carry = !fraction && !exponent && width >= 16 && width <= 20
        && QByteArrayView(whole, 15) == "999999999999999";
    const QByteArrayView token(start, p - start);
    if(!exact) {
        if(shortForm) projected += qMax<qsizetype>(0, 25 - token.size());
        else if(carry) ++projected;
        return true;
    }
    // 临界文件才核实每个数字的实际长度。普通短整数的表示不会变化。
    if(!fraction && !shortForm && !exponent && width < 16 && column != 3) return true;
    bool ok = false;
    const auto value = token.toDouble(&ok);
    if(!ok || !std::isfinite(value)) return false;
    const auto magnitude = std::abs(value);
    qsizetype length = *start == '-' ? 2 : 1; // 读数、时间或序号可保留 -0。
    if(magnitude != 0) {
        const bool sci = magnitude < 1e-6 || magnitude >= 1e21;
        const auto rendered = QByteArray::number(value, sci ? 'e' : 'f', QLocale::FloatingPointShortest);
        // Qt 将一位负指数补为两位，JS 不补。
        length = rendered.size() - (sci && magnitude >= 1e-9 && magnitude < 1e-6 ? 1 : 0);
    } else if(column == 3) {
        auto next = p;
        while(next != end && (*next == ' ' || *next == '\t' || *next == '\n' || *next == '\r')) ++next;
        length = next != end && *next == ']' ? -1 : 1; // 末尾的 cut=0 会连同前一个逗号一起省去。
    }
    projected += length - token.size();
    return true;
}

// 先约束容器数量、深度和宽度，再让 Qt 分配 JSON 树。物理键数与解析后字段数
// 同时受限，避免重复键覆盖前面的值。忽略字符串里的结构字符。
inline bool bounded(const QByteArray &text, bool exact = false) {
    if(text.isEmpty() || text.size() > maxBytes) return false;
    qsizetype projected = text.size();
    int depth = 0, channels = 0, samples = 0, keys = 0;
    constexpr int maximum[]{0, 5, int(maxChannels), 2, int(maxPoints), 6};
    int commas[6]{};
    const auto end = text.constData() + text.size();
    for(auto p = text.constData(); p != end;) {
        switch(*p++) {
        case ' ': case '\n': case '\r': case '\t':
            --projected;
            break;
        case '"': {
            if(depth != 1 && depth != 3) return false;
            // 最长合法键或值为 8 个字符，即最多 48 字节的 \uXXXX 转义。
            const auto begin = p;
            while(p != end && *p != '"') {
                if(*p == '\\') {
                    ++p;
                    if(p == end || (*p != 'u' && *p != '/')) return false;
                    if(*p == '/') {
                        --projected;
                    } else {
                        if(end - p < 5) return false;
                        bool ok = false;
                        const auto code = QByteArrayView(p + 1, 4).toUShort(&ok, 16);
                        if(!ok) return false;
                        projected -= code <= 0x7f ? 5 : code <= 0x7ff ? 4 : 3;
                        p += 4;
                    }
                }
                ++p;
                if(p - begin > 48) return false;
            }
            if(p == end) return false;
            ++p;
            break;
        }
        case '{':
            if(depth != 0 && depth != 2) return false;
            if(depth == 2 && ++channels > maxChannels) return false;
            commas[++depth] = 0;
            break;
        case '[':
            if(depth != 1 && depth != 3 && depth != 4) return false;
            if(depth == 4 && ++samples > maxPoints) return false;
            commas[++depth] = 0;
            break;
        case '}': case ']':
            if(--depth < 0) return false;
            break;
        case ',':
            if(++commas[depth] >= maximum[depth]) return false;
            break;
        case ':':
            ++keys;
            break;
        case 'n':
            if(depth != 5 || commas[5] != 4 || end - p < 3 || QByteArrayView(p, 3) != "ull") return false;
            p += 3;
            break;
        default:
            if(depth != 1 && depth != 5) return false;
            --p;
            if(!scanNumber(p, end, depth == 1 ? -1 : commas[5], projected, exact))
                return false;
            break;
        }
    }
    if(depth || keys != 5 + 2 * channels) return false;
    // 其他数字可能因去掉冗余小数位而缩短。仅在初筛估计超限时再检查一遍。
    return projected <= maxBytes || (!exact && bounded(text, true));
}

inline bool number(const QJsonValue &v) {
    return v.isDouble() && std::isfinite(v.toDouble());
}
inline bool timestamp(const QJsonValue &v) {
    return number(v) && v.toDouble() >= 0 && v.toDouble() <= maxMs;
}
inline bool unsignedInteger(const QJsonValue &v, double high) {
    const auto n = v.toDouble(-1);
    return n >= 0 && n <= high && std::floor(n) == n;
}

inline std::optional<Summary> inspect(const QByteArray &text) {
    if(!bounded(text)) return {};
    const auto root = QJsonDocument::fromJson(text).object();
    const auto origin = root.value("origin").toString();
    const auto kind = root.value("kind").toString();
    const auto channels = root.value("channels").toArray();
    if(root.size() != 5 || root.value("format").toString() != "relayio" ||
       root.value("version").toInt(-1) != 1 || (origin != "demo" && origin != "snapshot") ||
       (kind != "serial" && kind != "pad" && kind != "text" && kind != "log") ||
       channels.isEmpty() || channels.size() > maxChannels) return {};
    Summary result{channels.size(), 0};
    bool hasZero = false, arrived = false, arrivalZero = false;
    for(const auto entry : channels) {
        const auto channel = entry.toObject();
        const auto unit = channel.value("unit");
        const auto rows = channel.value("points").toArray();
        if(channel.size() != 2 || !unit.isString() || !unitSupported(unit.toString()) ||
           rows.isEmpty() || rows.size() > maxPoints - result.points) return {};
        result.points += rows.size();
        int previous = 0;
        for(const auto sample : rows) {
            const auto row = sample.toArray();
            if(row.size() < 3 || row.size() > 6 || !timestamp(row.at(0)) || !number(row.at(1))) return {};
            const int line = row.at(2).toInt(-1);
            if(line <= previous) return {};
            previous = line;
            if(row.at(0).toDouble() == 0) hasZero = true;
            if(row.size() >= 4 && !unsignedInteger(row.at(3), 1)) return {};
            if(row.size() >= 5) {
                if(kind != "serial" && kind != "text") return {};
                if(row.at(4).isNull() ? row.size() != 6 : !unsignedInteger(row.at(4), 4294967295.0)) return {};
            }
            if(row.size() == 6) {
                if(kind != "serial" || !timestamp(row.at(5))) return {};
                arrived = true;
                if(row.at(5).toDouble() == 0) arrivalZero = true;
            }
        }
    }
    if(!hasZero || (arrived && !arrivalZero)) return {};
    return result;
}
} // namespace relay::observation
