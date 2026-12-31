#include "cooperation.hpp"
#include <QDataStream>
#include <QFile>
#include <cstdio>
int main(){
    QFile f("cases.bin");
    if(!f.open(QIODevice::ReadOnly))return 10;
    QDataStream in(&f);
    int count=0,pass=0,disagree=0;
    while(!in.atEnd()){
       quint32 size=0; quint8 want=0;
       in>>size>>want;
       if(want>1||size>relay::cooperation::maxBytes||in.status()!=QDataStream::Ok)return 11;
       auto bytes=f.read(size);
       if(bytes.size()!=size)return 12;
       ++count;
       const bool ok=relay::cooperation::inspect(bytes).has_value();
       pass+=int(ok);
       if(ok!=(want!=0)){
         if(disagree++<30)std::printf("Case %d TS %d Qt %d\n",count,int(want),int(ok));
       }
    }
    std::printf("%d comparisons %d accepted %d rejected %d differences\n",count,pass,count-pass,disagree);
    return disagree||count!=7064;
}
