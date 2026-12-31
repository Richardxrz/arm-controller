#pragma once
#include "input_csv.hpp"
#include <array>
#include <string_view>
#include <cstdint>

namespace relay::controller {
using Part=std::string_view;
inline constexpr std::size_t maxBytes=8u*1024*1024;
inline constexpr std::size_t maxFrames=4096;
inline constexpr std::size_t maxColumns=17;
inline bool alphabet(char c){
    return (c>='A'&&c<='Z')||(c>='a'&&c<='z');
}
inline bool digit(char c){return c>='0'&&c<='9';}
inline bool equalFold(Part a,Part b){
    if(a.size()!=b.size())return false;
    const auto lower=[](char c){return c>='A'&&c<='Z'?int(c)+32:int(c);};
    for(std::size_t i=0;i<a.size();++i)if(lower(a[i])!=lower(b[i]))return false;
    return true;
}
inline bool label(Part name,Part unit){
    if(name.empty()||name.size()>24||!alphabet(name.front())||unit.size()>12)return false;
    if(equalFold(name,"time_ms")||equalFold(name,"time_us")||equalFold(name,"time_s"))return false;
    if(equalFold(name,"seq"))return name=="seq"&&unit=="count";
    for(const auto c:name)if(!alphabet(c)&&!digit(c)&&c!='_')return false;
    if(unit.empty()||unit=="%")return true;
    if(!alphabet(unit.front()))return false;
    for(const auto c:unit)if(!alphabet(c)&&!digit(c)&&c!='_'&&c!='/'&&c!='-'&&c!='.')return false;
    return true;
}
// 与前端使用同一十进制语法。只允许一个可选负号，不能混入其他表达式或空白。
inline bool number(Part s){
    if(s.empty()||s.size()>24)return false;
    const auto digits=[&](std::size_t n){
        std::size_t i=0;
        while(i<s.size()&&digit(s[i]))++i;
        if(!i||i>n)return false;
        s.remove_prefix(i);
        return true;
    };
    if(s.starts_with('-'))s.remove_prefix(1);
    if(!digits(12))return false;
    if(s.starts_with('.')){
        s.remove_prefix(1);
        if(!digits(12))return false;
    }
    if(s.starts_with('e')||s.starts_with('E')){
        s.remove_prefix(1);
        if(s.starts_with('+')||s.starts_with('-'))s.remove_prefix(1);
        if(!digits(2))return false;
    }
    return s.empty();
}
inline bool validate(Part csv){
    if(csv.size()>maxBytes||!csv.starts_with(input::title))return false;
    csv.remove_prefix(input::title.size());
    std::array<Part,maxColumns> names{},units{};
    std::size_t frames=0,columns=0,width=0;
    Part source;
    std::uint64_t currentTime=0;
    while(!csv.empty()){
        const auto end=csv.find("\r\n");
        if(end==Part::npos||end>112)return false;
        auto row=csv.substr(0,end);
        csv.remove_prefix(end+2);
        std::array<Part,5> parts;
        for(std::size_t i=0;i<4;++i){
            const auto comma=row.find(',');
            if(comma==Part::npos)return false;
            parts[i]=row.substr(0,comma);
            row.remove_prefix(comma+1);
        }
        parts[4]=row;
        const auto [stamp,origin,name,value,unit]=parts;
        if(origin!="controller-demo"&&origin!="controller-port"&&origin!="controller-text")return false;
        if(source.empty())source=origin;
        if(source!=origin||!label(name,unit))return false;
        std::uint64_t time=0;
        if(!input::decimal(stamp,3,time)||time>9007199254740991ull)return false;
        if(name=="seq"){
            std::uint64_t seq=0;
            if(!input::numeric(value,seq)||seq>4294967295ull)return false;
        }else if(!number(value))return false;
        // 每帧以第一列开始。设备时间允许重复或倒序，不能用时间变化来猜测帧边界。
        if(!frames||name==names[0]){
            if(frames==1)width=columns;
            if(frames>1&&columns!=width)return false;
            if(++frames>maxFrames)return false;
            columns=0;
            currentTime=time;
        }
        if(time!=currentTime||columns>=maxColumns||(columns>0&&name=="seq"))return false;
        if(frames==1){
            if(columns>=16&&names[0]!="seq")return false;
            for(std::size_t i=0;i<columns;i++)if(equalFold(name,names[i]))return false;
            names[columns]=name;units[columns]=unit;
        }else if(columns>=width||names[columns]!=name||units[columns]!=unit)return false;
        ++columns;
    }
    return frames>0&&(frames==1||columns==width)&&(names[0]!="seq"||columns>1);
}
}
