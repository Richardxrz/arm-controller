#include "cooperation.hpp"
#include <QFile>
#include <cstdio>

using namespace relay::cooperation;

static QByteArray seal(const QByteArray &body) {
    return "RELAYCOOP1 " + QCryptographicHash::hash(body,QCryptographicHash::Sha256).toHex() + '\n' + body;
}

static const QByteArray anchors =
    R"({"anchors":[{"referenceLine":1,"localLine":11,"uncertaintyMs":0},{"referenceLine":3,"localLine":13,"uncertaintyMs":0.1}],"checks":[{"referenceLine":2,"localLine":12,"uncertaintyMs":0}],"maxSeparationMs":0})";
static const QByteArray reference = "[0,-0,1],[1,20.5,2],[2,21,3]";
static const QByteArray local = "[0,40,11,0,4294967295],[1,42,12,0,0],[2,43,13,0,1]";

static QByteArray example() {
    return QByteArray(R"({"format":"relay-cooperation","version":1,"model":"affine-ms-1","cursorLine":2,)"
        R"("policy":{"minSpanMs":1,"maxDriftPpm":500,"maxResidualMs":0,"wanderMs":0,"maxSeparationMs":5},)"
        R"("lanes":[{"slot":"A","quantity":"temperature","firstMs":12.25,"maxGapMs":2,"count":3,"groups":[]},)"
        R"({"slot":"B","quantity":"humidity","firstMs":-10,"maxGapMs":2,"count":3,"groups":[)") + anchors + "]}]}\n" +
        R"({"format":"relayio","version":1,"kind":"log","origin":"snapshot","channels":[{"unit":"°C","points":[)" +
        reference + "]}]}\n" +
        R"({"format":"relayio","version":1,"kind":"serial","origin":"demo","channels":[{"unit":"%","points":[)" +
        local + "]}]}";
}

static QByteArray points(int count, int firstLine) {
    QByteArray rows;
    rows.reserve(20*count);
    for(int i=0;i<count;++i) {
        if(i) rows += ',';
        rows += '[' + QByteArray::number(i) + ",1," + QByteArray::number(firstLine+i) + ']';
    }
    return rows;
}

static QByteArray grouped(int groups, int perGroup) {
    QByteArray marks;
    int line = 0;
    for(int i=0;i<groups;++i) {
        if(i) marks += ',';
        marks += "{\"anchors\":[";
        for(int k=0;k<perGroup;++k) {
            if(k) marks += ',';
            ++line;
            marks += "{\"referenceLine\":" + QByteArray::number(line) + ",\"localLine\":" +
                QByteArray::number(line+10) + ",\"uncertaintyMs\":0}";
        }
        marks += "],\"checks\":[]}";
    }
    auto data = example();
    data.replace(anchors,marks).replace("\"count\":3","\"count\":" + QByteArray::number(line));
    data.replace(reference,points(line,1)).replace(local,points(line,11));
    return seal(data);
}

int main(int argc,char **argv) {
    int checks = 0;
#define CHECK(test) do { ++checks; if(!(test)) { std::fprintf(stderr,"cooperation_test:%d %s\n",__LINE__,#test); return 1; } } while(false)
    for(int i=1;i<argc;++i) {
        QFile file(QString::fromLocal8Bit(argv[i]));
        CHECK(file.open(QIODevice::ReadOnly) && file.size() <= maxBytes);
        const auto result = inspect(file.read(maxBytes+1));
        CHECK(result);
        std::printf("ok: %d sources, %d points, %d marks\n",result->sources,result->points,result->marks);
    }
    if(argc > 1) return 0;
    const auto body = example();
    const auto valid = seal(body);
    const auto summary = inspect(valid);
    CHECK(summary && summary->sources==2 && summary->points==6 && summary->marks==3);
    CHECK(!inspect(QByteArray{}));
    CHECK(!inspect(valid + '\n'));
    CHECK(!inspect(QByteArray("\xef\xbb\xbf") + valid));
    CHECK(!inspect(QByteArray(valid).replace("RELAYCOOP1 ","RELAYCOOP2 ")));
    CHECK(!inspect(valid.first(75).toUpper() + valid.sliced(75)));
    CHECK(!inspect(QByteArray(valid).replace("20.5","20.6")));
    CHECK(!inspect(seal(QByteArray(body).replace("\n","\r\n"))));
    CHECK(!inspect(seal(body + "\nextra")));
    CHECK(!inspect(seal(body.first(body.lastIndexOf('\n')))));
    CHECK(!inspect(QByteArray(maxBytes+1,'x')));
    CHECK(!inspect(seal(QByteArray(maxHeaderBytes+1,'x') + "\n{}")));
    // 重新计算摘要后再验证结构，确保摘要正确也不能带入未知字段。
    bool allMutationsApplied = true;
    auto change = [&](const QByteArray &old, const QByteArray &replacement) {
        if(old.isEmpty() || !body.contains(old) || old == replacement) {
            std::fprintf(stderr,"invalid test mutation: %s\n",old.constData());
            allMutationsApplied = false;
            return false;
        }
        return inspect(seal(QByteArray(body).replace(old,replacement))).has_value();
    };
    CHECK(change(",\"maxSeparationMs\":0}","}"));
    CHECK(change("\"serial\"","\"text\""));
    CHECK(change(anchors,""));
    CHECK(change("12,0,0]","12,0,-0]"));
    CHECK(change("[0,-0,1]","[-0,-0,1]"));
    for(const auto unit : {"C","°F","K"}) CHECK(change("°C",unit));
    for(const auto value : {"-0","5e-324","-1.7976931348623157e+308","9007199254740991",
                            "1e-7","1e-8","1e-9","0.000001","1e+21","100000000000000000000",
                            "-0.0000010000000000000002","1000000000000000100"})
        CHECK(change("20.5",value));
    for(const auto value : {"0.0","1e20","-0.0",".5","01","1.","2e+02","1E-7","1e-07","1e309","1e-999",
                            "1.00000000000000001","true","null","\"1\"","[]","{}"})
        CHECK(!change("20.5",value));
    CHECK(!change("\"format\":","\"path\":\"file:///tmp/data\",\"format\":"));
    CHECK(!change("\"policy\":","\"policy\":{},\"policy\":"));
    CHECK(!change("\"unit\":","\"name\":\"device\",\"unit\":"));
    CHECK(!change("\"version\":1","\"version\":1.0"));
    CHECK(!change("\"count\":3","\"count\":3.0000000000000001"));
    CHECK(!change("\"cursorLine\":2","\"cursorLine\":2e0"));
    CHECK(!change("\"cursorLine\":2","\"cursorLine\":02"));
    CHECK(!change("\"cursorLine\":2","\"cursorLine\":4294967297"));
    CHECK(!change("\"slot\":\"A\"","\"slot\":\"B\""));
    CHECK(!change("affine-ms-1","other"));
    CHECK(!change("\"cursorLine\":2","\"cursorLine\":4"));
    CHECK(!change("\"maxGapMs\":2","\"maxGapMs\":0"));
    CHECK(!change("\"minSpanMs\":1","\"minSpanMs\":0"));
    CHECK(!change("\"maxDriftPpm\":500","\"maxDriftPpm\":-1"));
    CHECK(!change("\"maxSeparationMs\":0","\"maxSeparationMs\":-1"));
    CHECK(!change("12.25","9007199254740991"));
    CHECK(!change("\"count\":3","\"count\":4"));
    CHECK(!change("\"groups\":[]","\"groups\":["+anchors+"]"));
    CHECK(!change("\"referenceLine\":2","\"referenceLine\":1"));
    CHECK(!change("\"localLine\":12","\"localLine\":13"));
    CHECK(!change("\"localLine\":13","\"localLine\":14"));
    CHECK(!change("\"uncertaintyMs\":0.1","\"uncertaintyMs\":-0"));
    CHECK(!change(anchors,anchors+','+anchors));
    CHECK(!change("humidity","temperature"));
    CHECK(!change("°C","\\u00b0C"));
    CHECK(!change("%","V"));
    CHECK(!change("snapshot","live"));
    CHECK(!change("\"log\"","\"pad\""));
    CHECK(!change("\"serial\"","\"log\""));
    CHECK(!change("\"channels\":[","\"channels\":[{\"unit\":\"%\",\"points\":[[0,5,1]]},"));
    CHECK(!change("4294967295","4294967295.00000001"));
    CHECK(!change("4294967295","4294967296"));
    CHECK(!change("12,0,0]","12,0,null,0]"));
    CHECK(!change("12,0,0]","12]"));
    CHECK(!change("12,0,0]","12,0,3]"));
    CHECK(!change("12,0,0]","12,0,0,0]"));
    CHECK(!change("12,0,0]","12,1,0]"));
    CHECK(!change("20.5,2]","20.5,2,0]"));
    CHECK(!change("20.5,2]","20.5,2,1]"));
    CHECK(!change("[1,20.5,2]","[0,20.5,2]"));
    CHECK(!change("[1,20.5,2]","[5,20.5,2]"));
    CHECK(!change("21,3]","21,2147483648]"));
    CHECK(!change("21,3]","21,2]"));
    CHECK(!change("21,3]","21,3.0000000000000001]"));
    CHECK(!change("21,3]",QByteArray("21,3]\0",6)));
    CHECK(allMutationsApplied);
    // 正间隔达到五个后启用中位数判据，恰好三倍时仍可同段。
    auto gaps = body;
    gaps.replace("\"count\":3,\"groups\":[]","\"count\":6,\"groups\":[]")
        .replace("\"maxGapMs\":2","\"maxGapMs\":10")
        .replace(reference,"[0,0,1],[1,1,2],[4,2,3],[5,3,4],[6,4,5],[7,5,6]");
    CHECK(inspect(seal(gaps)));
    CHECK(!inspect(seal(gaps.replace("[4,2,3]","[4.1,2,3]"))));
    CHECK(inspect(grouped(32,32)));
    CHECK(inspect(grouped(64,1)));
    CHECK(!inspect(grouped(65,1)));
    CHECK(!inspect(grouped(1,33)));
    CHECK(!inspect(grouped(33,32)));
    // 改来源种类、标签、偏移或零的符号仍是同一批数据。单元本身不同则允许。
    auto duplicate = body;
    duplicate.replace(anchors,"").replace("humidity","temperature").replace("%","°C");
    auto second = [&](const QByteArray &rows) { return inspect(seal(QByteArray(duplicate).replace(local,rows))); };
    CHECK(!second(reference));
    CHECK(!second("[-0,0,1],[1,20.5,2],[2,21,3]"));
    CHECK(second("[0,-0.1,1],[1,20.5,2],[2,21,3]"));
    CHECK(second("[0,0,1],[1,20.5,2],[2,21,4]"));
    CHECK(second("[0,0,1],[1.1,20.5,2],[2,21,3]"));
    CHECK(second("[0,0,1],[1,20.5,2,1],[2,21,3]"));
    CHECK(second("[0,0,1,0,-0],[1,20.5,2],[2,21,3]"));
    duplicate.replace("\"log\"","\"text\"").replace(reference,"[0,0,1,0,0],[1,20.5,2],[2,21,3]");
    CHECK(!second("[-0,-0,1,0,-0],[1,20.5,2],[2,21,3]"));
    CHECK(second("[-0,-0,1,0,1],[1,20.5,2],[2,21,3]"));
    auto full = body;
    full.replace("\"count\":3,\"groups\":[]","\"count\":299997,\"groups\":[]");
    full.replace(reference,points(maxPoints-3,1));
    const auto limit = inspect(seal(full));
    CHECK(limit && limit->points == maxPoints);
    CHECK(!inspect(seal(full.replace("\"count\":299997","\"count\":299998"))));
    std::printf("%d offline cooperation checks passed\n",checks);
    return 0;
}
