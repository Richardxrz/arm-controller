#include "input_csv.hpp"
#include <iostream>
#include <string>
int main(){
    using namespace std::string_literals;
    using namespace relay::input;
    const std::string h{title};
    const auto a="0.000,gamepad-1,axis-0,-1.000000,ratio\r\n"s;
    const auto b="0.000,gamepad-1,button-31,0.120000,ratio\r\n"s;
    const auto c="30000.000,gamepad-1,axis-0,0.999990,ratio\r\n"s;
    int checks=0,failures=0;
    auto check=[&](bool pass){
        ++checks;
        if(!pass){std::cerr<<"case "<<checks<<" failed\n";++failures;}
    };
    check(validate(h+a));check(validate(h+b));check(validate(h+a+b));
    check(validate(h+a+c));check(validate(h+c));check(validate(h+c+"30001.000,gamepad-1,axis-0,0.000000,ratio\r\n"));
    check(!validate(h));check(!validate(a));check(!validate(h+a+a));
    check(!validate(h+a+b+c));check(!validate(h+c+a));check(!validate(h+a+"\r\n"));
    check(!validate(h+a.substr(0,a.size()-2)));check(!validate(h+a+std::string(maxBytes,'1')));
    for(const auto* line:{
        "0.000,gamepad-0,button-0,0.000000,ratio",
        "0.000,gamepad-9,axis-0,0.000000,ratio",
        "0.000,gamepad-1,button-32,0.000000,ratio",
        "0.000,gamepad-1,axis-16,0.000000,ratio",
        "0.000,gamepad-1,button-1,-0.000001,ratio",
        "0.000,gamepad-1,axis-0,1.000001,ratio",
        "0.000,gamepad-1,axis-0,1844674407371.111111,ratio",
        "0.000,gamepad-1,=1+1,0.000000,ratio",
        "0.000,gamepad-1,axis-0,0.000000,ratio,0",
        "0.000,gamepad-1,axis-0,NaN,ratio",
        "0.000,gamepad-1,axis-0,1e-1,ratio",
        "0.000,gamepad-1,axis-0,=1+1,ratio",
        "-1.000,gamepad-1,axis-0,0.000000,ratio",
        "0.000,gamepad-1,axis-0,0.000000,other",
        "0.000,gamepad-1,axis-0,0.000000,ratio\nbogus"
    })check(!validate(h+line+"\r\n"));
    check(!validate(h+a+"1.000,gamepad-2,axis-0,0.000000,ratio\r\n"));
    check(!validate(h+a+"30000.001,gamepad-1,axis-0,0.000000,ratio\r\n"));
    std::string bulk=h;
    for(int i=0;i<960;i++)bulk+=std::to_string(i)+".000,gamepad-8,axis-15,-0.923410,ratio\r\n";
    check(validate(bulk));
    check(!validate(bulk+"960.000,gamepad-8,axis-15,-0.923410,ratio\r\n"));
    std::cout<<checks<<" input CSV checks, "<<failures<<" failures\n";
    return failures?1:0;
}
