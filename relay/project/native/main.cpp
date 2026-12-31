#include <QApplication>
#include <QFile>
#include <QIcon>
#include <QMainWindow>
#include <QScreen>
#include <QThread>
#include <QTimer>
#include <QDeadlineTimer>
#include <QPointer>
#include <functional>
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
#include <QVariant>
#include <QCloseEvent>
#include <QMessageBox>
#include "stream.h"
#include "port_observer.h"

#if defined(Q_OS_LINUX) && !defined(Q_OS_ANDROID)
#include "linux_storage.hpp"
#include <QLabel>
#include <QPalette>
#include <memory>
#endif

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
        view->page()->runJavaScript(QStringLiteral("document.documentElement.dataset.hasRecordings==='yes'||document.documentElement.dataset.hasTemporaryData==='yes'"),[self](const QVariant &pending){
            if(!self||self->closing_)return;
            if(pending.toBool() && QMessageBox::question(self,QStringLiteral("结束本次会话"),
                    QStringLiteral("未保存的录制和临时记录可能丢失。录制可随工程导出，采集快照、联合回放和卡片模板需单独导出。确定关闭 Relay 吗？"),
                    QMessageBox::Yes|QMessageBox::No,QMessageBox::No)!=QMessageBox::Yes)return;
            self->closing_=true;
            self->close();
        });
        // If the renderer has terminated its JavaScript callback returns an invalid QVariant.
    }
};

// 以下检查只在 --verify 的临时配置运行。每次只发出一条页面查询，回调结束后
// 再安排下一次，避免高缩放截图、慢渲染或后台定时器节流使点击顺序发生变化。
static void verifyStage(const QString &name){
    qApp->setProperty("verifyStage",name);
    qApp->setProperty("verifyLast",QJsonObject{});
}
static void verifyFailure(int code,const QString &reason){
    const QJsonObject detail{{"stage",qApp->property("verifyStage").toString()},
        {"exitCode",code},{"reason",reason},{"last",qApp->property("verifyLast").toJsonObject()}};
    QFile dump(QStringLiteral("verify-failure.json"));
    if(dump.open(QIODevice::WriteOnly))dump.write(QJsonDocument(detail).toJson());
    QCoreApplication::exit(code);
}
using VerifyCheck=std::function<bool(QJsonObject,bool)>;
static void pollPage(QPointer<Workbench> window,const QString &script,QDeadlineTimer deadline,const VerifyCheck &check){
    if(!window)return;
    window->view->page()->runJavaScript(script,[window,script,deadline,check](const QVariant &value){
        if(!window||QCoreApplication::closingDown())return;
        const auto data=QJsonDocument::fromJson(value.toString().toUtf8()).object();
        if(!data.isEmpty())qApp->setProperty("verifyLast",data);
        if(check(data,deadline.hasExpired()))return;
        QTimer::singleShot(90,window.data(),[window,script,deadline,check]{pollPage(window,script,deadline,check);});
    });
}

// 在旧检查通过后再演练项目导出。仅记录结构摘要，不在磁盘生成项目副本。
static void projectResult(QPointer<Workbench> window,int attempts){
    if(!window)return;
    window->view->page()->runJavaScript(QStringLiteral(R"JS(
        JSON.stringify({state:document.body.dataset.projectCheck||'pending',
                        platform:JSON.parse(document.body.dataset.checkedPlatform||'null'),
                        videoPreview:JSON.parse(document.body.dataset.checkedVideo||'null')})
    )JS"),
        [window,attempts](const QVariant &value){
            if(!window)return;
            const auto checked=QJsonDocument::fromJson(value.toString().toUtf8()).object();
            const auto state=checked.value("state").toString(QStringLiteral("pending"));
            const auto bytes=qApp->property("projectBytes").toInt();
            const int mapping=qApp->property("mappingBytes").toInt();
            const int recorded=qApp->property("recordingFrames").toInt();
            const auto input=qApp->property("inputCsvVerified").toBool();
            const auto controller=qApp->property("controllerCsvVerified").toBool();
            const auto observation=qApp->property("observationPoints").toInt();
            const auto sources=qApp->property("cooperationSources").toInt();
            const auto points=qApp->property("cooperationPoints").toInt();
            const auto marks=qApp->property("cooperationMarks").toInt();
            const bool cooperation=sources==4&&points==48&&marks==25;
            const QJsonObject joint{{"sources",sources},{"points",points},{"marks",marks}};
            const auto video=checked.value("videoPreview").toObject();
            const bool videoOk=video==QJsonObject{{"width",960},{"height",540},{"bars",6},
                {"cameraHidden",true},{"recordDisabled",true}};
            // 只认本轮原生保存端解析到的卡片数。未收到异步回调与收到拒绝结果（0）分开处理。
            const auto savedCards=qApp->property("extensionCards");
            const int extensionCards=savedCards.typeId()==QMetaType::Int?savedCards.toInt():0;
            const auto savedShare=qApp->property("sharedProjectFrames");
            const int sharedFrames=savedShare.typeId()==QMetaType::Int?savedShare.toInt():0;
            const auto savedLength=qApp->property("sharedProjectBytes");
            const bool shareOk=savedLength.typeId()==QMetaType::Int&&savedLength.toInt()>0&&
                sharedFrames>=2&&sharedFrames==recorded;
            qApp->setProperty("verifyLast",QJsonObject{{"state",state},{"bytes",bytes},{"inputCsv",input},
                {"controllerCsv",controller},{"mappingBytes",mapping},{"recordingFrames",recorded},{"observationPoints",observation},
                {"cooperation",joint},{"videoPreview",video},{"extensionCards",extensionCards},{"sharedProjectFrames",sharedFrames}});
            if(attempts>0&&(state=="pending"||(state=="ready"&&
                (!bytes||!input||!controller||!mapping||!recorded||!observation||!cooperation||!savedCards.isValid()||!savedShare.isValid())))){
                QTimer::singleShot(120,window.data(),[window,attempts]{projectResult(window,attempts-1);});
                return;
            }
            const auto clips=qApp->property("projectClips").toInt();
            const auto frames=qApp->property("projectFrames").toInt();
            const auto channel=window->view->page()->webChannel();
            const auto bridge=channel?qobject_cast<Bridge*>(channel->registeredObjects().value(QStringLiteral("relay"))):nullptr;
            const auto expected=bridge?QJsonObject::fromVariantMap(bridge->platformInfo()):QJsonObject{};
            const bool platformOk=expected.size()==5 && checked.value("platform").toObject()==expected &&
                expected.value("appVersion").toString()==QStringLiteral(RELAY_VERSION) &&
                expected.value("qtVersion").toString()==QString::fromLatin1(qVersion());
            // 上一步录制了一段，内置演示不应写进项目。
            const bool ok=state=="ready"&&bytes>0&&clips==1&&frames>=2&&input&&controller&&mapping>0&&
                recorded==frames&&observation==6&&platformOk&&cooperation&&videoOk&&extensionCards==3&&shareOk;
            const QJsonObject result{{"status",state},{"bytes",bytes},{"clips",clips},{"frames",frames},{"savedPoint",state=="ready"},
                {"inputCsv",input},{"controllerCsv",controller},{"mappingBytes",mapping},{"recordingFrames",recorded},
                {"observationPoints",observation},{"cooperation",joint},{"videoPreview",video},{"extensionCards",extensionCards},{"sharedProjectFrames",sharedFrames},
                {"platformChecked",platformOk},{"platformInfo",platformOk?expected:QJsonObject{}},{"ok",ok}};
            const auto report=QJsonDocument(result).toJson();
            QFile dump(QStringLiteral("project-qa.json"));
            const bool written=dump.open(QIODevice::WriteOnly)&&dump.write(report)==report.size();
            if(ok&&written)QCoreApplication::exit(0);
            else verifyFailure(10,!written?"project-report":!platformOk&&state=="ready"?"versions-platform-mismatch":
                !cooperation&&state=="ready"?"cooperation-export-mismatch":!videoOk&&state=="ready"?"video-preview-mismatch":
                extensionCards!=3&&state=="ready"?"extension-export-mismatch":
                !shareOk&&state=="ready"?"shared-project-mismatch":state);
        });
}
static void checkProject(Workbench &window){
    verifyStage("project");
    qApp->setProperty("extensionCards",QVariant{});
    qApp->setProperty("sharedProjectBytes",QVariant{});
    qApp->setProperty("sharedProjectFrames",QVariant{});
    window.view->page()->runJavaScript(QStringLiteral(R"JS(
        (() => {
          const pause=()=>new Promise(resolve=>setTimeout(resolve,60))
          const waitFor=async (find,reason,attempts=20)=>{
            for(let i=0;i<attempts;i++){
              const result=find()
              if(result)return result
              await pause()
            }
            throw Error(reason)
          }
          const key=(key,code,combo=false)=>(document.activeElement||document.body).dispatchEvent(
            new KeyboardEvent('keydown',{key,code,ctrlKey:combo,shiftKey:combo,bubbles:true,cancelable:true}))
          const closed=()=>!document.querySelector('dialog[open]')
          const checkVersions=async()=>{
            // 页面不得为显示构建信息请求外设。仅在验证窗口短暂遮蔽浏览器接口。
            let requested=false
            const deny=()=>{requested=true;return []}
            Object.defineProperty(navigator,'getGamepads',{configurable:true,value:deny})
            Object.defineProperty(navigator,'serial',{configurable:true,value:{
              getPorts:async()=>deny(),requestPort:async()=>{deny();throw Error('unexpected-port-request')}
            }})
            try{
              const launch=await waitFor(()=>document.querySelector('button[data-cmd="versions"]:enabled'),'versions-button')
              launch.click()
              const panel=await waitFor(()=>document.querySelector('dialog[data-panel="versions"][open]'),'versions-dialog',75)
              const details=await waitFor(()=>panel.querySelector('[data-platform][data-architecture][data-serial-port]'),'versions-platform',75)
              const read=selector=>panel.querySelector(selector)?.textContent.trim()
              const appVersion=read('[data-app-version]'),qtVersion=read('[data-qt-version]')
              const {platform,architecture,serialPort}=details.dataset
              if(!appVersion||!qtVersion||read('[data-current-version]')!==appVersion)
                throw Error('versions-build-mismatch')
              if(!details.textContent.trim()||!['true','false'].includes(serialPort))
                throw Error('versions-platform-blank')
              const close=await waitFor(()=>panel.querySelector('[data-cmd="close-versions"]:enabled'),'versions-close')
              close.click()
              await waitFor(closed,'versions-open')
              if(requested)throw Error('versions-device-query')
              document.body.dataset.checkedPlatform=JSON.stringify({
                appVersion,qtVersion,architecture,platform,serialPort:serialPort==='true'
              })
            }finally{
              delete navigator.serial
              delete navigator.getGamepads
            }
          }
          const checkVideo=async()=>{
            // 仅验证 Qt 合成预览。拦截权限、选文件和编码入口，保留真实的格式能力探测。
            let requested=false
            const deny=()=>{requested=true;throw Error('video-unexpected-access')}
            const restore=[]
            const guard=(object,name,value)=>{
              const original=Object.getOwnPropertyDescriptor(object,name)
              Object.defineProperty(object,name,{configurable:true,value})
              restore.push(()=>original?Object.defineProperty(object,name,original):delete object[name])
            }
            try{
              guard(navigator,'mediaDevices',{getUserMedia:deny,getDisplayMedia:deny,enumerateDevices:deny})
              guard(navigator,'permissions',{query:deny})
              if(window.MediaRecorder)guard(MediaRecorder.prototype,'start',deny)
              guard(HTMLInputElement.prototype,'click',deny)
              if(HTMLInputElement.prototype.showPicker)guard(HTMLInputElement.prototype,'showPicker',deny)
              const launch=await waitFor(()=>document.querySelector('.device-page button[data-cmd="video"]:enabled'),'video-button')
              launch.click()
              const pattern=await waitFor(()=>document.querySelector(
                'dialog[data-panel="video"][open] [data-video-state="idle"] button[data-cmd="video-pattern"]:enabled'),'video-dialog',60)
              const panel=pattern.closest('dialog')
              const cameraHidden=!panel.querySelector('[data-cmd="video-camera"]')
              if(!cameraHidden)throw Error('video-camera-visible')
              if(document.hidden)throw Error('video-page-hidden')
              pattern.click()
              const canvas=await waitFor(()=>panel.querySelector(
                '[data-video-state="preview"][data-video-kind="pattern"] canvas[data-video-pattern]:not([hidden])'),'video-preview')
              const recordDisabled=panel.querySelector('button[data-cmd="video-record"]')?.disabled===true
              if(!recordDisabled)throw Error('video-record-not-disabled')
              const {width,height}=canvas
              if(width!==960||height!==540||!canvas.clientWidth||!canvas.clientHeight)throw Error('video-size')
              // 第 320 行始终穿过六根色柱的实心区域，不依赖动画帧数或屏幕缩放。
              const row=canvas.getContext('2d').getImageData(0,320,width,1).data
              const colors=[[127,165,190],[130,189,198],[145,206,189],[201,217,188],[238,209,160],[229,168,141]]
              const bars=colors.filter((color,i)=>{
                const offset=4*(125+142*i)
                return row[offset+3]===255&&color.every((v,c)=>Math.abs(row[offset+c]-v)<=2)
              }).length
              if(bars!==6)throw Error('video-colors')
              const close=await waitFor(()=>panel.querySelector('[data-cmd="video-close"]:enabled'),'video-close')
              close.click()
              await waitFor(()=>closed()&&!panel.isConnected,'video-open')
              if(requested)throw Error('video-unexpected-access')
              document.body.dataset.checkedVideo=JSON.stringify({width,height,bars,cameraHidden,recordDisabled})
            }finally{for(const reset of restore.reverse())reset()}
          }
          const checkExtensions=async()=>{
            const launch=await waitFor(()=>document.querySelector('.device-page button[data-cmd="extensions"]:enabled'),'extension-button')
            launch.click()
            const board=await waitFor(()=>document.querySelector(
              'dialog[data-panel="extensions"][open] [data-extension-view="view"] [data-ex-source="demo"]'),'extension-board',60)
            const panel=board.closest('dialog'),cards=board.querySelectorAll('[data-ex-card]')
            if(!panel.querySelector('[data-ex-preset="0"][aria-pressed="true"]')||cards.length!==3)
              throw Error('extension-preset')
            const expected=[['temperature','24.75'],['humidity','58.8'],['illuminance','400']]
            cards.forEach((card,i)=>{
              const value=card.querySelector('[data-ex-value="'+i+'"]')?.textContent.trim()
              if(card.dataset.quantity!==expected[i][0]||card.dataset.stat!=='last'||value!==expected[i][1]||
                !/(?:^|\D)195\s*条/.test(card.querySelector('.ex-foot')?.textContent||''))
                throw Error('extension-reading-'+i)
            })
            const save=await waitFor(()=>panel.querySelector('[data-cmd="extension-export"]:enabled'),'extension-export')
            save.click()
            await pause()
            if(panel.querySelector('.ex-footer [role="alert"]'))throw Error('extension-export-failed')
            const close=await waitFor(()=>panel.querySelector('[data-cmd="extension-close"]:enabled'),'extension-close')
            close.click()
            await waitFor(()=>closed()&&!panel.isConnected,'extension-open')
          }
          const verify=async()=>{
            document.querySelector('dialog.load-dialog [aria-label="关闭负载分析"]')?.click()
            await waitFor(closed,'loads-open')
            await checkVersions()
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
            // 仅在 --verify 的合成工作区中检查取消、另存、返回。回调和 C++ 解析的帧数须同时通过。
            const shareButton=cmd=>dialog.querySelector('[data-cmd="share-'+cmd+'"]:enabled')
            const review=async()=>{
              const enter=await waitFor(()=>shareButton('check'),'share-check')
              enter.click()
              await waitFor(()=>dialog.querySelector('[data-share-review][data-origin="current"]'),'share-current')
            }
            await review()
            shareButton('cancel').click()
            await review()
            shareButton('export').click()
            await waitFor(()=>dialog.querySelector('[data-share-result="saved"]'),'share-save',75)
            shareButton('cancel').click()
            await waitFor(()=>shareButton('check'),'share-return')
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
            // 只读合成环境记录。由真实页面生成交接包并交给 Qt 校验，内存模式不写入用户目录。
            const sync=async (selector,name)=>(await waitFor(
              ()=>document.querySelector('.coop-sheet '+selector),'cooperation-'+name,60))
            await click('.replay','联合回放')
            const viewer=await sync('[data-coop-viewer]','sample')
            if(viewer.dataset.line!=='8'||viewer.dataset.marks!=='25'||viewer.querySelectorAll('.co-lane').length!==4)
              throw Error('cooperation-view')
            ;(await sync('[data-cmd="coop-next"]','next')).click()
            await sync('[data-coop-viewer][data-line="9"] .co-lane[data-source="D"][data-row="39"]','align')
            ;(await sync('[data-cmd="coop-export"]:enabled','export')).click()
            ;(await sync('[data-cmd="coop-confirm"]:enabled','confirmation')).click()
            await sync('.co-result','export-result')
            ;(await sync('[data-cmd="coop-close"]','close')).click()
            await waitFor(closed,'cooperation-open')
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
              await checkVideo()
              await checkExtensions()
            }finally{delete navigator.getGamepads}
          }
          verify().then(()=>document.body.dataset.projectCheck='ready')
                  .catch(error=>document.body.dataset.projectCheck=error.message)
        })()
    )JS"));
    projectResult(&window,175);
}

// 在已有 --verify 的独立临时配置内，通过真实页面触发回放、负载估算和两个导出入口。
static void checkLoads(Workbench &window) {
    verifyStage("loads");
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
    pollPage(&window,QStringLiteral(R"JS(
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
        )JS"),QDeadlineTimer(8500,Qt::PreciseTimer),[&window](QJsonObject result,bool expired){
            const auto torque=result.value("nm").toArray();
            result["csv"]=qApp->property("loadCsvChecked").toBool();
            result["profile"]=qApp->property("loadProfileChecked").toBool();
            const bool ok=torque.size()==6&&qAbs(torque.at(1).toDouble()+9.568794807)<1e-6&&
                result.value("columns").toInt()==6&&result.value("cells").toInt()==6&&
                result.value("mode").toString()=="1"&&result.value("status").toString()=="ready"&&
                result.value("csv").toBool()&&result.value("profile").toBool();
            if(!ok&&!expired&&result.value("status").toString()!="error")return false;
            result["ok"]=ok;
            qApp->setProperty("verifyLast",result);
            QFile dump(QStringLiteral("loads-qa.json"));
            if(dump.open(QIODevice::WriteOnly))dump.write(QJsonDocument(result).toJson());
            window.view->grab().save(QStringLiteral("loads-qa.png"));
            if(!ok)verifyFailure(9,result.value("error").toString(QStringLiteral("loads-not-ready")));
            else checkProject(window);
            return true;
    });
}

static void checkCad(Workbench &window){
    verifyStage("cad");
    QFile example(QStringLiteral(":/samples/bracket.step"));
    if(!example.open(QIODevice::ReadOnly)){verifyFailure(7,"cad-fixture");return;}
    const auto payload=QString::fromLatin1(example.readAll().toBase64());
    // 样本只注入一次。导航提交、导入输入框和 STEP 解析分别等待实际结果。
    window.view->page()->runJavaScript(QStringLiteral(R"JS(
      (() => {
        document.querySelectorAll('nav button')[4].click()
        document.body.dataset.fixture='waiting'
        const load=()=>{
          const input=document.querySelector('.lib-layout input[type=file]')
          if(!input){setTimeout(load,100);return}
          const data=new DataTransfer()
          data.items.add(new File([atob('%1')],'bracket.step'))
          input.files=data.files
          if(input.files.length!==1){document.body.dataset.fixture='missing';return}
          input.dispatchEvent(new Event('change',{bubbles:true}))
          document.body.dataset.fixture='submitted'
        }
        load()
      })()
    )JS").arg(payload));
    pollPage(&window,QStringLiteral(R"JS(
      JSON.stringify({
        model:document.querySelector('.lib-name')?.innerText,
        size:document.querySelector('.lib-size')?.innerText,
        triangles:document.querySelector('.lib-triangles')?.innerText,
        status:document.querySelector('.lib-list')?.innerText,
        busy:document.querySelector('.lib-busy')?.innerText||'',
        alert:document.querySelector('.lib-alert')?.innerText||'',
        fixture:document.body.dataset.fixture||'not-started',
        wasm:typeof WebAssembly==='object',
        visible:document.visibilityState,
        dpr:devicePixelRatio
      })
    )JS"),QDeadlineTimer(50000,Qt::PreciseTimer),[&window](const QJsonObject &result,bool expired){
        // STEP 解析器的上限是 45 秒。覆盖冷启动时间，并保留模型、尺寸和面数三项断言。
        const bool ok=result.value("model").toString()=="bracket.step" &&
            result.value("triangles").toString()=="264" && result.value("size").toString().contains("80");
        const bool failed=!result.value("alert").toString().isEmpty()&&result.value("busy").toString().isEmpty()
            &&result.value("fixture").toString()=="submitted"&&result.value("model").toString()!="bracket.step";
        if(!ok&&!expired&&!failed)return false;
        QFile dump(QStringLiteral("cad-qa.json"));
        if(dump.open(QIODevice::WriteOnly))dump.write(QJsonDocument(result).toJson());
        window.view->grab().save(QStringLiteral("cad-qa.png"));
        if(!ok)verifyFailure(8,failed?"cad-import-error":"cad-not-ready");
        else checkLoads(window);
        return true;
    });
}

static void checkReplay(Workbench &window){
    verifyStage("replay");
    pollPage(&window,QStringLiteral(R"JS(
      (() => {
        const clips=document.querySelectorAll('.clip').length
        const recorded=!!document.querySelector('.replay .clip.chosen:not([data-clip="0"])')
        const duration=Number(document.querySelector('.transport input')?.max)
        const joint=document.querySelectorAll('.joint output')[2]?.innerText||''
        const reason=clips!==2?'clip-count':!recorded?'recorded-clip-not-selected':
          !(duration>.1)?'clip-duration':!joint.includes('37.5')?'replay-j2':'ready'
        return JSON.stringify({reason,clips,recorded,duration,joint,dpr:devicePixelRatio})
      })()
    )JS"),QDeadlineTimer(6500,Qt::PreciseTimer),[&window](const QJsonObject &data,bool expired){
        const auto reason=data.value("reason").toString(QStringLiteral("replay-no-response"));
        if(reason=="ready")checkCad(window);
        else if(expired)verifyFailure(6,reason);
        else return false;
        return true;
    });
}

static void checkCapture(Workbench &window){
    verifyStage("capture");
    pollPage(&window,QStringLiteral(R"JS(
      (() => {
        const flow=document.body.dataset
        const phase=flow.capturePhase||'manual'
        const input=document.querySelectorAll('.rail input')[2]
        const output=document.querySelectorAll('.joint output')[2]
        const joint=output?.innerText||''
        const manual=!!output?.closest('.joint')?.querySelector('.return-one')
        const start=document.querySelector('.top-actions .primary:not(.recording)')
        const stop=document.querySelector('.top-actions .recording')
        const follow=document.querySelector('.follow')
        const timer=stop?.querySelector('span')?.textContent.trim()||''
        const match=/^(\d+):(\d\d)\.(\d)$/.exec(timer)
        const tenths=match?Number(match[1])*600+Number(match[2])*10+Number(match[3]):-1
        const snapshot={phase,joint,manual,timer,tenths,recording:!!stop,follow:!!follow,
          start:start?(start.disabled?'disabled':'enabled'):'absent',
          input:input?.value,hidden:document.hidden,dpr:devicePixelRatio}
        const wait=reason=>JSON.stringify({...snapshot,reason})
        const advance=next=>{flow.capturePhase=next;return JSON.stringify({...snapshot,next})}
        if(phase==='manual'){
          if(!input||input.disabled)return wait('manual-input')
          const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
          set.call(input,'37.5')
          input.dispatchEvent(new Event('input',{bubbles:true}))
          return advance('start')
        }
        if(phase==='start'){
          if(!manual)return wait('manual-override')
          if(!joint.includes('37.5'))return wait('manual-j2')
          if(!start||start.disabled)return wait('record-button')
          start.click()
          return advance('recording')
        }
        if(phase==='recording'){
          if(!stop)return wait('record-not-started')
          if(!manual||!joint.includes('37.5'))return wait('record-j2')
          // 计时来自最后一帧的样本时间，显示精度为 0.1 秒。确保已经超过回放门槛。
          if(tenths<2)return wait('record-frames')
          stop.click()
          return advance('stopped')
        }
        if(phase==='stopped'){
          if(stop||!start)return wait('record-not-stopped')
          if(!follow)return wait('follow-control')
          follow.click()
          return advance('navigate')
        }
        if(manual||follow)return wait('follow-not-restored')
        const replay=document.querySelectorAll('nav button')[3]
        if(!replay||replay.disabled)return wait('replay-button')
        replay.click()
        return advance('replay')
      })()
    )JS"),QDeadlineTimer(8500,Qt::PreciseTimer),[&window](const QJsonObject &data,bool expired){
        if(data.value("next").toString()=="replay")checkReplay(window);
        else if(expired)verifyFailure(5,data.value("reason").toString(QStringLiteral("capture-timeout")));
        else return false;
        return true;
    });
}

static void checkStartup(Workbench &window){
    verifyStage("startup");
    pollPage(&window,QStringLiteral(R"JS(
      JSON.stringify({
        backend:[...document.querySelectorAll('.status-right > *')].map(x=>x.textContent.trim()).filter(Boolean).join('\n'),
        status:[...document.querySelectorAll('.status-left > *')].map(x=>x.textContent.trim()).filter(Boolean).join('\n'),
        renderer:document.querySelector('.viewport')?.dataset.mode,
        joints:[...document.querySelectorAll('.joint output')].map(x=>x.innerText),
        cards:document.querySelectorAll('.device-row').length,
        driveInfo:!!document.querySelector('.drive-button'),
        inner:[innerWidth,innerHeight],dpr:devicePixelRatio,fonts:document.fonts.status,
        issue:[...document.querySelectorAll('.device-list,.event-list,.workspace,.topbar,.event span')]
          .filter(x=>x.scrollWidth>x.clientWidth+1||x.scrollHeight>x.clientHeight+2).map(x=>x.className)
      })
    )JS"),QDeadlineTimer(8000,Qt::PreciseTimer),[&window](QJsonObject obj,bool expired){
        const bool fontsReady=obj.take("fonts").toString()=="loaded";
        const bool ready=obj.value("backend").toString().contains("C++")&&obj.value("status").toString().contains("Hz")
            &&obj.value("cards").toInt()==5&&!obj.value("renderer").toString().isEmpty()&&obj.value("driveInfo").toBool();
        if(!expired&&(!ready||!fontsReady||!obj.value("issue").toArray().isEmpty()))return false;
        const auto json=QJsonDocument(obj).toJson(QJsonDocument::Compact);
        QFile state(QStringLiteral("relay-qa.json"));
        const bool saved=state.open(QIODevice::WriteOnly)&&state.write(json)==json.size();
        state.close();
        const bool screenshot=window.view->grab().save(QStringLiteral("relay-qa.png"));
        if(!ready||!saved||!screenshot)verifyFailure(3,!ready?"startup-not-ready":!saved?"startup-report":"startup-image");
        else checkCapture(window);
        return true;
    });
}

int main(int argc,char **argv){
    QApplication::setAttribute(Qt::AA_ShareOpenGLContexts);
    QApplication app(argc,argv);
    app.setApplicationName(QStringLiteral("Relay"));
#if defined(Q_OS_LINUX) && !defined(Q_OS_ANDROID)
    app.setDesktopFileName(QStringLiteral("relay-workbench"));
#endif
    app.setApplicationVersion(QStringLiteral(RELAY_VERSION));
    app.setWindowIcon(QIcon(QStringLiteral(":/brand/relay.png")));
    LocalResources resources;
    const bool verifying=app.arguments().contains("--verify");
#if defined(Q_OS_LINUX) && !defined(Q_OS_ANDROID)
    // --verify 沿用原先的独立配置，不查询或创建本机存档目录。
    std::optional<relay::linux_storage::Paths> storage;
    if(!verifying)
        storage=relay::linux_storage::prepare(QStandardPaths::writableLocation(QStandardPaths::AppLocalDataLocation));
    const bool temporary=!verifying&&!storage;
    auto profileOwner=temporary?std::make_unique<QWebEngineProfile>():
        std::make_unique<QWebEngineProfile>(verifying?QString():QStringLiteral("RelayLocal"));
    auto &profile=*profileOwner;
    if(storage){
        profile.setPersistentStoragePath(storage->library);
        profile.setCachePath(storage->cache);
    }
#else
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
#endif
    profile.setUrlRequestInterceptor(&resources);
    profile.setHttpCacheType(QWebEngineProfile::MemoryHttpCache);
    profile.setPersistentCookiesPolicy(QWebEngineProfile::NoPersistentCookies);
    Workbench window(&profile);
#if defined(Q_OS_LINUX) && !defined(Q_OS_ANDROID)
    if(temporary){
        auto *notice=new QLabel(QStringLiteral("临时会话 · 本机存档目录不可用，关闭后不会保留本次存档。请在关闭前从「项目与存档」导出 .relay 文件。"),&window);
        notice->setTextFormat(Qt::PlainText);
        notice->setAlignment(Qt::AlignCenter);
        notice->setWordWrap(true);
        notice->setMargin(8);
        notice->setBackgroundRole(QPalette::Highlight);
        notice->setForegroundRole(QPalette::HighlightedText);
        notice->setAutoFillBackground(true);
        window.setMenuWidget(notice);
    }
#endif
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
        verifyStage("page-load");
        QObject::connect(page,&QWebEnginePage::loadFinished,&window,[&window](bool ok){
            if(!ok){verifyFailure(2,"load-failed");return;}
            checkStartup(window);
        });
        QTimer::singleShot(82000,Qt::PreciseTimer,&window,[]{verifyFailure(4,"overall-timeout");});
    }

    if(window.test){
        // 隐藏自测统一采用逻辑像素，避免屏幕缩放或菜单栏高度改变布局断点。
        window.resize(1440,900);
        window.setAttribute(Qt::WA_ShowWithoutActivating);
        window.setAttribute(Qt::WA_DontShowOnScreen);
        window.setWindowFlag(Qt::WindowDoesNotAcceptFocus,true);
        window.show();
    }else{
        const auto screen=QGuiApplication::primaryScreen();
        const auto size=screen?screen->availableGeometry().size():QSize{};
        if(size.isValid()&&(size.width()<1530||size.height()<980))window.showMaximized();
        else window.show();
    }
    page->load(QUrl(QStringLiteral("qrc:/ui/index.html")));
    const int result=app.exec();
    worker.quit();
    worker.wait();
    return result;
}
