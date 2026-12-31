#include "source_file.hpp"
#include <QFile>
#include <cstdio>

using relay::observation::inspect;
#define CHECK(test) do { if(!(test)) { std::fprintf(stderr, "source_file:%d %s\n", __LINE__, #test); return 1; } } while(false)

static QByteArray make(const QByteArray &points, const QByteArray &kind = "serial") {
    return "{\"format\":\"relayio\",\"version\":1,\"kind\":\"" + kind +
           "\",\"origin\":\"demo\",\"channels\":[{\"unit\":\"°C\",\"points\":[" + points + "]}]}";
}

int main(int argc, char **argv) {
    // Compatible with test exports from both browser engines.
    if(argc > 1) {
        for(int i = 1; i < argc; ++i) {
            QFile file(QString::fromLocal8Bit(argv[i]));
            CHECK(file.open(QIODevice::ReadOnly) && file.size() <= relay::observation::maxBytes);
            const auto report = inspect(file.readAll());
            CHECK(report && report->channels >= 1 && report->points >= 1);
            std::printf("ok: %lld channels and %lld points\n", (long long)report->channels, (long long)report->points);
        }
        return 0;
    }
    const auto valid = make("[0,0,1,1,4294967295,0],[0.125,2.1,2,0,0,1],[0,-1.2e-6,4,1,null,1]");
    const auto summary = inspect(valid);
    CHECK(summary && summary->channels == 1 && summary->points == 3);
    CHECK(inspect(make("[0,1,1]", "pad")));
    CHECK(inspect(make("[0,1,1,1,2]", "text")));
    CHECK(inspect(make("[0,1,1]", "log")));
    CHECK(inspect(QByteArray(valid).replace("\"demo\"", "\"snapshot\"")));
    CHECK(inspect(QByteArray(valid).replace("°C", "\\u00b0C")));
    CHECK(inspect(QByteArray(valid).replace("°C", "m\\/s")));
    CHECK(inspect(QByteArray(valid).replace("channels", "\\u0063\\u0068\\u0061\\u006e\\u006e\\u0065\\u006c\\u0073")));
    CHECK(inspect(QByteArray(valid).replace("\"version\":1", "\"version\":100e-2")));
    CHECK(inspect(make("[-0,-0,1.0,0.0,-0,0],[5e-324,-1.7976931348623157e+308,2e0,1.00,4294967295,5e-324],"
                       "[9007199254740991,1.7976931348623157e+308,2147483647,0,null,9007199254740991]")));
    CHECK(!inspect(make("[0,1,1]", "simulation")));
    CHECK(!inspect(make("[0,1,1,0,1]", "pad")));
    CHECK(!inspect(make("[0,1,1,0,1,0]", "text")));
    CHECK(!inspect(make("[0,1,1,0,1]", "log")));
    CHECK(!inspect(QByteArray(valid).replace("\"demo\"", "\"live\"")));
    CHECK(!inspect(QByteArray(valid).replace("\"version\":1", "\"version\":2,\"version\":1")));
    CHECK(!inspect(QByteArray(valid).replace("\"version\":1", "\"version\":true")));
    CHECK(!inspect(QByteArray(valid).replace("\"unit\":", "\"\\u0075nit\":\"\",\"unit\":")));
    CHECK(!inspect(QByteArray(valid).replace("\"unit\":", "\"port\":\"test\",\"unit\":")));
    CHECK(!inspect(QByteArray(valid).replace("\"unit\":", "\"unit\":\"{[,:]}\",\"unit\":")));
    CHECK(!inspect(QByteArray(valid).replace("\"unit\":", "\"u\\nit\":")));
    CHECK(!inspect(QByteArray(valid).replace("\"unit\":", "\"unit\":\"\\u00b0C\",\"points\":[],\"unit\":")));
    CHECK(!inspect(QByteArray(valid).replace("\"format\":", "\"name\":\"device\",\"format\":")));
    CHECK(!inspect(QByteArray(valid).replace("°C", QByteArray(49, 'x'))));
    CHECK(!inspect(QByteArray(valid).replace("°C", "V\\u0000")));
    CHECK(!inspect(QByteArray(valid).replace("°C", "unlisted")));
    CHECK(!inspect(QByteArray(valid).replace("\"°C\"", "null")));
    CHECK(inspect(valid.leftJustified(relay::observation::maxBytes, ' ')));
    CHECK(!inspect(valid.leftJustified(relay::observation::maxBytes + 1, ' ')));
    for(const auto token : {".5", "-.5", "1.", "1.e0", "01", "-01", "+1", "1e", "1e+", "1e-", "-", "NaN"})
        CHECK(!inspect(make(QByteArray("[0,") + token + ",1]")));
    for(const auto token : {"1.00000000000000001", "0.999999999999999999", "100000000000000001e-17"}) {
        CHECK(!inspect(QByteArray(valid).replace("\"version\":1", QByteArray("\"version\":") + token)));
        CHECK(!inspect(make(QByteArray("[0,1,") + token + "]")));
        CHECK(!inspect(make(QByteArray("[0,1,1,") + token + "]")));
        CHECK(!inspect(make(QByteArray("[0,1,1,0,") + token + "]")));
    }
    CHECK(!inspect(make("[0,1,2147483647.0000000001]")));
    CHECK(!inspect(make("[0,1,1,1,4294967295.0000000001]")));
    CHECK(!inspect(make("[0,1,1,0,1e-9999999999999999999999999999999999999]")));
    for(const auto row : {"", "1", "[0,1]", "[0,1,0]", "[0,1,true]", "[0,true,1]", "[false,1,1]",
                          "[1,1,1]", "[-1,0,1]", "[0,1,1.5]", "[0,1,2147483648]", "[0,1,1],[1,2,1]",
                          "[0,1,1,2]", "[0,1,1,true]", "[0,1,1,1,4294967296]", "[0,1,1,1,-1]",
                          "[0,1,1,1,null]", "[0,1,1,1,0,10]", "[0,1,1,1,0,0,0]", "[[0,1,1]]",
                          "[0,1e309,1]", "[0,1e-600,1]", "[0,1,1],[9007199254740992,1,2]"})
        CHECK(!inspect(make(row)));
    const auto multichannel = QByteArray("{\"format\":\"relayio\",\"version\":1,\"kind\":\"log\","
                                          "\"origin\":\"snapshot\",\"channels\":[");
    const QByteArray group = "{\"unit\":\"\",\"points\":[[0,2,1]]}";
    const auto full = multichannel + (group + ",").repeated(255) + group;
    const auto atLimit = inspect(full + "]}");
    CHECK(atLimit && atLimit->channels == 256);
    CHECK(!inspect(full + "," + group + "]}"));
    CHECK(!inspect(make(QByteArray("[0,1,1],").repeated(300000) + "[1,1,2]")));
    // 省略指数展开后小于 12 MiB，再导出时会超过上限。只测试词法边界，不构造 JSON 树。
    {
        const auto compact = make(QByteArray("[0,1e20,1000000,0,4294967295,0],").repeated(299999)
                                  + "[0,1e20,1000000,0,4294967295,0]");
        CHECK(compact.size() < relay::observation::maxBytes && !relay::observation::bounded(compact));
    }
    // 同一份文件中，另一列的冗余小数位可能抵消指数展开的增长。
    {
        const QByteArray row = "[0,1e20,1000000,0,null,0.000000000000000000000]";
        const auto balanced = make((row + ',').repeated(239999) + row);
        CHECK(balanced.size() < relay::observation::maxBytes && relay::observation::bounded(balanced));
    }
    return 0;
}
