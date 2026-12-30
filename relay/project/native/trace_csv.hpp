#pragma once
#include <array>
#include <cmath>
#include <stdexcept>
#include <iomanip>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

namespace relay::trace {
using Angles=std::array<double,6>;
struct Sample{double time; Angles angle;};
static double scalar(std::string_view s) {
    if(s.empty() || s.size()>8)throw std::invalid_argument("number");
    const auto positive=s.starts_with('-') ? s.substr(1) : s;
    auto dot=positive.find('.');
    auto length=dot==std::string_view::npos?positive.size():dot;
    if(!length || length>3 || (dot!=std::string_view::npos && (dot+1==positive.size()||positive.size()-dot>4)))
        throw std::invalid_argument("decimal");
    if(positive.find_first_not_of("0123456789.")!=std::string_view::npos)
        throw std::invalid_argument("not numeric");
    // Parse the bounded fixed-point format without locale or an optional floating
    // point std::from_chars implementation on older macOS standard libraries.
    int n=0,div=1;
    for(std::size_t k=0;k<positive.size();k++){
        if(k==dot)continue;
        const char c=positive[k];
        if(c<'0'||c>'9')throw std::invalid_argument("number");
        n=n*10+(c-'0');
        if(k>dot)div*=10;
    }
    return (s.starts_with('-')?-1.:1.)*n/div;
}
static std::vector<Sample> readInput() {
    constexpr auto heading="time_s,J0_deg,J1_deg,J2_deg,J3_deg,J4_deg,J5_deg";
    std::vector<Sample> rows;
    std::string line;
    auto fetch=[&](){
        line.clear();
        for(char c;std::cin.get(c);){
            if(c=='\n')return true;
            if(line.size()>=128)throw std::invalid_argument("long row");
            line.push_back(c);
        }
        return !line.empty();
    };
    if(!fetch())throw std::invalid_argument("no data");
    if(line.ends_with('\r'))line.pop_back();
    if(line.starts_with("\xEF\xBB\xBF"))line.erase(0,3);
    if(line!=heading)throw std::invalid_argument("header");
    while(fetch()){
        if(line.ends_with('\r'))line.pop_back();
        if(rows.size()>=12001)throw std::invalid_argument("too many rows");
        std::string_view rest(line);
        Sample row{};
        for(int k=0;k<7;k++){
            const auto end=rest.find(',');
            if((k==6)!=(end==std::string_view::npos))throw std::invalid_argument("columns");
            const double x=scalar(rest.substr(0,end));
            if(k==0){
                if((rows.empty()?x!=0.:x<=rows.back().time)||x>120.)throw std::invalid_argument("time");
                row.time=x;
            }else{
                if(std::abs(x)>90.)throw std::invalid_argument("angle");
                row.angle[k-1]=x;
            }
            if(k!=6)rest.remove_prefix(end+1);
        }
        rows.push_back(row);
    }
    if(rows.size()<2||std::cin.bad())throw std::invalid_argument("incomplete input");
    return rows;
}
}
