#pragma once
#include <QDateTime>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSet>
#include <optional>
#include <cmath>

namespace relay::project {
inline constexpr qsizetype maxBytes=32*1024*1024;
inline constexpr qsizetype maxClipBytes=5*1024*1024;
inline constexpr qsizetype maxMappingBytes=16*1024;
struct Summary {int clips;int frames;};

// 原生写入边界检查结构、字节、数量、时间与角度。字段间的语义关联仍由项目编辑器校验。
inline bool routesValid(const QJsonArray &routes){
    if(routes.size()!=6)return false;
    for(const auto item:routes){
        const auto r=item.toObject();
        if(!r.value("source").isString()||r.value("source").toString().size()>24||
           !r.value("gain").isDouble()||!r.value("flip").isBool()||
           (r.contains("rate")&&!r.value("rate").isBool()))return false;
        if(r.contains("pair")){
            const auto pair=r.value("pair").toArray();
            if(pair.size()!=2||!pair.at(0).isString()||!pair.at(1).isString())return false;
        }
        if(r.size()!=3+int(r.contains("rate"))+int(r.contains("pair")))return false;
    }
    return true;
}
inline bool setupValid(const QJsonObject &setup){
    const auto devices=setup.value("devices").toArray();
    if(devices.size()<5||devices.size()>17||!setup.value("profile").isObject()||
       !routesValid(setup.value("routes").toArray()))return false;
    for(const auto entry:devices){
        const auto d=entry.toObject();
        if(!d.value("id").isString()||!d.value("active").isBool()||
           (d.contains("name")&&!d.value("name").isString()))return false;
    }
    return true;
}

inline bool mappingValid(const QByteArray &bytes){
    if(bytes.size()>maxMappingBytes)return false;
    const auto v=QJsonDocument::fromJson(bytes).object();
    return v.size()==3&&v.value("format").toString()=="relay.input-mapping"&&
        v.value("version").toInt()==1&&routesValid(v.value("routes").toArray());
}

inline bool traceValid(const QJsonObject &trace,const QJsonArray &samples){
    const int frames=int(samples.size());
    QSet<int> changes,markers;
    const auto list=trace.value("revisions").toArray(), events=trace.value("events").toArray();
    if(list.isEmpty()||list.size()>64||!trace.value("events").isArray()||events.size()>frames||
       trace.value("sampleHz").toInt()!=100||trace.value("sourceStart").toDouble(-1)<0||
       !QDateTime::fromString(trace.value("started").toString(),Qt::ISODateWithMs).isValid())return false;
    if(samples.at(0).toArray().at(7).toInt(-1)!=0)return false;
    int last=-1;
    for(const auto entry:list){
        const auto row=entry.toObject();
        const int at=row.value("frame").toInt(-1);
        if(at<=last||at>=frames||(last==-1&&at!=0)||!setupValid(row)||!row.value("evidence").isObject())return false;
        if(at)changes.insert(at);
        last=at;
    }
    int firstMissing=-1;
    if(!trace.value("incompleteFrom").isNull()){
        firstMissing=trace.value("incompleteFrom").toInt(-1);
        if(firstMissing<=last||firstMissing>=frames)return false;
        changes.insert(firstMissing);
    }
    last=0;
    for(const auto entry:events){
        const auto pair=entry.toArray();
        if(pair.size()!=2)return false;
        const int at=pair.at(0).toInt(-1),reason=pair.at(1).toInt();
        if(at<=last||at>=frames||reason<=0||reason>255)return false;
        if((reason&(1|2|4|16|128))&&samples.at(at).toArray().at(7).toInt(-1)!=1)return false;
        markers.insert(at);
        if((reason&(4|8|32|64))&&(firstMissing<0||at<=firstMissing)&&!changes.remove(at))return false;
        last=at;
    }
    for(int i=1;i<frames;++i)
        if(samples.at(i).toArray().at(7).toInt()==1&&!markers.contains(i))return false;
    return changes.isEmpty();
}

inline int clipSize(const QJsonObject &clip,bool rich){
    const auto frames=clip.value("frames").toArray();
    if(!clip.value("name").isString()||!clip.value("date").isString()||
       frames.size()<2||frames.size()>12001||clip.size()!=3+int(clip.contains("trace")))return 0;
    if(clip.contains("trace")&&(!rich||!traceValid(clip.value("trace").toObject(),frames)))return 0;
    double last=-1;
    for(const auto entry:frames){
        const auto row=entry.toArray();
        if(row.size()!=8)return 0;
        const auto t=row.at(0).toDouble(-1);
        if((last<0?t!=0:t<=last)||t>120.00000001)return 0;
        last=t;
        for(int i=1;i<=6;i++)if(!row.at(i).isDouble()||std::abs(row.at(i).toDouble())>90)return 0;
        const auto cut=row.at(7).toInt(-1);
        if(cut!=0&&cut!=1)return 0;
    }
    return int(frames.size());
}
inline int recordingSize(const QByteArray &data){
    if(data.size()>maxClipBytes)return 0;
    const auto v=QJsonDocument::fromJson(data).object();
    if(v.size()!=3||v.value("format").toString()!="relay-recording"||v.value("version").toInt()!=1)return 0;
    return clipSize(v.value("clip").toObject(),true);
}
inline std::optional<Summary> inspect(const QByteArray &data){
    if(data.size()>maxBytes)return {};
    const auto root=QJsonDocument::fromJson(data).object();
    const auto created=root.value("created").toString();
    const int version=root.value("version").toInt();
    if((version!=1&&version!=2)||root.size()!=7+version||root.value("format").toString()!="relay-project"||
       !created.contains('T')||!QDateTime::fromString(created,Qt::ISODateWithMs).isValid()||
       !root.value("look").isObject()||!root.value("clips").isArray()||!setupValid(root))return {};
    if(version==2){
        const auto w=root.value("workspace").toObject();
        if(w.size()!=3||!w.value("evidence").isObject()||w.value("layout").toObject().value("version").toInt()!=1||
           !(w.value("viewpoint").isObject()||w.value("viewpoint").isNull()))return {};
    }
    const auto clips=root.value("clips").toArray();
    if(clips.size()>12)return {};
    Summary summary{int(clips.size()),0};
    for(const auto entry:clips){
        const int n=clipSize(entry.toObject(),version==2);
        if(!n)return {};
        summary.frames+=n;
    }
    return summary;
}
}
