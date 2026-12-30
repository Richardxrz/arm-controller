#pragma once
#include "signal.hpp"
#include "rig.hpp"
#include <QElapsedTimer>
#include <QDateTime>
#include <QTimer>
#include <QVariantList>
#include <QSaveFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QFileDialog>
#include <QApplication>
#include <QPointer>
#include <QRegularExpression>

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
private:
    void writeFile(const QString &csv,bool loads,bool profile=false){
        // QA exercises the entire bridge validation without displaying a file dialog.
        if(qApp->arguments().contains("--verify")){
            if(loads)qApp->setProperty("loadCsvChecked",csv.size()>100000);
            if(profile)qApp->setProperty("loadProfileChecked",csv.contains("relay-arm2-load-v2") && csv.contains(relay::load::stepSignature));
            return;
        }
        saving_=true;
        QFileDialog dialog(QApplication::activeWindow(),profile?tr("导出负载参数"):loads?tr("导出电机负载"):tr("导出关节角度"));
        dialog.setAcceptMode(QFileDialog::AcceptSave);
        dialog.setDefaultSuffix(profile?QStringLiteral("json"):QStringLiteral("csv"));
        dialog.setNameFilter(profile?QStringLiteral("JSON (*.json)"):QStringLiteral("CSV (*.csv)"));
        dialog.selectFile((profile?QStringLiteral("Relay-Load-Settings-%1.json"):loads?QStringLiteral("Relay-Loads-%1.csv"):QStringLiteral("Relay-%1.csv")).arg(QDateTime::currentDateTime().toString(QStringLiteral("yyyyMMdd-HHmmss"))));
        const auto accepted=dialog.exec()==QDialog::Accepted;
        saving_=false;
        if(!accepted || dialog.selectedFiles().isEmpty())return;
        const QString file=dialog.selectedFiles().constFirst();
        if(!file.endsWith(profile?".json":".csv",Qt::CaseInsensitive)){emit saved(tr("文件扩展名有误"));return;}
        QSaveFile output(file);
        const auto data=csv.toUtf8();
        const bool ok=output.open(QIODevice::WriteOnly)&&output.write(data)==data.size()&&output.commit();
        emit saved(ok?(profile?tr("负载参数已导出"):tr("CSV 已导出")):tr("无法保存文件"));
    }
signals:
    void ready();
    void stream(const QVariantList &frames);
    void saved(const QString &message);
};
