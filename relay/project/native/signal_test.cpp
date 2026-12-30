#include "signal.hpp"
#include <iostream>
#include <cstdlib>
#define CHECK(c) do { if(!(c)) {std::cerr << "failed at line " << __LINE__ << '\n'; std::exit(1);} } while(false)
int main(){
    relay::Clock c;
    int n=0;
    double prev=0;
    auto collect=[&](double sec, const relay::Signal &data){
        CHECK(sec>prev);
        prev=sec; ++n;
        for (double x:data) CHECK(std::isfinite(x) && std::abs(x)<45);
    };
    c.advance(9,collect);CHECK(n==0);
    c.advance(30,collect);CHECK(n==3);
    c.advance(30,collect);CHECK(n==3);
    for(int ms=31;ms<=120000;++ms)c.advance(ms,collect);
    CHECK(n==12000&&prev==120.0);
    c.advance(800000,collect);CHECK(n==12200&&prev==800.0);
    c.advance(1,collect);CHECK(n==12200);
    CHECK(relay::generate(0)[6]==0);
    std::cout << "Clock and ten source channels OK.\n";
}
