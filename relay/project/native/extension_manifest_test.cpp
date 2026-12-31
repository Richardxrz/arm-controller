#include "extension_manifest.hpp"
#include <QCoreApplication>
#include <QFile>
#include <QFileInfo>
#include <cstdio>

using namespace relay::extension;

static QByteArray sample(std::initializer_list<QByteArray> titles) {
    QByteArray bytes = R"({
  "format": "relay-extension",
  "schema": 1,
  "name": "温室 A",
  "cards": [
)";
    bool first = true;
    for(const auto &title:titles) {
        if(!first) bytes += ",\n";
        first = false;
        bytes += "    {\n      \"title\": \"";
        bytes += title;
        bytes += R"(",
      "quantity": "temperature",
      "display": "summary",
      "stat": "last",
      "tint": "teal"
    })";
    }
    return bytes + "\n  ]\n}\n";
}

// 传入合成文件时，每个路径仅输出一行数量。缺失、截断或不合规格均为 0。
static int cardCount(const QString &path) {
    const QFileInfo info(path);
    if(!info.isFile() || info.size()<1 || info.size()>maxBytes) return 0;
    QFile file(path);
    if(!file.open(QIODevice::ReadOnly)) return 0;
    const auto bytes = file.read(maxBytes+1);
    if(file.error()!=QFileDevice::NoError || bytes.size()!=info.size()) return 0;
    return inspect(bytes).value_or(0);
}

int main(int argc,char **argv) {
    if(argc>1) {
        QCoreApplication app(argc,argv);
        const auto paths = app.arguments();
        for(qsizetype i=1;i<paths.size();++i) std::printf("%d\n",cardCount(paths.at(i)));
        return 0;
    }
    int checks = 0;
#define CHECK(test) do { ++checks; if(!(test)) { std::fprintf(stderr,"extension_manifest_test:%d\n",__LINE__); return 1; } } while(false)
    const auto good = sample({"当前温度 (°C)"});
    CHECK(inspect(good)==1);
    CHECK(inspect(sample({"温度（℃）","湿度 0–100％","光照 [lx]","第４区","Café","日间 2.5"}))==6);
    const auto letter = QByteArray("𠮷");
    CHECK(inspect(sample({letter.repeated(24)}).replace("温室 A",letter.repeated(32)))==1);
    CHECK(!inspect(sample({letter.repeated(25)})));
    CHECK(!inspect(QByteArray(good).replace("温室 A",letter.repeated(33))));
    CHECK(!inspect(sample({})));
    CHECK(!inspect(sample({"A","B","C","D","E","F","G"})));
    CHECK(!inspect(sample({"A","a"})));
    CHECK(!inspect(sample({"Ａ","A"})));
    CHECK(!inspect(sample({"读数 ℃","读数 °c"})));
    for(const auto *quantity:{"temperature","humidity","illuminance"})
        for(const auto *display:{"summary","line","range"})
            for(const auto *stat:{"last","min","max","mean"})
                for(const auto *tint:{"teal","blue","rose","amber","slate"}) {
                    auto candidate = good;
                    candidate.replace("temperature",quantity).replace("summary",display);
                    candidate.replace("last",stat).replace("teal",tint);
                    CHECK(inspect(candidate)==1);
                }

    const auto rejects = [&](const QByteArray &before,const QByteArray &after) {
        auto changed = good;
        changed.replace(before,after);
        return changed!=good && !inspect(changed);
    };
    CHECK(!inspect({}));
    CHECK(!inspect(QByteArray(maxBytes+1,' ')));
    CHECK(!inspect(QByteArray::fromHex("efbbbf")+good));
    CHECK(!inspect(good.chopped(1)));
    CHECK(!inspect(good+'\n'));
    CHECK(!inspect(good+good));
    CHECK(rejects("\n","\r\n"));
    CHECK(rejects("  \"format\""," \"format\""));
    CHECK(rejects("relay-extension","relay-other"));
    CHECK(rejects("\"schema\": 1","\"schema\": 1.0"));
    CHECK(rejects("\"schema\": 1","\"schema\": 2"));
    CHECK(rejects("\"schema\": 1","\"schema\": 1,\n  \"schema\": 1"));
    CHECK(rejects("\"name\"","\"script\": \"A\",\n  \"name\""));
    CHECK(rejects("\"title\"","\"title\": \"A\",\n      \"title\""));
    CHECK(rejects("\"tint\"","\"\\u0074int\""));
    CHECK(rejects("°C","\\u00b0C"));
    CHECK(rejects("\"stat\": \"last\",\n      \"tint\": \"teal\"","\"tint\": \"teal\",\n      \"stat\": \"last\""));
    CHECK(rejects("temperature","pressure"));
    CHECK(rejects("summary","LINE"));
    CHECK(rejects("last","median"));
    CHECK(rejects("teal","black"));
    for(const auto *bad:{""," ","---"," A","A ","A  B","A　B","A\\B","A\"B","<script>","onload=1",
                          "url(test)","javascript:alert(1)","https://example.invalid","例子.中国","www.example",
                          "127.0.0.1","[链接](abc)","％3Cscript％3E","ＪＡＶＡＳＣＲＩＰＴ：Ａ"}) {
        CHECK(!inspect(sample({bad})));
        CHECK(rejects("温室 A",bad));
    }
    // 畸形 UTF-8、非 NFC、NUL、双向控制、零宽、变体选择符、汉字标记及标题内 BOM。
    for(const auto *hex:{"ff","c080","eda080","65cc81","00","e280ae","e2808b","efb88f","f096bfb0","efbbbf"}) {
        const auto bad = QByteArray::fromHex(hex);
        CHECK(!inspect(sample({bad+"A"})));
        CHECK(rejects("温室 A","A"+bad+"B"));
    }
    std::printf("%d offline extension checks passed\n",checks);
    return 0;
}
