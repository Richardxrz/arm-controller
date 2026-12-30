#include "trace_csv.hpp"
#include "rig.hpp"
#include <algorithm>
#include <cstdlib>

using namespace relay::load;
static double number(const char *s,double lo,double hi) {
    char *end=nullptr;
    const auto n=std::strtod(s,&end);
    if(end==s||*end||!std::isfinite(n)||n<lo||n>hi)throw std::invalid_argument("parameter");
    return n;
}
static void addWeight(Link &link,double kg,V centre,double radius) {
    const double sum=kg+link.kg;
    const auto d=link.com-centre;
    const auto coef=kg*link.kg/sum;
    link.com=(link.com*link.kg+centre*kg)*(1/sum);
    const double I=.4*kg*radius*radius;
    link.xx+=I+coef*(d.y*d.y+d.z*d.z); link.xy-=coef*d.x*d.y;link.xz-=coef*d.x*d.z;
    link.yy+=I+coef*(d.x*d.x+d.z*d.z); link.yz-=coef*d.y*d.z;
    link.zz+=I+coef*(d.x*d.x+d.y*d.y); link.kg=sum;
}
int main(int argc,char**argv){
    try{
        Link model[6];
        std::copy_n(defaults,6,model);
        double grams=0,ratio=1,radius=0;
        V centre{0,0,-.06};
        bool dynamic=true,step=false,manual=false;
        double imJ=tableInertia,imRated=0;
        for(int i=1;i<argc;i++){
            const std::string_view arg=argv[i];
            if(arg=="--static")dynamic=false;
            else if(arg=="--step")step=true;
            else if(arg=="--im-rated" && i+1<argc)imRated=number(argv[++i],0,31.7);
            else if(arg=="--im-inertia" && i+1<argc){
                const std::string_view mode=argv[++i];
                if(mode=="off")imJ=0;
                else if(mode=="table")imJ=tableInertia;
                else if(mode=="reflected")imJ=reflectedInertia;
                else throw std::invalid_argument("im-inertia");
            }
            else if(arg=="--j5-ratio" && i+1<argc)ratio=number(argv[++i],.01,1000);
            else if(arg=="--payload" && i+5<argc){
                manual=true;
                grams=number(argv[++i],0,50000);
                centre.x=number(argv[++i],-2000,2000)*.001;
                centre.y=number(argv[++i],-2000,2000)*.001;
                centre.z=number(argv[++i],-2000,2000)*.001;
                radius=number(argv[++i],0,1000)*.001;
            }else {
                std::cerr<<"RelayLoad [--static] [--j5-ratio r] [--step | --payload g x_mm y_mm z_mm radius_mm] [--im-inertia table|reflected|off] [--im-rated Nm] < angles.csv > loads.csv\n";
                return 2;
            }
        }
        if(step&&manual)throw std::invalid_argument("choose one payload");
        if(step){std::copy_n(stepRig,6,model);grams=stepGrams;}
        else if(grams>0)addWeight(model[5],grams/1000,centre,radius);
        const auto raw=relay::trace::readInput();
        std::vector<Frame> frames;
        for(const auto &row:raw){
            Frame a{};a.t=row.time;
            std::copy_n(row.angle.begin(),N,a.q);
            frames.push_back(a);
        }
        std::cout<<csvHeader<<'\n'<<std::fixed;
        for(int i=0;i<static_cast<int>(frames.size());i++){
            const auto result=estimate(model,frames.data(),i,dynamic,imJ);
            const bool motion=result.mode==static_cast<double>(Motion);
            std::cout<<std::setprecision(3)<<frames[i].t<<','<<int(result.mode)<<','<<std::setprecision(6)
                     <<grams<<','<<ratio<<','<<totalKg+grams/1000;
            for(int j=0;j<N;j++){
                const double scale=j==5?ratio:1;
                const double hold=result.hold[j]/scale,extra=result.extra[j]/scale;
                const double t=hold+extra, speed=result.speed[j]*scale;
                const double ref=j==2&&motion&&std::abs(speed)>.001&&speed*t<0?reversePeak:peak[j];
                std::cout<<','<<frames[i].q[j]<<',';
                if(motion)std::cout<<speed;
                std::cout<<',';
                if(motion)std::cout<<result.acc[j]*scale;
                std::cout<<','<<hold<<',';
                if(motion)std::cout<<extra;
                std::cout<<','<<t<<',';
                const double rating=j==2?imRated:rated[j];
                if(rating>0)std::cout<<100*std::abs(t)/rating;
                std::cout<<','<<ref<<','<<100*std::abs(t)/ref;
            }
            std::cout<<'\n';
        }
        return std::cout?0:1;
    }catch(const std::exception& e){
        std::cerr<<"参数或六轴轨迹无效，未生成估算表 ("<<e.what()<<").\n";
        return 1;
    }
}
