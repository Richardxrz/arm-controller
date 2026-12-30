#include "rig.hpp"
#include <iostream>
#include <cmath>
#include <stdexcept>

using namespace relay::load;
static int checks=0;
static void test(bool x,const char *msg){
    ++checks;
    if(!x)throw std::runtime_error(msg);
}
static void near(double a,double b,const char *msg,double eps=1e-9){
    test(std::abs(a-b)<eps,msg);
}
int main(){
    try{
        Frame p{};
        Link arm[N]{};
        // A single mass 0.3 m out on the shoulder, about Y.
        arm[1].kg=2;arm[1].com={.3,0,0};arm[1].yy=.04;
        Result out{};
        out.acc[1]=3;
        inverse(arm,p.q,out);
        near(out.hold[0],0,"yaw");
        near(out.hold[1],-2*.3*gravity,"pendulum");
        near(out.extra[1],3*(.04+2*.3*.3),"parallel axis");
        p.q[1]=90;
        inverse(arm,p.q,out);
        near(out.hold[1],0,"vertical gravity");
        for(int j=2;j<6;j++)near(out.hold[j]+out.extra[j],0,"downstream");
        // Centred body undergoing pure spin. Gravity should never load J0 or J5.
        Link wrist[N]{};
        wrist[5].kg=.3;wrist[5].zz=.008;
        Result spin{};spin.acc[5]=4;
        p.q[1]=0;
        inverse(wrist,p.q,spin);
        near(spin.hold[5],0,"tool gravity");
        near(spin.extra[5],.032,"spin");
        near(spin.extra[0],.032,"reaction");
        Frame f[17]{};
        for(int i=0;i<17;i++){
            double t=i*.01;f[i].t=t;
            for(int j=0;j<N;j++)f[i].q[j]=j+3*t+4*t*t+5*t*t*t;
        }
        const auto r=estimate(defaults,f,16,true);
        near(r.mode,Motion,"fit");
        for(int j=0;j<N;j++){
            near(r.speed[j],(3+8*.16+15*.16*.16)*rad,"speed");
            near(r.acc[j],(8+30*.16)*rad,"acceleration");
        }
        near(estimate(defaults,f,16,false).mode,Static,"static");
        near(estimate(defaults,f,1,true).mode,Short,"short");
        f[16].cut=1;
        near(estimate(defaults,f,16,true).mode,Jump,"manual");
        f[16].cut=0;f[16].t=1;
        near(estimate(defaults,f,16,true).mode,Gap,"gap");
        f[16].t=.16;f[16].q[1]=82;
        const auto jump=estimate(defaults,f,16,true);
        near(jump.mode,Jump,"step");
        for(int j=0;j<N;j++)near(jump.extra[j],0,"no false peak");
        // Inertia matrix must be symmetric and strictly positive definite.
        for(int k=0;k<127;k++){
            double M[N][N]{},q[N];
            for(int j=0;j<N;j++)q[j]=90*std::sin(.41*k+j*1.37);
            for(int j=0;j<N;j++){
                Result e{};e.acc[j]=1;
                inverse(defaults,q,e);
                for(int l=0;l<N;l++)M[l][j]=e.extra[l];
            }
            double L[N][N]{};
            for(int i=0;i<N;i++)for(int j=0;j<=i;j++){
                near(M[i][j],M[j][i],"inertia symmetry");
                double a=M[i][j];
                for(int l=0;l<j;l++)a-=L[i][l]*L[j][l];
                if(i==j){test(a>0,"positive inertia");L[i][j]=std::sqrt(a);}
                else L[i][j]=a/L[j][j];
            }
        }
        std::cout<<checks<<" checks passed\n";
        return 0;
    }catch(const std::exception &e){
        std::cerr<<e.what()<<'\n';
        return 1;
    }
}
