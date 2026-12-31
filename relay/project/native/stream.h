#pragma once
#include "signal.hpp"
#include "input_csv.hpp"
#include "controller_csv.hpp"
#include "rig.hpp"
#include <QElapsedTimer>
#include <QDateTime>
#include <QTimer>
#include <QVariantList>
#include <QVariantMap>
#include <QtGlobal>
#include <QSaveFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QJsonArray>
#include <QScopedValueRollback>
#include <optional>
#include <QFileDialog>
#include <QApplication>
#include <QPointer>
#include <QRegularExpression>

#include "exchange.hpp"
#include "source_file.hpp"
#include "cooperation.hpp"
#include "extension_manifest.hpp"

namespace relay::file_save {
enum class Result { Saved, Cancelled, Size, Invalid, Suffix, Write };

// 生产对话框自行选择父窗口。离线单测可代入只返回合成路径的选择器。
class Dialog final : public QFileDialog {
public:
    explicit Dialog(const QString &title):QFileDialog(QApplication::activeWindow(),title){}
};

template<class Picker=Dialog>
Result write(const QByteArray &data,const QString &title,const QString &suffix,const QString &prefix){
    Picker dialog(title);
    dialog.setAcceptMode(QFileDialog::AcceptSave);
    dialog.setDefaultSuffix(suffix);
    dialog.setNameFilter(QStringLiteral("%1 (*.%2)").arg(suffix.toUpper(),suffix));
    const auto extension=QLatin1Char('.')+suffix;
    dialog.selectFile(prefix+QDateTime::currentDateTime().toString(QStringLiteral("yyyyMMdd-HHmmss"))+extension);
    if(dialog.exec()!=QDialog::Accepted)return Result::Cancelled;
    const auto files=dialog.selectedFiles();
    if(files.isEmpty())return Result::Cancelled;
    const auto &file=files.constFirst();
    if(!file.endsWith(extension,Qt::CaseInsensitive))return Result::Suffix;
    QSaveFile output(file);
    const bool ok=output.open(QIODevice::WriteOnly)&&output.write(data)==data.size()&&output.commit();
    return ok?Result::Saved:Result::Write;
}

template<class Picker=Dialog>
Result project(const QString &text,bool shared,const QString &title){
    auto *app=QCoreApplication::instance();
    const bool verify=QCoreApplication::arguments().contains("--verify");
    if(verify&&shared){
        app->setProperty("sharedProjectBytes",0);
        app->setProperty("sharedProjectFrames",0);
    }
    if(text.size()>relay::project::maxBytes)return Result::Size;
    if(!text.isValidUtf16())return Result::Invalid;
    // 两种导出使用相同的校验，均保留前端写出的数值精度和原始 UTF-8 字节。
    const auto data=text.toUtf8();
    if(data.size()>relay::project::maxBytes)return Result::Size;
    const auto summary=relay::project::inspect(data);
    if(!summary)return Result::Invalid;
    if(verify){
        if(shared){
            app->setProperty("sharedProjectBytes",int(data.size()));
            app->setProperty("sharedProjectFrames",summary->frames);
        }else{
            app->setProperty("projectBytes",int(data.size()));
            app->setProperty("projectClips",summary->clips);
            app->setProperty("projectFrames",summary->frames);
        }
        return Result::Saved;
    }
    const auto prefix=shared?QStringLiteral("Relay-Share-"):QStringLiteral("Relay-Project-");
    return write<Picker>(data,title,QStringLiteral("relay"),prefix);
}

template<class Picker=Dialog>
QVariantMap share(bool &saving,const QString &text,const QString &title){
    const auto error=[](const QString &code)->QVariantMap{
        return {{"status",QStringLiteral("error")},{"code",code}};
    };
    if(saving)return error(QStringLiteral("busy"));
    const QScopedValueRollback<bool> busy(saving,true);
    switch(project<Picker>(text,true,title)){
    case Result::Saved:return {{"status",QStringLiteral("saved")}};
    case Result::Cancelled:return {{"status",QStringLiteral("cancelled")}};
    case Result::Size:return error(QStringLiteral("size"));
    case Result::Invalid:return error(QStringLiteral("invalid"));
    case Result::Suffix:return error(QStringLiteral("suffix"));
    case Result::Write:return error(QStringLiteral("write"));
    }
    return error(QStringLiteral("write"));
}
} // namespace relay::file_save

class Source final: public QObject {
    Q_OBJECT
    QElapsedTimer timer_;
    relay::Clock clock_;
    QTimer *pump_ = nullptr;
public slots:
    void start(){
        if(pump_)return;
        pump_=new QTimer(this);
        pump_->setTimerType(Qt::PreciseTimer);
        connect(pump_,&QTimer::timeout,this,[this]{
            QVariantList frames;
            clock_.advance(timer_.elapsed(),[&](double t,const relay::Signal &raw){
                QVariantList row;
                row.reserve(11);row.append(t);
                for(const double x:raw)row.append(x);
                frames.append(QVariant::fromValue(row));
            });
            if(!frames.empty())emit batch(frames);
        });
        timer_.start();pump_->start(relay::batchPeriodMs);
    }
signals:
    void batch(const QVariantList &frames);
};

class Bridge final: public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantMap platformInfo READ platformInfo CONSTANT)
    bool saving_=false;
public:
    explicit Bridge(QObject* parent=nullptr):QObject(parent){}
    // 仅标识当前运行的程序及其编译功能。通用 macOS 包按所运行的架构切片报告。
    // 不查询物理 CPU、系统版本或端口列表，不打开任何设备。
    QVariantMap platformInfo() const {
#if defined(Q_OS_WIN)
        const auto platform=QStringLiteral("windows");
#elif defined(Q_OS_MACOS)
        const auto platform=QStringLiteral("macos");
#elif defined(Q_OS_LINUX) && !defined(Q_OS_ANDROID)
        const auto platform=QStringLiteral("linux");
#else
        const auto platform=QStringLiteral("other");
#endif
#if defined(Q_PROCESSOR_ARM_64)
        const auto architecture=QStringLiteral("arm64");
#elif defined(Q_PROCESSOR_X86_64)
        const auto architecture=QStringLiteral("x86_64");
#elif defined(Q_PROCESSOR_ARM_32)
        const auto architecture=QStringLiteral("arm");
#elif defined(Q_PROCESSOR_X86_32)
        const auto architecture=QStringLiteral("x86");
#else
        const auto architecture=QStringLiteral("other");
#endif
#ifdef RELAY_HAS_SERIALPORT
        constexpr bool serialPort=true;
#else
        constexpr bool serialPort=false;
#endif
        return {{"appVersion",QCoreApplication::applicationVersion()},
                {"qtVersion",QString::fromLatin1(qVersion())},
                {"architecture",architecture},{"platform",platform},{"serialPort",serialPort}};
    }
public slots:
    void begin(){ emit ready(); }
    void saveControllerCsv(const QString &csv){
        if(saving_)return;
        if(csv.size()>qsizetype(relay::controller::maxBytes)){emit saved(tr("控制器日志过大，未导出"));return;}
        const auto data=csv.toUtf8();
        if(!relay::controller::validate(std::string_view(data.constData(),std::size_t(data.size())))){
            emit saved(tr("控制器日志格式有误，未导出"));return;
        }
        if(qApp->arguments().contains("--verify")){
            qApp->setProperty("controllerCsvVerified",data.contains("40.000,controller-port,humidity,46.2,"));
            emit saved(tr("CSV 已导出"));
            return;
        }
        saveAs(data,tr("导出控制器日志"),QStringLiteral("csv"),QStringLiteral("Relay-Controller-"),tr("CSV 已导出"));
    }
    void saveInputCsv(const QString &csv){
        if(saving_)return;
        if(csv.size()>qsizetype(relay::input::maxBytes)){emit saved(tr("观察日志过大，未导出"));return;}
        const auto data=csv.toUtf8();
        if(!relay::input::validate(std::string_view(data.constData(),std::size_t(data.size())))){
            emit saved(tr("观察日志格式有误，未导出"));return;
        }
        if(qApp->arguments().contains("--verify")){
            qApp->setProperty("inputCsvVerified",true);
            emit saved(tr("CSV 已导出"));
            return;
        }
        saveAs(data,tr("导出手柄观察日志"),QStringLiteral("csv"),QStringLiteral("Relay-Input-"),tr("CSV 已导出"));
    }
    void saveCsv(const QString &csv){
        if(saving_)return;
        // No paths come from JavaScript. Accept only the local numeric trace format.
        const auto title=QStringLiteral("time_s,J0_deg,J1_deg,J2_deg,J3_deg,J4_deg,J5_deg\r\n");
        if(csv.size()>2000000||!csv.startsWith(title)){
            emit saved(tr("数据格式有误，未导出"));return;
        }
        const auto body=csv.mid(title.size());
        static const QRegularExpression pattern(QStringLiteral("^[0-9]{1,3}\\.[0-9]{3}(,-?[0-9]{1,2}\\.[0-9]{3}){6}$"));
        auto rows=body.split(QStringLiteral("\r\n"),Qt::SkipEmptyParts);
        if(rows.size()>12001||rows.isEmpty()){emit saved(tr("录制长度异常"));return;}
        for(const auto &row:rows)if(!pattern.match(row).hasMatch()){emit saved(tr("录制格式异常"));return;}
        writeFile(csv,false);
    }
    void saveLoads(const QString &csv){
        if(saving_)return;
        QString title=QStringLiteral("time_s,mode,payload_g,j5_external_ratio,modeled_mass_kg");
        for(int j=0;j<6;j++)
            for(const auto &column:{"deg","rad_s","rad_s2","gravity_Nm","motion_Nm","output_Nm","rated_pct","peak_ref_Nm","peak_pct"})
                title+=QStringLiteral(",J%1_").arg(j)+QLatin1String(column);
        title+=QStringLiteral("\r\n");
        if(csv.size()>16000000||!csv.startsWith(title)||!csv.endsWith(QStringLiteral("\r\n"))){
            emit saved(tr("负载格式有误，未导出"));return;
        }
        // Only numbers and blank unavailable fields. Reject formulas,
        // filenames, or user labels anywhere in this dedicated report.
        const auto lines=QStringView(csv).mid(title.size()).split(QStringLiteral("\r\n"));
        if(lines.size()<2||lines.size()>12002){emit saved(tr("负载帧数异常"));return;}
        for(qsizetype i=0;i<lines.size()-1;i++){
            int fields=1,len=0,digits=0;
            bool dot=false;
            for(const auto c:lines[i]){
                if(c==','){
                    if(len&&!digits){emit saved(tr("负载数值异常"));return;}
                    fields++;len=digits=0;dot=false;
                }else if(c>='0'&&c<='9'){digits++;len++;}
                else if(c=='-'&&len==0)len++;
                else if(c=='.'&&!dot&&digits){dot=true;len++;}
                else {emit saved(tr("负载数值异常"));return;}
                if(len>24||fields>59){emit saved(tr("负载长度异常"));return;}
            }
            if(fields!=59||!digits){emit saved(tr("负载列数异常"));return;}
        }
        writeFile(csv,true);
    }
    void saveLoadProfile(const QString &text){
        if(saving_)return;
        if(text.size()>16000){emit saved(tr("参数文件过大"));return;}
        const auto profile=QJsonDocument::fromJson(text.toUtf8());
        const auto o=profile.object();
        if(o.size()!=3||o.value("model").toString()!="relay-arm2-load-v2"||
           o.value("step").toString()!=QLatin1String(relay::load::stepSignature)||
           !o.value("settings").toObject().value("tool").isObject()){
            emit saved(tr("负载参数格式错误"));return;
        }
        writeFile(QString::fromUtf8(profile.toJson(QJsonDocument::Compact)),false,true);
    }
    void saveObservation(const QString &text){
        if(saving_)return;
        if(text.size()>relay::observation::maxBytes||!text.isValidUtf16()){
            emit saved(tr("诊断快照过大或编码错误"));return;
        }
        const auto bytes=text.toUtf8();
        const auto parsed=relay::observation::inspect(bytes);
        if(!parsed){emit saved(tr("诊断快照格式有误，未导出"));return;}
        if(qApp->arguments().contains("--verify")){
            qApp->setProperty("observationPoints",int(parsed->points));
            emit saved(tr("诊断快照已导出"));return;
        }
        saveAs(bytes,tr("导出诊断快照"),QStringLiteral("relayio"),QStringLiteral("Relay-IO-"),tr("诊断快照已导出"));
    }
    void saveExtension(const QString &text){
        if(saving_)return;
        const bool bad=text.size()>relay::extension::maxBytes||!text.isValidUtf16();
        const auto bytes=bad?QByteArray{}:text.toUtf8();
        const auto count=relay::extension::inspect(bytes);
        const bool verify=QCoreApplication::arguments().contains("--verify");
        if(verify)qApp->setProperty("extensionCards",count.value_or(0));
        if(!count){emit saved(tr("卡片模板格式或编码无效，未导出"));return;}
        if(verify){emit saved(tr("卡片模板已导出"));return;}
        saveAs(bytes,tr("导出卡片模板"),QStringLiteral("relayext"),QStringLiteral("Relay-Cards-"),tr("卡片模板已导出"));
    }
    void saveCooperation(const QString &text){
        if(saving_)return;
        const bool badInput=text.size()>relay::cooperation::maxBytes||!text.isValidUtf16();
        const auto bytes=badInput?QByteArray{}:text.toUtf8();
        const auto parsed=relay::cooperation::inspect(bytes);
        const bool verify=QCoreApplication::arguments().contains("--verify");
        if(verify){
            // 连续验证时，失败必须清除上一次的成功计数。
            auto *app=QCoreApplication::instance();
            app->setProperty("cooperationSources",parsed?parsed->sources:0);
            app->setProperty("cooperationPoints",parsed?parsed->points:0);
            app->setProperty("cooperationMarks",parsed?parsed->marks:0);
        }
        if(badInput||bytes.size()>relay::cooperation::maxBytes){
            emit saved(tr("联合回放过大或编码错误，未导出"));return;
        }
        if(!parsed){emit saved(tr("联合回放的摘要、格式或记录无效，未导出"));return;}
        if(verify){emit saved(tr("联合回放已导出"));return;}
        // 保留已校验的原始 UTF-8 字节和 LF，目标路径仅由本机保存对话框决定。
        saveAs(bytes,tr("导出联合回放"),QStringLiteral("relaycoop"),QStringLiteral("Relay-Cooperation-"),tr("联合回放已导出"));
    }
    void saveMapping(const QString &text){
        if(saving_)return;
        if(text.size()>relay::project::maxMappingBytes||!text.isValidUtf16()){
            emit saved(tr("映射文件过大或编码错误"));return;
        }
        const auto data=text.toUtf8();
        if(!relay::project::mappingValid(data)){emit saved(tr("映射格式有误，未导出"));return;}
        if(qApp->arguments().contains("--verify")){
            qApp->setProperty("mappingBytes",int(data.size()));emit saved(tr("映射已导出"));return;
        }
        saveAs(data,tr("导出映射方案"),QStringLiteral("json"),QStringLiteral("Relay-输入映射-"),tr("映射已导出"));
    }
    void saveRecording(const QString &text){
        if(saving_)return;
        if(text.size()>relay::project::maxClipBytes||!text.isValidUtf16()){
            emit saved(tr("录制文件过大或编码错误"));return;
        }
        const auto data=text.toUtf8();
        const int n=relay::project::recordingSize(data);
        if(!n){emit saved(tr("片段格式有误，未导出"));return;}
        if(qApp->arguments().contains("--verify")){
            qApp->setProperty("recordingFrames",n);emit saved(tr("片段已导出"));return;
        }
        saveAs(data,tr("导出完整片段"),QStringLiteral("relayclip"),QStringLiteral("Relay-Clip-"),tr("片段已导出"));
    }
    void saveProject(const QString &text){
        if(saving_)return;
        const QScopedValueRollback<bool> busy(saving_,true);
        reportSave(relay::file_save::project(text,false,tr("导出项目文件")),tr("项目已导出"));
    }
    QVariantMap saveSharedProject(const QString &text){
        // 结果只经本次调用的 WebChannel 回调返回。取消和错误均不广播，也不透露路径。
        return relay::file_save::share(saving_,text,tr("另存分享副本"));
    }
private:
    void writeFile(const QString &csv,bool loads,bool profile=false){
        // QA exercises the entire bridge validation without displaying a file dialog.
        if(qApp->arguments().contains("--verify")){
            if(loads)qApp->setProperty("loadCsvChecked",csv.size()>100000);
            if(profile)qApp->setProperty("loadProfileChecked",csv.contains("relay-arm2-load-v2") && csv.contains(relay::load::stepSignature));
            return;
        }
        saveAs(csv.toUtf8(),profile?tr("导出负载参数"):loads?tr("导出电机负载"):tr("导出关节角度"),
               profile?QStringLiteral("json"):QStringLiteral("csv"),
               profile?QStringLiteral("Relay-Load-Settings-"):loads?QStringLiteral("Relay-Loads-"):QStringLiteral("Relay-"),
               profile?tr("负载参数已导出"):tr("CSV 已导出"));
    }
    void saveAs(const QByteArray &data,const QString &title,const QString &suffix,const QString &prefix,const QString &done){
        const QScopedValueRollback<bool> busy(saving_,true);
        reportSave(relay::file_save::write(data,title,suffix,prefix),done);
    }
    void reportSave(relay::file_save::Result result,const QString &done){
        using Result=relay::file_save::Result;
        switch(result){
        case Result::Saved:emit saved(done);break;
        case Result::Cancelled:break;
        case Result::Size:emit saved(tr("项目文件超过 32 MiB"));break;
        case Result::Invalid:emit saved(tr("项目格式有误，未导出"));break;
        case Result::Suffix:emit saved(tr("文件扩展名有误"));break;
        case Result::Write:emit saved(tr("无法保存文件"));break;
        }
    }
signals:
    void ready();
    void stream(const QVariantList &frames);
    void saved(const QString &message);
};
