#include "exchange.hpp"
#include <QFile>
#include <cstdio>

namespace {
using namespace relay::project;
QByteArray bytes(const QJsonObject &o){return QJsonDocument(o).toJson(QJsonDocument::Compact);}
QByteArray readFile(const char *path){
    QFile file(QString::fromLocal8Bit(path));
    return file.open(QIODevice::ReadOnly)?file.readAll():QByteArray{};
}
}
#define CHECK(expr) do{if(!(expr)){std::fprintf(stderr,"exchange:%d %s\n",__LINE__,#expr);return 1;}}while(false)
int main(int argc,char **argv){
    using namespace relay::project;
    // 另外接受浏览器回归测试导出的四个合成样本，不需要访问设备或打开窗口。
    if(argc==5){
        const auto v1=inspect(readFile(argv[1]));
        const auto v2=inspect(readFile(argv[2]));
        const int n=recordingSize(readFile(argv[3]));
        CHECK(v1&&v2&&n>=2&&n==v1->frames&&n==v2->frames);
        CHECK(mappingValid(readFile(argv[4])));
        std::printf("ok: project v1+v2, %d recorded samples and 6 routes\n",n);
        return 0;
    }
    CHECK(argc==1);
    const QString started="2026-12-31T01:02:03.123Z";
    QJsonArray devices,routes;
    for(const auto id:{"pad","stm","esp","keys","mouse"})
        devices.append(QJsonObject{{"id",id},{"active",true}});
    for(int i=0;i<6;++i)
        routes.append(QJsonObject{{"source",QString("pad.%1").arg(i)},{"gain",1},{"flip",false}});
    QJsonObject mapping{{"format","relay.input-mapping"},{"version",1},{"routes",routes}};
    CHECK(mappingValid(bytes(mapping)));
    mapping["extra"]=true;
    CHECK(!mappingValid(bytes(mapping)));
    CHECK(!mappingValid(QByteArray(maxMappingBytes+1,' ')));
    const QJsonObject revision{{"frame",0},{"devices",devices},{"routes",routes},{"profile",QJsonObject{}},{"evidence",QJsonObject{}}};
    QJsonObject trace{{"sampleHz",100},{"sourceStart",0.25},{"started",started},{"revisions",QJsonArray{revision}},
                     {"events",QJsonArray{QJsonValue(QJsonArray{1,1})}},{"incompleteFrom",QJsonValue::Null}};
    const QJsonArray frames{QJsonArray{0,0,0,0,0,0,0,0},QJsonArray{0.01,1,-2,3,4,5,6,1}};
    QJsonObject clip{{"name","fixture"},{"date","test"},{"frames",frames}};
    QJsonObject p{{"format","relay-project"},{"version",1},{"created",started},{"look",QJsonObject{}},
                  {"devices",devices},{"routes",routes},{"profile",QJsonObject{}},{"clips",QJsonArray{clip}}};
    CHECK(inspect(bytes(p))&&inspect(bytes(p))->frames==2);
    clip["trace"]=trace;
    p["clips"]=QJsonArray{clip};
    CHECK(!inspect(bytes(p)));
    p["version"]=2;
    CHECK(!inspect(bytes(p)));
    p["workspace"]=QJsonObject{{"layout",QJsonObject{{"version",1}}},{"viewpoint",QJsonValue::Null},{"evidence",QJsonObject{}}};
    CHECK(inspect(bytes(p))&&inspect(bytes(p))->clips==1);
    auto sample=[&]{return bytes(QJsonObject{{"format","relay-recording"},{"version",1},{"clip",clip}});};
    CHECK(recordingSize(sample())==2);
    CHECK(!recordingSize(bytes(p)));
    trace["events"]=QJsonArray{};
    clip["trace"]=trace;
    CHECK(!recordingSize(sample())); // 有中断点，缺少对应事件
    trace["events"]=QJsonArray{QJsonValue(QJsonArray{1,4})};
    clip["trace"]=trace;
    CHECK(!recordingSize(sample())); // 映射变化，缺少配置版本
    auto revised=revision;
    revised["frame"]=1;
    trace["revisions"]=QJsonArray{revision,revised};
    clip["trace"]=trace;
    CHECK(recordingSize(sample())==2);
    clip["frames"]=QJsonArray{frames.at(0),frames.at(0)};
    CHECK(!recordingSize(sample()));
    clip["frames"]=QJsonArray{frames.at(0),QJsonArray{0.02,91,0,0,0,0,0,1}};
    CHECK(!recordingSize(sample()));
    clip["frames"]=QJsonArray{frames.at(0),QJsonArray{0.02}};
    CHECK(!recordingSize(sample()));
    return 0;
}
