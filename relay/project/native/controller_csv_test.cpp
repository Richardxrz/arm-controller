#include "controller_csv.hpp"
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>
#include <vector>

int main(int argc,char** argv){
    using relay::controller::validate;
    if(argc>1){
        for(int i=1;i<argc;++i){
            std::ifstream f(argv[i],std::ios::binary);
            if(!f.is_open())return 2;
            const std::string data((std::istreambuf_iterator<char>(f)),std::istreambuf_iterator<char>());
            if(!validate(data))return 3;
            std::cout<<"CSV accepted "<<i<<" / "<<data.size()<<" bytes\n";
        }
        return 0;
    }
    int failures=0,checks=0;
    const auto check=[&](bool ok){
        ++checks;
        if(!ok){++failures;std::cerr<<"Unexpected input at "<<checks<<'\n';}
    };
    const std::string title(relay::input::title);
    const std::string frame="100.001,controller-port,seq,24,count\r\n100.001,controller-port,temperature,-1.34e-02,C\r\n100.001,controller-port,humidity,42.123,%\r\n";
    check(validate(title+frame));
    check(validate(title+frame+frame));
    const std::string single="0.000,controller-demo,test,0,\r\n";
    check(validate(title+single));
    check(validate(title+"5.300,controller-text,b,0.001,A/s\r\n3.400,controller-text,b,-2,A/s\r\n"));
    check(!validate(title+frame.substr(0,frame.find("\r\n")+2)));
    check(!validate(title+frame+frame.substr(0,frame.find("\r\n")+2)));
    check(!validate(title+frame+single));
    check(!validate(title+single.substr(0,single.size()-1)));
    check(!validate(title));
    check(!validate(title+std::string(relay::controller::maxBytes,'a')));
    check(!validate(title+"0.000,controller-demo,seq,4294967296,count\r\n"+single));
    check(!validate(title+"0.000,controller-demo,test,0,zero\r\n"+single));
    check(!validate(title+"0.000,controller-demo,Temperature,0,C\r\n0.000,controller-demo,temperature,12,C\r\n"));
    check(!validate(title+"0.000,controller-demo,t,0,\r\n1.000,controller-demo,rh,3,\r\n"));
    for(const auto s:{"=1+1","@1","+34"," 1","-1+2","0x12","NaN","2;3","4\r\n5","a","1.2.2","1E","1.2e102","-.",".1","1234567890123","2.","--1","","\t1"}){
        check(!validate(title+"0.000,controller-demo,temp,"+s+",C\r\n"));
    }
    for(const auto s:{"@bad","=bad","a+b","-a","3","seq","TIME_ms","temp%","t,t","SensorValueTooLong0123456789"}){
        check(!validate(title+"0.000,controller-demo,"+s+",1,C\r\n"));
    }
    for(const auto s:{"@rpm","_unit","1a","=D5","C,","-123","volts per sec","/s","%a"}){
        check(!validate(title+"0.000,controller-port,value,0,"+s+"\r\n"));
    }
    std::string many=title;
    for(int i=0;i<4096;i++)many+=single;
    check(validate(many));check(!validate(many+single));
    std::string wide=title;
    for(int i=0;i<17;i++)wide+="0.000,controller-demo,field"+std::to_string(i)+",1,\r\n";
    check(!validate(wide));
    std::cout<<checks<<" checks, "<<failures<<" failures\n";
    return failures?1:0;
}
