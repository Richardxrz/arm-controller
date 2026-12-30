#include <chrono>
#include <cmath>
#include <iomanip>
#include <fstream>
#include <iostream>
#include <vector>
#include "signal.hpp"

int main(int argc, char **argv) {
    if (argc!=2) return 2;
    std::ofstream fixture(argv[1]);
    if(!fixture) return 3;
    fixture<<std::setprecision(17);
    for(int n=-3000;n<=2160000;n+=97) {
        double t=static_cast<double>(n)/100;
        fixture<<t;
        auto data=relay::generate(t);
        for (auto x:data)fixture<<","<<x;
        fixture<<"\n";
    }
    fixture.close();
    relay::Clock clock;
    long long prev=0,errors=0,n=0;
    auto visit=[&](double t,const relay::Signal& d){
        auto tick=std::llround(t*100.);
        if((prev>0 && tick!=prev+1) || !std::isfinite(d[9]))++errors;
        prev=tick;
        ++n;
    };
    for(int ms=0;ms<=10000;ms+=13)clock.advance(ms,visit);
    clock.advance(10000,visit);
    clock.advance(0,visit);
    if(n!=1000)++errors;
    n=0;prev=0;
    clock.advance(3610000,visit);
    auto count=n;
    clock.advance(3610030,visit);
    if(n!=count+3 || prev!=361003)++errors;
    std::cout<<"{\"errors\":"<<errors<<",\"recovered\":"<<count<<",\"rates\":[";
    double consumer=0;
    for(int trial=-1;trial<7;++trial) {
        auto t0=std::chrono::steady_clock::now();
        constexpr int frames=1000000;
        for(int i=0;i<frames;++i){
            auto d=relay::generate((i+trial*.3)*.01);
            for(auto x:d) consumer+=x;
        }
        double sec=std::chrono::duration<double>(std::chrono::steady_clock::now()-t0).count();
        if(trial>=0)std::cout<<(trial?",":"")<<std::setprecision(12)<<frames/(sec*10000.);
    }
    std::cout<<"],\"checksum\":"<<std::setprecision(15)<<consumer<<"}\n";
    return errors||!std::isfinite(consumer);
}
