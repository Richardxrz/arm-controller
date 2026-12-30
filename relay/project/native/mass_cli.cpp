#include "drive_mass.hpp"
#include "trace_csv.hpp"
using relay::trace::readInput;
int main(int argc,char**argv){
    try{
        const bool four=argc==2&&std::string_view(argv[1])=="--four";
        if(argc!=1&&!four){
            std::cerr<<"RelayMass [--four] < Relay-demo.csv > drive-mass.csv\n";
            return 2;
        }
        const auto rows=readInput();
        std::cout<<std::setprecision(14)
            <<"time_s,drive_mass_kg,com_x_m,com_y_m,com_z_m,Ixx_kg_m2,Iyy_kg_m2,Izz_kg_m2,Ixy_kg_m2,Ixz_kg_m2,Iyz_kg_m2\n";
        for(const auto &row:rows){
            auto result=relay::mass::evaluate(row.angle,four?relay::mass::four:relay::mass::all);
            const auto &v=result.centre;
            const auto &i=result.tensor;
            std::cout<<row.time<<','<<result.kg<<','<<v[0]<<','<<v[1]<<','<<v[2]<<','
                <<i[0][0]<<','<<i[1][1]<<','<<i[2][2]<<','<<i[0][1]<<','<<i[0][2]<<','<<i[1][2]<<'\n';
        }
        return std::cout?0:1;
    }catch(const std::exception& e){
        std::cerr<<"Only two or more valid Relay preview samples are accepted ("<<e.what()<<").\n";
        return 1;
    }
}
