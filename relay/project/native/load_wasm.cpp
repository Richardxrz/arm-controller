#include "loads.hpp"
using namespace relay::load;
namespace {
constexpr int capacity=12001;
Frame incoming[capacity];
Result response[capacity];
Link links[N];
}
extern "C" {
Link *rig() {return links;}
Frame *samples(){return incoming;}
Result *rows(){return response;}
int run(int first,int count,int dynamic,double imOutputInertia) {
    if(first<0 || count<first || count>capacity)return -1;
    for(int i=first;i<count;i++)response[i-first]=estimate(links,incoming,i,dynamic!=0,imOutputInertia);
    return count-first;
}
}
