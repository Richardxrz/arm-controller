#include <QApplication>
#include <QFile>
#include <QIcon>
#include <QMainWindow>
#include <QScreen>
#include <QThread>
#include <QTimer>
#include <QJsonArray>
#include <QWebChannel>
#include <QWebEnginePage>
#include <QWebEngineProfile>
#include <QWebEngineSettings>
#include <QWebEngineUrlRequestInterceptor>
#include <QWebEngineView>
#include <QDateTime>
#include <QDir>
#include <QStandardPaths>
#include <QJsonDocument>
#include <QJsonObject>
#include <QCloseEvent>
#include <QMessageBox>
#include "stream.h"
#include "port_observer.h"

#ifdef Q_OS_WIN
#include <windows.h>
#include <dwmapi.h>
#endif

class LocalResources final : public QWebEngineUrlRequestInterceptor {
public:
    using QWebEngineUrlRequestInterceptor::QWebEngineUrlRequestInterceptor;
    void interceptRequest(QWebEngineUrlRequestInfo &info) override {
        const auto url=info.requestUrl();
        if(url.scheme()!="qrc" && url.scheme()!="data" && url.scheme()!="blob" && url.toString()!="about:blank")
            info.block(true);
    }
};

class Page final : public QWebEnginePage {
public:
    using QWebEnginePage::QWebEnginePage;
protected:
    bool acceptNavigationRequest(const QUrl& url,NavigationType type,bool main) override{
        if(!main) return false;
        return url==QUrl(QStringLiteral("qrc:/ui/index.html")) && type!=QWebEnginePage::NavigationTypeReload;
    }
    QWebEnginePage *createWindow(WebWindowType) override{return nullptr;}
};

class Workbench final : public QMainWindow {
    bool closing_=false;
public:
    bool test=false;
    QWebEngineView *view=nullptr;
    explicit Workbench(QWebEngineProfile *profile){
        setWindowTitle(QStringLiteral("Relay  ·  I/O 控制终端"));
        view=new QWebEngineView(this);
        auto page=new Page(profile,view);
        page->setBackgroundColor(QColor("#f4f6f8"));
        view->setPage(page);
        view->setContextMenuPolicy(Qt::NoContextMenu);
        setCentralWidget(view);
        resize(1380,870);
        setMinimumSize(740,520);
#ifdef Q_OS_WIN
        connect(page,&QWebEnginePage::titleChanged,this,[this](const QString &title){
            const BOOL dark=title.endsWith(QStringLiteral(" · 深色"))?TRUE:FALSE;
            DwmSetWindowAttribute(reinterpret_cast<HWND>(winId()),20,&dark,sizeof(dark));
        });
#endif
    }
protected:
    void closeEvent(QCloseEvent *event) override {
        if(test||closing_){ event->accept();return; }
        event->ignore();
        QPointer<Workbench> self(this);
        view->page()->runJavaScript(QStringLiteral("document.documentElement.dataset.hasRecordings==='yes'"),[self](const QVariant &pending){
            if(!self||self->closing_)return;
            if(pending.toBool() && QMessageBox::question(self,QStringLiteral("结束本次会话"),
                    QStringLiteral("仍在录制或尚未导出项目的片段可能丢失。建议先停止录制并导出项目文件。确定关闭 Relay 吗？"),
                    QMessageBox::Yes|QMessageBox::No,QMessageBox::No)!=QMessageBox::Yes)return;
            self->closing_=true;
            self->close();
        });
        // If the renderer has terminated its JavaScript callback returns an invalid QVariant.
    }
};

// 在旧检查通过后再演练项目导出。仅记录结构摘要，不在磁盘生成项目副本。
static void projectResult(QPointer<Workbench> window,int attempts){
    if(!window)return;
    window->view->page()->runJavaScript(QStringLiteral("document.body.dataset.projectCheck||'pending'"),
        [window,attempts](const QVariant &value){
            if(!window)return;
            const auto state=value.toString();
            const auto bytes=qApp->property("projectBytes").toInt();
            const int mapping=qApp->property("mappingBytes").toInt();
            const int recorded=qApp->property("recordingFrames").toInt();
            const auto input=qApp->property("inputCsvVerified").toBool();
            const auto controller=qApp->property("controllerCsvVerified").toBool();
            const auto observation=qApp->property("observationPoints").toInt();
            if(attempts>0&&(state=="pending"||(state=="ready"&&(!bytes||!input||!controller||!mapping||!recorded||!observation)))){
                QTimer::singleShot(120,window.data(),[window,attempts]{projectResult(window,attempts-1);});
                return;
            }
            const auto clips=qApp->property("projectClips").toInt();
            const auto frames=qApp->property("projectFrames").toInt();
            // 上一步录制了一段，内置演示不应写进项目。
            const bool ok=state=="ready"&&bytes>0&&clips==1&&frames>=2&&input&&controller&&mapping>0&&recorded==frames&&observation==6;
            const QJsonObject result{{"status",state},{"bytes",bytes},{"clips",clips},{"frames",frames},{"savedPoint",state=="ready"},{"inputCsv",input},{"controllerCsv",controller},{"mappingBytes",mapping},{"recordingFrames",recorded},{"observationPoints",observation},{"ok",ok}};
            const auto report=QJsonDocument(result).toJson();
            QFile dump(QStringLiteral("project-qa.json"));
            const bool written=dump.open(QIODevice::WriteOnly)&&dump.write(report)==report.size();
            QCoreApplication::exit(ok&&written?0:10);
        });
}
static void checkProject(Workbench &window){
    window.view->page()->runJavaScript(QStringLiteral(R"JS(
        (() => {
          const pause=()=>new Promise(resolve=>setTimeout(resolve,60))
          const waitFor=async (find,reason)=>{
            for(let i=0;i<20;i++){
              const result=find()
              if(result)return result
              await pause()
            }
            throw Error(reason)
          }
          const key=(key,code,combo=false)=>(document.activeElement||document.body).dispatchEvent(
            new KeyboardEvent('keydown',{key,code,ctrlKey:combo,shiftKey:combo,bubbles:true,cancelable:true}))
          const closed=()=>!document.querySelector('dialog[open]')
          const verify=async()=>{
            document.querySelector('dialog.load-dialog [aria-label="关闭负载分析"]')?.click()
            await waitFor(closed,'loads-open')
            key('S','KeyS',true)
            const button=await waitFor(()=>document.querySelector('button[aria-label="导出项目文件"]:enabled'),'project-unavailable')
            const dialog=button.closest('dialog')
            button.click()
            await pause()
            const click=async (selector,name)=>{
              const b=await waitFor(()=>Array.from(document.querySelectorAll(selector+' button:not(:disabled)'))
                .find(el=>el.textContent.trim()===name),'missing-'+name)
              b.click();await pause()
            }
            // --verify 使用独立的临时配置。验证完整事务，不读取已有项目。
            await click('.project-sheet','新建保存点')
            const name=await waitFor(()=>document.querySelector('#savepoint-name'),'savepoint-input')
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(name,'离线检查')
            name.dispatchEvent(new Event('input',{bubbles:true}))
            await click('.project-sheet','保存副本')
            await waitFor(()=>document.querySelector('.project-sheet .project-row[data-kept=true]'),'savepoint-storage')
            // 合成键盘事件没有浏览器默认动作，原生对话框需显式发起取消。
            if(!closed()&&key('Escape','Escape')&&dialog?.open){
              if(dialog.requestClose)dialog.requestClose()
              else dialog.dispatchEvent(new Event('cancel',{cancelable:true}))
            }
            await waitFor(closed,'project-open')
            await click('nav','数据回放')
            // 上一项检查明确选中过内置演示。回到本次生成的片段，再核对两个导出的帧数。
            const recorded=await waitFor(()=>document.querySelector('.replay .clip:not([data-clip="0"])'),'no-recorded-clip')
            recorded.click()
            await waitFor(()=>recorded.classList.contains('chosen'),'recorded-clip-not-selected')
            document.querySelector('.replay .trace-launch')?.click()
            await click('.trace-sheet','导出完整片段')
            document.querySelector('.trace-sheet [aria-label="关闭片段详情"]')?.click()
            await waitFor(closed,'trace-open')
            await click('nav','输入映射')
            await click('.tab-host:not([hidden])','方案文件')
            await click('.route-files','导出草稿')
            document.querySelector('.route-files [aria-label="关闭方案文件"]')?.click()
            await waitFor(closed,'mapping-open')
            // 此段仅在 --verify 中运行。测试期间不调用浏览器的真实设备接口。
            Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[
              {index:0,connected:true,axes:[.25,-.75],mapping:'standard',timestamp:1,
                buttons:[{value:1,pressed:true},{value:0,pressed:false}]}]})
            try{
              await click('nav','设备中心')
              await click('.device-page','输入观察')
              await click('.input-lab','开始观察')
              await waitFor(()=>Number(document.querySelector('.input-lab .pad-stats dd')?.textContent)>=2,'no-samples')
              await click('.input-lab','导出 CSV')
              await click('.input-lab','在日志中查看')
              await waitFor(()=>document.querySelector('.input-lab .log-domain')?.textContent.includes('gamepad-1'),'log-import')
              // 此处只允许 --verify 专用内存端口。
              await click('.input-lab','自定义控制器')
              await click('.wire-panel','串口接收')
              await click('.wire-panel','查找端口')
              const option=await waitFor(()=>Array.from(document.querySelectorAll('#wire-key option')).find(item=>item.textContent==='TEST-CSV'),'port-sample')
              const picker=option.parentElement
              Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(picker,option.value)
              picker.dispatchEvent(new Event('change',{bubbles:true}))
              await click('.wire-panel','开始接收')
              await waitFor(()=>document.querySelector('.wire-metrics dd')?.textContent==='3','port-reading')
              await click('.wire-panel','停止接收')
              await waitFor(()=>document.querySelector('.wire-panel .receive[data-clock="native"]')?.dataset.blocks==='2','native-receive-stats')
              await click('.wire-panel','导出控制器 CSV')
              await click('.wire-panel','加入设备中心')
              await click('.wire-panel','采集诊断')
              await waitFor(()=>document.querySelector('.io-diagnostics .dg-stats dd')?.textContent==='3','observation-snapshot')
              await click('.io-diagnostics','导出快照')
              await click('.io-diagnostics','确认导出')
              await waitFor(()=>document.querySelector('.io-diagnostics .dg-message'),'observation-export')
              document.querySelector('.io-diagnostics [aria-label="关闭采集诊断"]').click()
              await waitFor(()=>!document.querySelector('.io-diagnostics'),'observation-open')
              await click('.wire-panel','在日志中查看')
              await waitFor(()=>document.querySelector('.input-lab .log-domain')?.textContent.includes('controller-port'),'controller-log')
              document.querySelector('.input-lab [aria-label="关闭输入观察"]').click()
              await waitFor(closed,'inputs-open')
            }finally{delete navigator.getGamepads}
          }
          verify().then(()=>document.body.dataset.projectCheck='ready')
                  .catch(error=>document.body.dataset.projectCheck=error.message)
        })()
    )JS"));
    projectResult(&window,145);
}

// 在已有 --verify 的独立临时配置内，通过真实页面触发回放、负载估算和两个导出入口。
static void checkLoads(Workbench &window) {
    auto page=window.view->page();
    page->runJavaScript(QStringLiteral(R"JS(
      (() => {
        document.querySelectorAll('nav button')[3].click()
        const step=async ()=>{
          const pause=ms=>new Promise(r=>setTimeout(r,ms))
          const choose=async selector=>{
            for(let i=0;i<30;i++){
              const b=document.querySelector(selector)
              if(b){b.click();await pause(120);return}
              await pause(100)
            }
            throw new Error(selector)
          }
          await choose('.tab .clips .clip[data-clip="0"]')
          await choose('.tab .joint-tabs button:last-child')
          const input=document.querySelector('.tab .transport input')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'1.50')
          input.dispatchEvent(new Event('input',{bubbles:true}))
          await pause(180)
          await choose('.tab .load-open')
          await choose('dialog.load-dialog footer .secondary')
          await choose('.load-views button[data-view="formula"]')
          const residual=document.querySelector('.term-grid')?.dataset.residual
          if(!(Number(residual)<1e-8))throw Error('formula')
          await choose('.load-views button[data-view="model"]')
          const grams=Number(document.querySelector('[data-tool-grams]')?.dataset.toolGrams)
          if(!(Math.abs(grams-1230.91012)<1e-3))throw Error('payload')
          document.body.dataset.loadGrams=grams
          document.body.dataset.loadResidual=residual
          await choose('.profile-actions button:last-child')
          await choose('.load-views button:first-child')
        }
        step().then(()=>document.body.dataset.loads='ready').catch(error=>{
          document.body.dataset.loads='error';document.body.dataset.loadError=error.message
        })
      })()
    )JS"));
    QTimer::singleShot(4200,&window,[&window,page]{
        page->runJavaScript(QStringLiteral(R"JS(
           JSON.stringify({
             status:document.body.dataset.loads,error:document.body.dataset.loadError,
             grams:document.body.dataset.loadGrams,
             residual:document.body.dataset.loadResidual,
             columns:document.querySelectorAll('.load-dialog .load-hd span').length,
             nm:Array.from(document.querySelectorAll('.tab .load-value'),b=>Number(b.dataset.nm)),
             joint:document.querySelector('.tab .load-value[data-peak="34.4"],.tab .load-value[data-peak="31.7"] .load-sku')?.innerText,
             mode:document.querySelector('.tab .load-value')?.dataset.mode,
             cells:document.querySelectorAll('.load-dialog .load-table [data-axis]').length,
             step:document.querySelector('.tab .transport input')?.value
           })
        )JS"),[&window](const QVariant &s){
            auto result=QJsonDocument::fromJson(s.toString().toUtf8()).object();
            const auto torque=result.value("nm").toArray();
            result["csv"]=qApp->property("loadCsvChecked").toBool();
            result["profile"]=qApp->property("loadProfileChecked").toBool();
            const bool ok=torque.size()==6&&qAbs(torque.at(1).toDouble()+9.568794807)<1e-6&&
                result.value("columns").toInt()==6&&result.value("cells").toInt()==6&&
                result.value("mode").toString()=="1"&&result.value("status").toString()=="ready"&&
                result.value("csv").toBool()&&result.value("profile").toBool();
            result["ok"]=ok;
            QFile dump(QStringLiteral("loads-qa.json"));
            if(dump.open(QIODevice::WriteOnly))dump.write(QJsonDocument(result).toJson());
            window.view->grab().save(QStringLiteral("loads-qa.png"));
            if(!ok){QCoreApplication::exit(9);return;}
            checkProject(window);
        });
    });
}

int main(int argc,char **argv){
    QApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
    QApplication app(argc,argv);
    app.setApplicationName(QStringLiteral("Relay"));
    app.setApplicationVersion(QStringLiteral(RELAY_VERSION));
    app.setWindowIcon(QIcon(QStringLiteral(":/brand/relay.png")));
    LocalResources resources;
    const bool verifying=app.arguments().contains("--verify");
    QWebEngineProfile profile(verifying?QString():QStringLiteral("RelayLocal"));
    if(!verifying){
#ifdef Q_OS_WIN
        const auto data=QDir(QCoreApplication::applicationDirPath()).absoluteFilePath(QStringLiteral("../RelayData"));
#else
        const auto data=QStandardPaths::writableLocation(QStandardPaths::AppLocalDataLocation);
#endif
        profile.setPersistentStoragePath(QDir::cleanPath(data+QStringLiteral("/library")));
        profile.setCachePath(QDir::cleanPath(data+QStringLiteral("/cache")));
    }
    profile.setUrlRequestInterceptor(&resources);
    profile.setHttpCacheType(QWebEngineProfile::MemoryHttpCache);
    profile.setPersistentCookiesPolicy(QWebEngineProfile::NoPersistentCookies);
    Workbench window(&profile);
    auto page=window.view->page();
    auto settings=page->settings();
    settings->setAttribute(QWebEngineSettings::LocalContentCanAccessRemoteUrls,false);
    settings->setAttribute(QWebEngineSettings::LocalContentCanAccessFileUrls,false);
    settings->setAttribute(QWebEngineSettings::JavascriptCanOpenWindows,false);
    settings->setAttribute(QWebEngineSettings::JavascriptCanAccessClipboard,false);
    settings->setAttribute(QWebEngineSettings::WebGLEnabled,true);
    QThread worker;
    auto source=new Source;
    source->moveToThread(&worker);
    QObject::connect(&worker,&QThread::finished,source,&QObject::deleteLater);
    auto channel=new QWebChannel(page);
    auto bridge=new Bridge(channel);
    channel->registerObject(QStringLiteral("relay"),bridge);
    auto inputPorts=new PortObserver(verifying,channel);
    channel->registerObject(QStringLiteral("inputPorts"),inputPorts);
    page->setWebChannel(channel);
    QObject::connect(bridge,&Bridge::ready,source,&Source::start);
    QObject::connect(source,&Source::batch,bridge,&Bridge::stream);
    worker.start();

    window.test=app.arguments().contains("--verify");
    if(window.test){
        // Explicit local QA mode captures only this application's widget.
        QObject::connect(page,&QWebEnginePage::loadFinished,&window,[&window,page](bool ok){
            if(!ok){QCoreApplication::exit(2);return;}
            QTimer::singleShot(3800,&window,[&window,page]{
                page->runJavaScript(QStringLiteral(R"JS(
                JSON.stringify({
                    backend:document.querySelector('.status-right')?.innerText,
                    status:document.querySelector('.status-left')?.innerText,
                    renderer:document.querySelector('.viewport')?.dataset.mode,
                    joints:[...document.querySelectorAll('.joint output')].map(x=>x.innerText),
                    cards:document.querySelectorAll('.device-row').length,
                    driveInfo:!!document.querySelector('.drive-button'),
                    inner:[innerWidth,innerHeight],dpr:devicePixelRatio,
                    issue:[...document.querySelectorAll('.device-list,.event-list,.workspace,.topbar,.event span')].filter(x=>x.scrollWidth>x.clientWidth+1||x.scrollHeight>x.clientHeight+2).map(x=>x.className)
                })
                )JS"),[&window](const QVariant &v){
                    auto json=v.toString().toUtf8();
                    auto obj=QJsonDocument::fromJson(json).object();
                    QFile state(QStringLiteral("relay-qa.json"));
                    const bool ok=state.open(QIODevice::WriteOnly)&&state.write(json)==json.size();
                    state.close();
                    const bool img=window.view->grab().save(QStringLiteral("relay-qa.png"));
                    const bool passed=ok&&img&&obj.value("backend").toString().contains("C++")&&obj.value("status").toString().contains("Hz")
                        &&obj.value("cards").toInt()==5&&!obj.value("renderer").toString().isEmpty()&&obj.value("driveInfo").toBool();
                    if(!passed){QCoreApplication::exit(3);return;}
                    auto p=window.view->page();
                    p->runJavaScript(QStringLiteral(R"JS(
                        (() => {
                            const input=document.querySelectorAll('.rail input')[2]
                            const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
                            set.call(input,'37.5')
                            input.dispatchEvent(new Event('input',{bubbles:true}))
                            document.querySelector('.top-actions .primary').click()
                        })()
                    )JS"));
                    QTimer::singleShot(880,&window,[&window,p]{
                        p->runJavaScript(QStringLiteral(R"JS(
                            (() => {
                                const b=document.querySelector('.recording')
                                const v=document.querySelectorAll('.joint output')[2].innerText
                                const ok=Boolean(b)&&v.includes('37.5')&&document.querySelector('.return-one')!==null
                                b?.click()
                                document.querySelector('.follow')?.click()
                                document.querySelectorAll('nav button')[3].click()
                                return ok
                            })()
                        )JS"),[&window,p](const QVariant &live){
                            if(!live.toBool()){QCoreApplication::exit(5);return;}
                            QTimer::singleShot(1600,&window,[p,&window]{
                                p->runJavaScript(QStringLiteral(R"JS(
                                    document.querySelectorAll('.clip').length===2 &&
                                    Number(document.querySelector('.transport input')?.max)>.1 &&
                                    document.querySelectorAll('.joint output')[2]?.innerText.includes('37.5')
                                )JS"),[p,&window](const QVariant &replay){
                                    if (!replay.toBool()){QCoreApplication::exit(6);return;}
                                    QFile example(QStringLiteral(":/samples/bracket.step"));
                                    if(!example.open(QIODevice::ReadOnly)){QCoreApplication::exit(7);return;}
                                    const auto payload=QString::fromLatin1(example.readAll().toBase64());
                                    p->runJavaScript(QStringLiteral(R"JS(
                                      (() => {
                                        document.querySelectorAll('nav button')[4].click();
                                        const load=()=>{
                                          const input=document.querySelector('.lib-layout input[type=file]');
                                          if(!input){setTimeout(load,100);return;}
                                          const data=new DataTransfer();
                                          data.items.add(new File([atob('%1')],'bracket.step'));
                                          input.files=data.files;
                                          input.dispatchEvent(new Event('change',{bubbles:true}));
                                        };
                                        setTimeout(load,400);
                                      })()
                                    )JS").arg(payload));
                                    QTimer::singleShot(5700,&window,[p,&window]{
                                        p->runJavaScript(QStringLiteral(R"JS(
                                            JSON.stringify({
                                                model:document.querySelector('.lib-name')?.innerText,
                                                size:document.querySelector('.lib-size')?.innerText,
                                                triangles:document.querySelector('.lib-triangles')?.innerText,
                                                status:document.querySelector('.lib-list')?.innerText
                                            })
                                        )JS"),[&window](const QVariant &s){
                                            const auto raw=s.toString().toUtf8();
                                            const auto result=QJsonDocument::fromJson(raw).object();
                                            QFile dump(QStringLiteral("cad-qa.json"));
                                            if(dump.open(QIODevice::WriteOnly))dump.write(raw);
                                            window.view->grab().save(QStringLiteral("cad-qa.png"));
                                            if(result.value("triangles").toString()!="264"||
                                                !result.value("size").toString().contains("80")){QCoreApplication::exit(8);return;}
                                            checkLoads(window);
                                        });
                                    });
                                });
                            });
                        });
                    });
                });
            });
        });
        QTimer::singleShot(42000,&window,[]{QCoreApplication::exit(4);});
    }

    const auto size=QGuiApplication::primaryScreen()->availableGeometry().size();
    if(window.test){
        window.resize(qMin(size.width()-16,1440),qMin(size.height()-56,900));
        window.setAttribute(Qt::WA_ShowWithoutActivating);
        window.setAttribute(Qt::WA_DontShowOnScreen);
        window.setWindowFlag(Qt::WindowDoesNotAcceptFocus,true);
        window.show();
    }else if(size.width()<1530||size.height()<980)window.showMaximized();
    else window.show();
    page->load(QUrl(QStringLiteral("qrc:/ui/index.html")));
    const int result=app.exec();
    worker.quit();
    worker.wait();
    return result;
}
