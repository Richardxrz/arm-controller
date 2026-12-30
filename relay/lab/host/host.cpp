// Offline, out-of-process Qt harness. Loads the exact distribution HTML from
// an rcc file. Native signal source and bridge come from the target checkout.
#include <QApplication>
#include <QWebEngineProfile>
#include <QWebEnginePage>
#include <QWebEngineView>
#include <QWebEngineSettings>
#include <QWebEngineScriptCollection>
#include <QWebEngineScript>
#include <QWebEngineUrlRequestInterceptor>
#include <QWebChannel>
#include <QThread>
#include <QMainWindow>
#include <QScreen>
#include <QJsonObject>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSaveFile>
#include <QFile>
#include <QResource>
#include <QElapsedTimer>
#include <QTimer>
#include <functional>
#include <cmath>
#include "stream.h"

class NoRemote final : public QWebEngineUrlRequestInterceptor {
public:
    int blocked=0;
    void interceptRequest(QWebEngineUrlRequestInfo &r) override {
        const auto s=r.requestUrl().scheme();
        if(s!="qrc"&&s!="data"&&s!="blob"&&s!="about"){ r.block(true);++blocked; }
    }
};
class LabPage final : public QWebEnginePage {
public:
    using QWebEnginePage::QWebEnginePage;
    std::function<void(QJsonObject)> emitRecord;
    void javaScriptConsoleMessage(JavaScriptConsoleMessageLevel level,const QString &msg,int line,const QString &) override{
        if(msg.startsWith("@@RELAY/")){
            auto doc=QJsonDocument::fromJson(msg.mid(8).toUtf8());
            if(doc.isObject()) emitRecord(doc.object());
            else emitRecord({{"type","invalid-json"},{"head",msg.left(90)}});
        }else if(level==ErrorMessageLevel){
            emitRecord({{"type","console-error"},{"text",msg.left(280)},{"line",line}});
        }
    }
    bool acceptNavigationRequest(const QUrl &url,NavigationType,bool main) override {
        return main && url==QUrl("qrc:/ui/index.html");
    }
    QWebEnginePage *createWindow(WebWindowType) override {return nullptr;}
};

QByteArray read(const QString& path){
    QFile f(path);
    if(!f.open(QIODevice::ReadOnly))return {};
    return f.readAll();
}
int main(int argc,char** argv){
    QElapsedTimer clock;clock.start();
    QApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
    QApplication app(argc,argv);
    app.setApplicationName("RelayPerformanceLab");
    app.setQuitOnLastWindowClosed(false);
    auto args=app.arguments();
    if(args.size()!=5 || !QResource::registerResource(args[1]))return 21;
    const auto cfg=QJsonDocument::fromJson(read(args[3])).object();
    const auto probe=read(args[2]);
    QFile log(args[4]);
    if(!log.open(QIODevice::WriteOnly|QIODevice::Truncate)||probe.isEmpty()||cfg.isEmpty()) return 22;
    auto ms=[&]{return clock.nsecsElapsed()/1000000.;};
    auto record=[&](QJsonObject data) {
        data["ms"]=ms();
        log.write(QJsonDocument(data).toJson(QJsonDocument::Compact)+"\n");
        log.flush();
    };
    const bool soak=cfg["mode"]=="soak";
    const bool capture=cfg["mode"]=="capture";
    int nSource=0,wrong=0,prevFrame=0,first=0,last=0;
    double begin=0,finish=0;
    bool steady=false,finished=false;
    QJsonArray gaps;
    NoRemote firewall;
    QWebEngineProfile profile;
    profile.setUrlRequestInterceptor(&firewall);
    profile.setHttpCacheType(QWebEngineProfile::MemoryHttpCache);
    profile.setPersistentCookiesPolicy(QWebEngineProfile::NoPersistentCookies);
    QMainWindow window;
    window.setAttribute(Qt::WA_DontShowOnScreen);
    window.setAttribute(Qt::WA_ShowWithoutActivating);
    window.setWindowFlag(Qt::WindowDoesNotAcceptFocus,true);
    auto view=new QWebEngineView(&window);
    auto page=new LabPage(&profile,view);
    view->setPage(page);
    view->setContextMenuPolicy(Qt::NoContextMenu);
    window.setCentralWidget(view);
    window.resize(cfg["width"].toInt(1280),cfg["height"].toInt(720));
    auto settings=page->settings();
    settings->setAttribute(QWebEngineSettings::LocalContentCanAccessRemoteUrls,false);
    settings->setAttribute(QWebEngineSettings::LocalContentCanAccessFileUrls,false);
    settings->setAttribute(QWebEngineSettings::JavascriptCanOpenWindows,false);
    settings->setAttribute(QWebEngineSettings::WebGLEnabled,true);
    QWebEngineScript js;
    js.setName("relay-probe");
    js.setSourceCode(QString::fromUtf8("window.__labConfig="+QJsonDocument(cfg).toJson(QJsonDocument::Compact)+";\n"+probe));
    js.setWorldId(QWebEngineScript::MainWorld);
    js.setInjectionPoint(QWebEngineScript::DocumentCreation);
    page->scripts().insert(js);
    QThread worker;
    auto source=new Source;
    source->moveToThread(&worker);
    QObject::connect(&worker,&QThread::finished,source,&QObject::deleteLater);
    auto channel=new QWebChannel(page);
    auto bridge=new Bridge(channel);
    channel->registerObject(QStringLiteral("relay"),bridge);
    page->setWebChannel(channel);
    QObject::connect(bridge,&Bridge::ready,source,&Source::start);
    QObject::connect(source,&Source::batch,bridge,&Bridge::stream);
    QObject::connect(bridge,&Bridge::stream,&window,[&](const QVariantList &rows){
        const double now=ms();
        const auto head=qRound(rows.first().toList().first().toDouble()*100);
        const auto tail=qRound(rows.last().toList().first().toDouble()*100);
        if(prevFrame&&head!=prevFrame+1)wrong+=qMax(1,qAbs(head-prevFrame-1));
        if(tail-head+1!=rows.size())++wrong;
        if(steady){
            if(first==0){first=tail;begin=now;}
            else gaps.append(now-finish);
            last=tail;finish=now;
        }
        prevFrame=tail;
        nSource+=rows.size();
    });
    QObject::connect(page,&QWebEnginePage::renderProcessTerminated,&window,[&](QWebEnginePage::RenderProcessTerminationStatus s,int code){
        if(!finished){record({{"type","render-exit"},{"status",int(s)},{"code",code}});app.exit(30);}
    });
    QTimer sampler;
    sampler.setInterval(1000);
    QObject::connect(&sampler,&QTimer::timeout,&window,[&]{
        if(soak)page->runJavaScript("window.__soakPoll?.()");
    });
    page->emitRecord=[&](QJsonObject data){
        const auto type=data["type"].toString();
        if(type=="phase")steady=(data["name"]=="steady");
        if(type=="visibility"){
            const bool active=data["show"].toBool();
            QTimer::singleShot(0,&window,[&,active]{
                window.setVisible(active);
                page->setVisible(active);
            });
        }
        if(type=="beat"||type=="done"||type=="fault"){
            data["nativeFrames"]=nSource;data["nativeErrors"]=wrong;
            data["blocked"]=firewall.blocked;
        }
        if(type=="done"||type=="fault"){
            data["nativeGaps"]=gaps;
            data["steadyHz"]=finish>begin?1000.*(last-first)/(finish-begin):0.;
            data["steadyFrames"]=last-first;
            finished=true;
            sampler.stop();
            const int exitCode=type=="done"?0:31;
            QTimer::singleShot(50,&window,[&,exitCode] {app.exit(exitCode);});
        }
        if(type=="shot"&&capture){
            int idx=data["i"].toInt();
            QTimer::singleShot(80,&window,[&,idx]{
                bool ok=view->grab().save(QStringLiteral("view-%1.png").arg(idx));
                record({{"type","captured"},{"index",idx},{"ok",ok}});
                page->runJavaScript("window.__nextShot?.()");
            });
        }
        record(data);
    };
    worker.start();
    if(soak)sampler.start();
    record({{"type","host"},{"qt",qVersion()},{"dpr",window.devicePixelRatioF()},{"refresh",window.screen()->refreshRate()}});
    QTimer::singleShot(int(1000*cfg["timeout"].toDouble(240)),&window,[&]{record({{"type","timeout"},{"frames",nSource},{"errors",wrong}});app.exit(40);});
    window.show();
    page->setVisible(true);
    page->load(QUrl(QStringLiteral("qrc:/ui/index.html")));
    int result=app.exec();
    finished=true;
    worker.quit();worker.wait();
    return result;
}
