#pragma once
#include <charconv>
#include <string_view>
#include <cstddef>
#include <cstdint>
#include <system_error>

namespace relay::input {
inline constexpr std::size_t maxBytes = 4u*1024*1024;
inline constexpr std::string_view title = "time_ms,source,channel,value,unit\r\n";

// 仅处理本机观察器输出的受限数值 CSV。外部日志由只读分析页单独解析。
inline bool numeric(std::string_view s, std::uint64_t &value){
    if(s.empty()||s.size()>13||(s.size()>1&&s[0]=='0'))return false;
    const auto res=std::from_chars(s.data(),s.data()+s.size(),value);
    return res.ec==std::errc{}&&res.ptr==s.data()+s.size();
}
inline bool decimal(std::string_view s,std::size_t digits,std::uint64_t &out){
    if(s.size()<digits+2||s[s.size()-digits-1]!='.')return false;
    if(!numeric(s.substr(0,s.size()-digits-1),out))return false;
    for(const char c:s.substr(s.size()-digits)){
        if(c<'0'||c>'9')return false;
        out=out*10+(c-'0');
    }
    return true;
}
inline bool validate(std::string_view csv){
    if(csv.size()>maxBytes||!csv.starts_with(title))return false;
    csv.remove_prefix(title.size());
    std::uint64_t first=0,prev=0,channels=0,expected=0;
    std::size_t frames=0;
    char source=0;
    while(!csv.empty()){
        const auto eol=csv.find("\r\n");
        if(eol==csv.npos||eol>80)return false;
        auto row=csv.substr(0,eol);
        csv.remove_prefix(eol+2);
        const auto field=[&]{
            const auto comma=row.find(',');
            if(comma==row.npos)return std::string_view{};
            const auto part=row.substr(0,comma);
            row.remove_prefix(comma+1);
            return part;
        };
        std::uint64_t stamp=0,index=0,value=0;
        if(!decimal(field(),3,stamp))return false;
        const auto slot=field();
        if(slot.size()!=9||!slot.starts_with("gamepad-")||slot.back()<'1'||slot.back()>'8')return false;
        if(!frames){source=slot.back();first=stamp;}
        if(slot.back()!=source||stamp<prev||stamp-first>30000000)return false;
        if(!frames||stamp>prev){
            if(frames==1)expected=channels;
            if(frames>1&&channels!=expected)return false;
            if(++frames>960)return false;
            channels=0;prev=stamp;
        }
        auto name=field();
        const bool axis=name.starts_with("axis-");
        if(!axis&&!name.starts_with("button-"))return false;
        if(!numeric(name.substr(axis?5:7),index)||index>=(axis?16u:32u))return false;
        const std::uint64_t mask=std::uint64_t{1}<<(index+(axis?0:16));
        if(channels&mask)return false;
        channels|=mask;
        auto reading=field();
        if(axis&&reading.starts_with('-'))reading.remove_prefix(1);
        if(!decimal(reading,6,value)||value>1000000||row!="ratio")return false;
    }
    return frames==1||(frames>1&&expected==channels);
}
}
