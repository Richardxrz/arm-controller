#pragma once

#include <QByteArray>
#include <QByteArrayView>
#include <QRegularExpression>
#include <QSet>
#include <QString>
#include <initializer_list>
#include <optional>

// 桌面保存端只接受 app/src/extensions/manifest.ts 写出的规范 UTF-8 字节。
// 逐项消费固定模板，不把未知字段、脚本或路径交给其他处理器。
namespace relay::extension {
inline constexpr int maxBytes = 16384;

namespace detail {
inline bool validLabel(QByteArrayView raw,int limit,QString *key) {
    if(raw.isEmpty() || raw.size()>4*limit || !raw.isValidUtf8() || raw.startsWith("\xef\xbb\xbf")) return false;
    const auto text = QString::fromUtf8(raw);
    if(text.normalized(QString::NormalizationForm_C)!=text || text.startsWith(u' ') ||
       text.endsWith(u' ') || text.contains(QStringLiteral("  "))) return false;
    const auto chars = text.toUcs4();
    if(chars.size()>limit) return false;
    static const auto punctuation = QStringLiteral(" .,:;!?-_()[]'，。、：；！？（）【】《》「」“”‘’·…—–～％%°℃℉±＋+×＃#");
    bool visible = false;
    for(const auto c:chars) {
        const auto script = QChar::script(c);
        if(QChar::isMark(c)) return false;
        if(script==QChar::Script_Han || script==QChar::Script_Latin ||
           (c>=U'0' && c<=U'9') || (c>=U'０' && c<=U'９')) visible = true;
        else if(c>0xffff || !punctuation.contains(QChar(char16_t(c)))) return false;
    }
    if(!visible) return false;
    const auto folded = text.normalized(QString::NormalizationForm_KC).toLower();
    static const QRegularExpression unsafe(QString::fromUtf8(
        R"rx((?:https?|ftp|file|data|blob|mailto|javascript|vbscript|tel|qrc|about|wss?) *:|[a-z][a-z0-9+.-]*:[a-z]|)rx"
        R"rx([.。][a-z]{2}|[.][一-鿿]{2}|(?:[0-9]+[.。]){3}[0-9]+|%[0-9a-f]{2}|)rx"
        R"rx(\] *[\[(]|(?:alert|prompt|confirm|eval|function|url|import|require|settimeout|setinterval) *\()rx"));
    if(!unsafe.isValid() || unsafe.match(folded).hasMatch()) return false;
    if(key) *key = folded;
    return true;
}

struct Reader {
    QByteArrayView input;
    bool take(QByteArrayView word) {
        if(!input.startsWith(word)) return false;
        input.slice(word.size());
        return true;
    }
    // 模板已匹配开始引号。合法文字和枚举均不需要 JSON 转义。
    bool quoted(QByteArrayView &value) {
        const auto end = input.indexOf('"');
        if(end<0) return false;
        value = input.first(end);
        input.slice(end+1);
        return true;
    }
    bool label(int limit,QString *key=nullptr) {
        QByteArrayView raw;
        return quoted(raw) && validLabel(raw,limit,key);
    }
    bool option(std::initializer_list<QByteArrayView> allowed) {
        QByteArrayView raw;
        if(!quoted(raw)) return false;
        for(const auto choice:allowed) if(raw==choice) return true;
        return false;
    }
};
} // namespace detail

inline std::optional<int> inspect(const QByteArray &bytes) {
    if(bytes.isEmpty() || bytes.size()>maxBytes) return std::nullopt;
    detail::Reader r{bytes};
    if(!r.take("{\n  \"format\": \"relay-extension\",\n  \"schema\": 1,\n  \"name\": \"") ||
       !r.label(32) || !r.take(",\n  \"cards\": [\n")) return std::nullopt;
    QSet<QString> titles;
    do {
        QString key;
        if(titles.size()>=6 || !r.take("    {\n      \"title\": \"") ||
           !r.label(24,&key) || titles.contains(key) ||
           !r.take(",\n      \"quantity\": \"") || !r.option({"temperature","humidity","illuminance"}) ||
           !r.take(",\n      \"display\": \"") || !r.option({"summary","line","range"}) ||
           !r.take(",\n      \"stat\": \"") || !r.option({"last","min","max","mean"}) ||
           !r.take(",\n      \"tint\": \"") || !r.option({"teal","blue","rose","amber","slate"}) ||
           !r.take("\n    }")) return std::nullopt;
        titles.insert(key);
    } while(r.take(",\n"));
    if(!r.take("\n  ]\n}\n") || !r.input.isEmpty()) return std::nullopt;
    return int(titles.size());
}
} // namespace relay::extension
