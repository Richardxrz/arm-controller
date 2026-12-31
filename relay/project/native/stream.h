#pragma once
#include "signal.hpp"
#include "input_csv.hpp"
#include "controller_csv.hpp"
#include "rig.hpp"
#include <QElapsedTimer>
#include <QDateTime>
#include <QTimer>
#include <QVariantList>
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

namespace relay::project {
inline constexpr qsizetype maxBytes=32*1024*1024;
struct Summary {int clips;int frames;};

// 原生边界只验证项目结构和数量上限。数值范围、字段关联由项目编辑器负责。
inline std::optional<Summary> inspect(const QByteArray &data){
    if(data.size()>maxBytes)return {};
    const auto root=QJsonDocument::fromJson(data).object();
    const auto created=root.value("created").toString();
    if(root.size()!=8||root.value("format").toString()!="relay-project"||root.value("version").toInt()!=1||
       !created.contains('T')||!QDateTime::fromString(created,Qt::ISODateWithMs).isValid()||
       !root.value("look").isObject()||!root.value("profile").isObject()||!root.value("clips").isArray())return {};
    const auto devices=root.value("devices").toArray(),routes=root.value("routes").toArray(),clips=root.value("clips").toArray();
    if(devices.size()<5||devices.size()>17||routes.size()!=6||clips.size()>12)return {};
    for(const auto item:devices){
        const auto device=item.toObject();
        if(!device.value("id").isString()||!device.value("active").isBool()||
           (device.contains("name")&&!device.value("name").isString()))return {};
    }
    for(const auto item:routes){
        const auto route=item.toObject();
        if(!route.value("source").isString()||!route.value("gain").isDouble()||!route.value("flip").isBool()||
           (route.contains("rate")&&!route.value("rate").isBool()))return {};
        if(route.contains("pair")){
            const auto pair=route.value("pair").toArray();
            if(pair.size()!=2||!pair.at(0).isString()||!pair.at(1).isString())return {};
        }
    }
    Summary summary{int(clips.size()),0};
    for(const auto item:clips){
        const auto clip=item.toObject();
        const auto frames=clip.value("frames").toArray();
        if(clip.size()!=3||!clip.value("name").isString()||!clip.value("date").isString()||
           frames.size()<2||frames.size()>12001)return {};
        for(const auto row:frames){
            const auto values=row.toArray();
            if(values.size()!=8)return {};
            for(int i=0;i<7;i++)if(!values.at(i).isDouble())return {};
            const auto cut=values.at(7).toInt(-1);
            if(cut!=0&&cut!=1)return {};
        }
        summary.frames+=int(frames.size());
    }
    return summary;
}
}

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
    bool saving_=false;
public:
    explicit Bridge(QObject* parent=nullptr):QObject(parent){}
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
    void saveProject(const QString &text){
        if(saving_)return;
        if(text.size()>relay::project::maxBytes){emit saved(tr("项目文件超过 32 MiB"));return;}
        // 不重新序列化 JSON，保留前端写出的数值精度和原始 UTF-8 字节。
        const auto data=text.toUtf8();
        if(data.size()>relay::project::maxBytes){emit saved(tr("项目文件超过 32 MiB"));return;}
        const auto summary=relay::project::inspect(data);
        if(!summary||!text.isValidUtf16()){emit saved(tr("项目格式有误，未导出"));return;}
        if(qApp->arguments().contains("--verify")){
            qApp->setProperty("projectBytes",int(data.size()));
            qApp->setProperty("projectClips",summary->clips);
            qApp->setProperty("projectFrames",summary->frames);
            emit saved(tr("项目已导出"));
            return;
        }
        saveAs(data,tr("导出项目文件"),QStringLiteral("relay"),QStringLiteral("Relay-Project-"),tr("项目已导出"));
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
        QFileDialog dialog(QApplication::activeWindow(),title);
        dialog.setAcceptMode(QFileDialog::AcceptSave);
        dialog.setDefaultSuffix(suffix);
        dialog.setNameFilter(QStringLiteral("%1 (*.%2)").arg(suffix.toUpper(),suffix));
        const auto extension=QLatin1Char('.')+suffix;
        dialog.selectFile(prefix+QDateTime::currentDateTime().toString(QStringLiteral("yyyyMMdd-HHmmss"))+extension);
        if(dialog.exec()!=QDialog::Accepted||dialog.selectedFiles().isEmpty())return;
        const auto file=dialog.selectedFiles().constFirst();
        if(!file.endsWith(extension,Qt::CaseInsensitive)){emit saved(tr("文件扩展名有误"));return;}
        QSaveFile output(file);
        const bool ok=output.open(QIODevice::WriteOnly)&&output.write(data)==data.size()&&output.commit();
        emit saved(ok?done:tr("无法保存文件"));
    }
signals:
    void ready();
    void stream(const QVariantList &frames);
    void saved(const QString &message);
};
