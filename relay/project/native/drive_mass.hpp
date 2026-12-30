#pragma once
#include "drive_catalogue.hpp"
#include "axis_data.hpp"
#include <cmath>
#include <numbers>
#include <stdexcept>

// Quasi-static mass properties of the additional drive envelopes only.
// There is no command path. The original links, cabling, payload and IM6014
// have no verified inertial data in the preview and are excluded.
namespace relay::mass {
using Matrix = std::array<Vec,3>;
using Angles = std::array<double,6>;
constexpr unsigned all = (1u<<0)|(1u<<1)|(1u<<3)|(1u<<4)|(1u<<5);
constexpr unsigned four = all & ~(1u<<1);
struct Result {
    double kg{};
    Vec centre{};
    Matrix tensor{};
};
inline Vec product(const Matrix &m, const Vec &v) {
    Vec out{};
    for (int r=0; r<3; ++r)
        for (int c=0; c<3; ++c) out[r]+=m[r][c]*v[c];
    return out;
}
inline Matrix product(const Matrix &a, const Matrix &b) {
    Matrix out{};
    for (int r=0;r<3;++r)
        for (int c=0;c<3;++c)
            for (int k=0;k<3;++k) out[r][c]+=a[r][k]*b[k][c];
    return out;
}
inline Matrix joint(double angleDeg,int i) {
    const double value=angleDeg*(std::numbers::pi/180.);
    const double c=std::cos(value),s=std::sin(value),d=1-c;
    const auto &[x,y,z]=relay::jointAxis[i];
    return Matrix{{{c+x*x*d,x*y*d-z*s,x*z*d+y*s},
                   {y*x*d+z*s,c+y*y*d,y*z*d-x*s},
                   {z*x*d-y*s,z*y*d+x*s,c+z*z*d}}};
}
inline Result evaluate(const Angles &deg, unsigned selected=all) {
    if (!selected || (selected & ~all))throw std::invalid_argument("unknown drive selection");
    Result result{};
    Matrix rotation=joint(0,0);
    Vec jointPosition{};
    std::array<Vec,6> centre{},axis{};
    for (int i=0;i<6;i++){
        if (!std::isfinite(deg[i])||std::abs(deg[i])>90.)
            throw std::invalid_argument("angle outside the preview range");
        const Vec step=product(rotation,origin[i]);
        // Evaluate each mounting against its actual parent link, before the
        // next revolute joint. The J4 stator belongs to J3, the J5 stator to J4.
        for (const auto &m:motors) {
            if (m.stage!=i||!(selected & (1u<<m.id))) continue;
            axis[m.id]=product(rotation,m.axis);
            const auto offset=product(rotation,m.center);
            for (int k=0;k<3;++k){
                centre[m.id][k]=jointPosition[k]+offset[k];
                result.centre[k]+=m.kg*centre[m.id][k];
            }
            result.kg+=m.kg;
        }
        for (int k=0;k<3;++k) jointPosition[k]+=step[k];
        rotation=product(rotation,joint(deg[i],i));
    }
    for (auto &x:result.centre)x/=result.kg;
    for (const auto &m:motors) {
        const auto i=m.id;
        if (!(selected & (1u<<i))) continue;
        Vec d{};
        double r2=0.;
        for(int k=0;k<3;k++){
            d[k]=centre[i][k]-result.centre[k];
            r2+=d[k]*d[k];
        }
        const double spin=m.kg*m.radius*m.radius/2.;
        const double tilt=m.kg*(3.*m.radius*m.radius+m.length*m.length)/12.;
        for (int r=0;r<3;++r) for (int c=0;c<3;++c){
            const double delta=r==c?1.:0.;
            // Axisymmetric inertia rotated to the base frame, then shifted
            // to the combined centre of mass by the parallel-axis theorem.
            result.tensor[r][c]+=tilt*delta+(spin-tilt)*axis[i][r]*axis[i][c]
                                  +m.kg*(r2*delta-d[r]*d[c]);
        }
    }
    return result;
}
}
