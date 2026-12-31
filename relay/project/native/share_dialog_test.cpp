#include "stream.h"
#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QSettings>
#include <QTemporaryDir>
#include <cstdio>
#include <functional>
#include <utility>

namespace {
#define CHECK(condition) do { if(!(condition)){ \
    std::fprintf(stderr,"share check failed at line %d\n",__LINE__);return false; \
} } while(false)

// 只有合成数据和空白配置，不打开系统文件选择器，不实例化任何采集器。
QString sample(){
    QJsonArray devices,routes;
    for(int i=0;i<5;++i)
        devices.append(QJsonObject{{"id",QStringLiteral("sample%1").arg(i)},{"active",false}});
    for(int i=0;i<6;++i)
        routes.append(QJsonObject{{"source","sample"},{"gain",1},{"flip",false}});
    const QJsonArray rows{QJsonArray{0,0,0,0,0,0,0,0},QJsonArray{0.01,0,0,0,0,0,0,0}};
    const QJsonObject clip{{"name",QStringLiteral("合成样本")},{"date","demo"},{"frames",rows}};
    const QJsonObject root{{"format","relay-project"},{"version",1},{"created","2026-01-01T00:00:00.000Z"},
                           {"look",QJsonObject{}},{"profile",QJsonObject{}},{"devices",devices},
                           {"routes",routes},{"clips",QJsonArray{clip}}};
    return QString::fromUtf8(QJsonDocument(root).toJson(QJsonDocument::Indented));
}

struct Picker {
    inline static QString title,filter,suffix,suggestion,target;
    inline static auto mode=QFileDialog::AcceptOpen;
    inline static int decision=QDialog::Rejected,calls=0;
    inline static std::function<void()> during;
    explicit Picker(const QString &label){title=label;++calls;}
    void setAcceptMode(QFileDialog::AcceptMode value){mode=value;}
    void setNameFilter(const QString &value){filter=value;}
    void setDefaultSuffix(const QString &value){suffix=value;}
    void selectFile(const QString &value){suggestion=value;}
    int exec(){
        if(auto action=std::exchange(during,nullptr))action();
        return decision;
    }
    QStringList selectedFiles() const {return target.isEmpty()?QStringList{}:QStringList{target};}
};

bool reply(const QVariantMap &result,const QString &status,const QString &code={}){
    return result.size()==(code.isEmpty()?1:2)&&result.value("status").toString()==status&&
           (code.isEmpty()||result.value("code").toString()==code);
}

QByteArray read(const QString &path){
    QFile file(path);
    return file.open(QIODevice::ReadOnly)?file.readAll():QByteArray{};
}

bool dialogTest(const QDir &root){
    using namespace relay::file_save;
    const QString title=QStringLiteral("另存分享副本"),text=sample();
    bool saving=false;
    const auto save=[&](const QString &body){return share<Picker>(saving,body,title);};
    CHECK(reply(save("{}"),"error","invalid"));
    CHECK(reply(save(QString(1,QChar(0xd800))),"error","invalid"));
    CHECK(reply(save(QString(relay::project::maxBytes/3+1,QChar(0x6e29))),"error","size"));
    CHECK(Picker::calls==0&&!saving);

    const auto existing=root.filePath(QStringLiteral("原件.relay"));
    {
        QFile file(existing);
        CHECK(file.open(QIODevice::NewOnly|QIODevice::WriteOnly)&&file.write("keep",4)==4);
    }
    Picker::target=existing;
    QVariantMap nested;
    Picker::during=[&](){nested=save(text);};
    CHECK(reply(save(text),"cancelled"));
    CHECK(reply(nested,"error","busy")&&!saving&&Picker::calls==1);
    CHECK(read(existing)=="keep"&&Picker::title==title&&Picker::mode==QFileDialog::AcceptSave);
    CHECK(Picker::filter=="RELAY (*.relay)"&&Picker::suffix=="relay");
    CHECK(QRegularExpression(QStringLiteral("^Relay-Share-[0-9]{8}-[0-9]{6}\\.relay$")).match(Picker::suggestion).hasMatch());
    CHECK(project<Picker>(text,false,QStringLiteral("导出项目文件"))==Result::Cancelled);
    CHECK(Picker::suggestion.startsWith("Relay-Project-")&&read(existing)=="keep");

    Picker::decision=QDialog::Accepted;
    Picker::target.clear();
    CHECK(reply(save(text),"cancelled")&&!saving);
    Picker::target=root.filePath("wrong.relay.txt");
    CHECK(reply(save(text),"error","suffix")&&!saving&&!QFile::exists(Picker::target));
    Picker::target=root.filePath("absent/copy.relay");
    CHECK(reply(save(text),"error","write")&&!saving&&!QFile::exists(Picker::target));
    Picker::target=root.filePath(QStringLiteral("合成.RELAY"));
    CHECK(reply(save(text),"saved")&&!saving&&Picker::suggestion.startsWith("Relay-Share-"));
    CHECK(read(Picker::target)==text.toUtf8()&&read(existing)=="keep");
    CHECK(root.entryList(QDir::Files|QDir::Hidden).size()==2);
    return true;
}

bool verifyTest(QCoreApplication &app,const QDir &root){
    CHECK(app.arguments().contains("--verify"));
    const auto text=sample();
    Bridge bridge;
    int notices=0;
    QObject::connect(&bridge,&Bridge::saved,[&](const QString &){++notices;});
    app.setProperty("projectBytes",91);
    app.setProperty("projectClips",92);
    app.setProperty("projectFrames",93);
    const auto unchanged=[&](){
        return app.property("projectBytes").toInt()==91&&app.property("projectClips").toInt()==92&&
               app.property("projectFrames").toInt()==93&&notices==0;
    };
    QVariantMap result;
    CHECK(QMetaObject::invokeMethod(&bridge,"saveSharedProject",Qt::DirectConnection,
                                    Q_RETURN_ARG(QVariantMap,result),Q_ARG(QString,text)));
    CHECK(reply(result,"saved")&&unchanged());
    CHECK(app.property("sharedProjectBytes").toInt()==text.toUtf8().size());
    CHECK(app.property("sharedProjectFrames").toInt()==2);
    CHECK(reply(bridge.saveSharedProject("{}"),"error","invalid")&&unchanged());
    CHECK(app.property("sharedProjectBytes").toInt()==0&&app.property("sharedProjectFrames").toInt()==0);
    bridge.saveProject(text);
    CHECK(notices==1&&app.property("projectBytes").toInt()==text.toUtf8().size());
    CHECK(app.property("projectClips").toInt()==1&&app.property("projectFrames").toInt()==2);
    CHECK(app.property("sharedProjectBytes").toInt()==0&&app.property("sharedProjectFrames").toInt()==0);
    CHECK(root.entryList(QDir::Files|QDir::Hidden).isEmpty());
    return true;
}
} // namespace

int main(int argc,char **argv){
    QTemporaryDir sandbox(QDir::current().absoluteFilePath("relay-share-XXXXXX"));
    if(!sandbox.isValid())return 2;
    const QByteArray path=QFile::encodeName(sandbox.path());
    for(const auto *key:{"HOME","USERPROFILE","APPDATA","LOCALAPPDATA","XDG_CONFIG_HOME",
                         "XDG_DATA_HOME","XDG_CACHE_HOME","TMPDIR","TMP","TEMP"})
        if(!qputenv(key,path))return 2;
    if(!qputenv("QT_QPA_PLATFORM","offscreen"))return 2;
    QSettings::setDefaultFormat(QSettings::IniFormat);
    for(auto scope:{QSettings::UserScope,QSettings::SystemScope})
        QSettings::setPath(QSettings::IniFormat,scope,sandbox.path());
    QCoreApplication app(argc,argv);
    const QDir root(sandbox.path());
    const bool verify=app.arguments().contains("--verify");
    if(!(verify?verifyTest(app,root):dialogTest(root)))return 1;
    std::puts(verify?"verify ok":"dialog stub ok");
    return 0;
}
