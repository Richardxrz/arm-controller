// 离线六轴逆动力学。无设备、文件或系统接口。可原生编译，也可编译到 wasm32。
#pragma once
#include "axis_data.hpp"
#if defined(__wasm__)
extern "C" __attribute__((import_module("env"),import_name("sin"))) double arm_sin(double);
extern "C" __attribute__((import_module("env"),import_name("cos"))) double arm_cos(double);
#else
#include <cmath>
static inline double arm_sin(double x) { return std::sin(x); }
static inline double arm_cos(double x) { return std::cos(x); }
#endif

namespace relay::load {
constexpr int N=6, MaxHistory=64;
constexpr double rad=3.14159265358979323846/180, gravity=9.80665;
inline double absd(double x) { return x<0?-x:x; }
struct V {
    double x,y,z;
    V operator+(V b) const {return {x+b.x,y+b.y,z+b.z};}
    V operator-(V b) const {return {x-b.x,y-b.y,z-b.z};}
    V operator*(double a) const {return {x*a,y*a,z*a};}
    V cross(V b) const {return {y*b.z-z*b.y,z*b.x-x*b.z,x*b.y-y*b.x};}
    double dot(V b) const {return x*b.x+y*b.y+z*b.z;}
};
struct R {
    V x,y,z; // columns in world coordinates
    V operator*(V q) const {return x*q.x+y*q.y+z*q.z;}
    V local(V q) const {return {x.dot(q),y.dot(q),z.dot(q)};}
    // Rodrigues local rotation expressed as world columns. The forearm roll is oblique.
    R turn(V axis,double angle) const {
        const double s=arm_sin(angle), c=arm_cos(angle);
        const auto rotate=[&](V v){return v*c+axis.cross(v)*s+axis*(axis.dot(v)*(1-c));};
        return {rotate(x),rotate(y),rotate(z)};
    }
};
struct Link {
    V offset; // parent frame, m
    double kg;
    V com;    // link frame, m
    double xx,xy,xz,yy,yz,zz; // inertia at COM, link frame, kg m²
    V moment(const R &r,V x) const {
        const V v=r.local(x);
        return r*V{xx*v.x+xy*v.y+xz*v.z, xy*v.x+yy*v.y+yz*v.z, xz*v.x+yz*v.y+zz*v.z};
    }
};
struct Frame { double t,q[N],cut; }; // s, deg, discontinuity marker
enum Mode { Static=0, Motion=1, Short=2, Gap=3, Jump=4, Noise=5 };
struct Result {
    double mode,hold[N],extra[N],speed[N],acc[N]; // Nm, Nm, rad/s, rad/s²
};
static_assert(sizeof(Link)==13*sizeof(double) && sizeof(Frame)==8*sizeof(double) && sizeof(Result)==25*sizeof(double));

struct Wrench {
    V f,m;
    Wrench at(V toChild) const {return {f,m+toChild.cross(f)};}
    Wrench operator+(Wrench b) const {return {f+b.f,m+b.m};}
};
// Right-handed Z up, local Z,Y,Y,Y,forearm,Y. The transport from a parent
// joint to its child precedes the child's rotation, exactly as in the URDF.
inline void inverse(const Link *model,const double *q,Result &out) {
    V dr[N],axis[N],w{},alpha{},a{};
    R r{{1,0,0},{0,1,0},{0,0,1}};
    Wrench stat[N],motion[N];
    for(int i=0;i<N;i++){
        const auto &body=model[i];
        const auto &local=relay::jointAxis[i];
        dr[i]=r*body.offset;
        axis[i]=r*V{local[0],local[1],local[2]};
        a=a+alpha.cross(dr[i])+w.cross(w.cross(dr[i]));
        const auto spin=axis[i]*out.speed[i];
        alpha=alpha+axis[i]*out.acc[i]+w.cross(spin);
        w=w+spin;
        r=r.turn(axis[i],q[i]*rad);
        const auto c=r*body.com;
        const V support{0,0,body.kg*gravity};
        const V force=(a+alpha.cross(c)+w.cross(w.cross(c)))*body.kg;
        const V moment=body.moment(r,alpha)+w.cross(body.moment(r,w));
        stat[i]={support,c.cross(support)};
        motion[i]={force,c.cross(force)+moment};
    }
    Wrench g{},d{};
    for(int i=N-1;i>=0;i--){
        g=g+stat[i]; d=d+motion[i];
        out.hold[i]=axis[i].dot(g.m);
        out.extra[i]=axis[i].dot(d.m);
        g=g.at(dr[i]); d=d.at(dr[i]);
    }
}

// Fit the same *causal* window in live mode, replay and export. The input
// timestamps determine the fit. Display rate and playback speed have no role.
inline Mode derivatives(const Frame *samples,int i,Result &out) {
    if(samples[i].cut)return Jump;
    if(i<4)return Short;
    const double now=samples[i].t;
    int lo=i;
    double last[N]{};
    for(;lo>0 && i-lo<MaxHistory;--lo){
        const auto &curr=samples[lo], &prev=samples[lo-1];
        if(now-prev.t>.16000001)break;
        if(curr.cut)return Jump;
        const double dt=curr.t-prev.t;
        if(!(dt>=.0005 && dt<=.05000001))return Gap;
        for(int j=0;j<N;j++){
            const double v=(curr.q[j]-prev.q[j])/dt;
            // Numerical differentiation guards, not physical motor limits.
            if(absd(v)>720 || (lo<i && absd(v-last[j])>120))return Jump;
            last[j]=v;
        }
    }
    const double span=now-samples[lo].t;
    if(i==lo && i>0)return Gap;
    if(i-lo<4 || span<.05999999)return Short;
    double m[4][4+N]{};
    const int order=(i-lo>=8 && span>=.1199999)?4:3;
    for(int k=lo;k<=i;k++){
        const double u=(samples[k].t-now)/span, x[4]={1,u,u*u,u*u*u};
        for(int a=0;a<order;a++){
            for(int b=0;b<order;b++)m[a][b]+=x[a]*x[b];
            for(int j=0;j<N;j++)m[a][4+j]+=x[a]*(samples[k].q[j]-samples[i].q[j]);
        }
    }
    // The normal matrix is shared by all six axes. Use normalized time,
    // partial pivoting and a residual test before accepting the derivatives.
    for(int a=0;a<order;a++){
        int best=a;
        for(int b=a+1;b<order;b++)if(absd(m[b][a])>absd(m[best][a]))best=b;
        if(absd(m[best][a])<1e-8)return Noise;
        if(best!=a)for(int k=0;k<4+N;k++){
            const double t=m[a][k];m[a][k]=m[best][k];m[best][k]=t;
        }
        const double divisor=m[a][a];
        for(int k=a;k<4+N;k++)m[a][k]/=divisor;
        for(int b=0;b<order;b++)if(b!=a){
            const double f=m[b][a];
            for(int k=a;k<4+N;k++)m[b][k]-=f*m[a][k];
        }
    }
    for(int j=0;j<N;j++){
        const int b=4+j;
        for(int k=lo;k<=i;k++){
            const double u=(samples[k].t-now)/span;
            const double value=m[0][b]+u*(m[1][b]+u*(m[2][b]+u*m[3][b]));
            if(absd(value-(samples[k].q[j]-samples[i].q[j]))>.08)return Noise;
        }
    }
    for(int j=0;j<N;j++){
        out.speed[j]=m[1][4+j]*rad/span;
        out.acc[j]=2*m[2][4+j]*rad/(span*span);
    }
    return Motion;
}
inline Result estimate(const Link *model,const Frame *x,int i,bool dynamic,double imOutputInertia=0) {
    Result out{};
    out.mode=dynamic?derivatives(x,i,out):Static;
    inverse(model,x[i].q,out);
    // Alternative motor-side estimates are mutually exclusive. Rigid housing mass is already included.
    if(out.mode==static_cast<double>(Motion))out.extra[2]+=imOutputInertia*out.acc[2];
    return out;
}
}
