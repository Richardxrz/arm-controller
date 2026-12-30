#include "drive_mass.hpp"
#include <cstdlib>
#include <iostream>
#include <limits>
#define CHECK(x) do { if(!(x)){ std::cerr<<"Failure at "<<__LINE__<<'\n'; return EXIT_FAILURE;} } while(false)
int main() {
    using namespace relay::mass;
    const double tol=1e-11;
    const auto zero=evaluate({});
    CHECK(std::abs(zero.kg-2.878)<tol);
    CHECK(std::abs(evaluate({},four).kg-1.982)<tol);
    const auto base=evaluate({},1);
    CHECK(std::abs(base.kg-.896)<tol);
    CHECK(std::abs(base.centre[0])<tol && std::abs(base.centre[1]-.0397)<tol && std::abs(base.centre[2]+.09585)<tol);
    CHECK(std::abs(base.tensor[2][2]-.896*.049*.049/2)<tol);
    const auto shaft=evaluate({},16);
    const double arm=std::hypot(.1339,.066);
    CHECK(std::abs(shaft.centre[0]-(.0215+.07965*.1339/arm))<tol);
    CHECK(std::abs(shaft.centre[1]-.035)<tol);
    CHECK(std::abs(shaft.centre[2]-(.4532-.07965*.066/arm))<tol);
    const auto noMove=evaluate({0.,0.,0.,0.,48.,-75.},16);
    CHECK(noMove.centre==shaft.centre && noMove.tensor==shaft.tensor);
    const auto distal=evaluate({},32);
    CHECK(std::abs(distal.centre[0]-.1554)<tol && std::abs(distal.centre[1]-.035)<tol);
    CHECK(std::abs(distal.centre[2]-.3872)<tol);
    const auto twist=evaluate({0.,0.,0.,0.,65.,0.},32);
    CHECK(std::abs(twist.tensor[0][1]-distal.tensor[0][1])>1e-8);
    const auto a=evaluate({8.,18.,-7.,24.,55.,0.});
    const auto b=evaluate({8.,18.,-7.,24.,55.,90.});
    for(int i=0;i<3;++i) {
        CHECK(std::abs(a.centre[i]-b.centre[i])<tol);
        CHECK(a.tensor[i][i]>0.);
        for(int j=0;j<3;++j) {
            CHECK(std::abs(a.tensor[i][j]-b.tensor[i][j])<tol);
            CHECK(std::abs(a.tensor[i][j]-a.tensor[j][i])<tol);
        }
    }
    for(unsigned sel:{0u,4u,63u,64u}){
        bool caught=false;
        try{(void)evaluate({},sel);}catch(const std::invalid_argument&){caught=true;}
        CHECK(caught);
    }
    for(double bad:{91.,-99.,std::numeric_limits<double>::quiet_NaN(),std::numeric_limits<double>::infinity()}){
        bool caught=false;
        try{(void)evaluate({0.,0.,bad});}catch(const std::invalid_argument&){caught=true;}
        CHECK(caught);
    }
    std::cout<<"Drive mass: selection, origin, inertia, symmetry and limits OK.\n";
}
