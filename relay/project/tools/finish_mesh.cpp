// Compile as C++17. Offline processing of the team's unmodified local preview
// surfaces. Preserve every triangle, material group, joint pivot and scale.
// Input and output use little endian integers (Windows x64, Intel/Apple Mac).
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <numeric>
#include <stdexcept>
#include <vector>
namespace {
using u32=std::uint32_t;
using u16=std::uint16_t;
using s16=std::int16_t;
struct V {
  float x=0,y=0,z=0;
  float operator[](int a) const {return a==0?x:a==1?y:z;}
  V operator+(V v) const {return {x+v.x,y+v.y,z+v.z};}
  V operator-(V v) const {return {x-v.x,y-v.y,z-v.z};}
  V operator*(float s) const {return {x*s,y*s,z*s};}
  V mul(V v) const {return {x*v.x,y*v.y,z*v.z};}
  float dot(V v) const {return x*v.x+y*v.y+z*v.z;}
  V cross(V v) const {return {y*v.z-z*v.y,z*v.x-x*v.z,x*v.y-y*v.x};}
  V unit() const {float f=dot(*this);return f>1.e-18f ? (*this)*(1.f/std::sqrt(f)) : V{};}
};
V mini(V a,V b){return {std::min(a.x,b.x),std::min(a.y,b.y),std::min(a.z,b.z)};}
V maxi(V a,V b){return {std::max(a.x,b.x),std::max(a.y,b.y),std::max(a.z,b.z)};}
struct Box {
  V lo={1e7f,1e7f,1e7f},hi={-1e7f,-1e7f,-1e7f};
  void add(V p){lo=mini(lo,p);hi=maxi(hi,p);}
  bool hit(V o,V inv,float far) const {
    V a=(lo-o).mul(inv),b=(hi-o).mul(inv),l=mini(a,b),h=maxi(a,b);
    float x=std::max(std::max(l.x,l.y),std::max(0.f,l.z));
    float y=std::min(std::min(h.x,h.y),std::min(far,h.z));
    return y>=x;
  }
};
struct Face {
  V p,e1,e2,mid;
  Face(V a,V b,V c):p(a),e1(b-a),e2(c-a),mid((a+b+c)*(1.f/3)){}
  void cast(V o,V d,float& far) const {
    V h=d.cross(e2);float det=e1.dot(h);
    if(std::abs(det)<1.e-9f)return;
    float inv=1.f/det;
    V s=o-p;float u=inv*s.dot(h);
    if(u<0||u>1)return;
    V q=s.cross(e1);
    float v=inv*d.dot(q);
    if(v<0||u+v>1)return;
    float k=inv*e2.dot(q);
    if(k>.012f && k<far)far=k;
  }
};
struct Node {Box box; int l=-1,r=-1,begin=0,end=0;};
struct Tree {
  std::vector<Node> nodes;
  std::vector<Face> faces;
  int build(int a,int b){
    Node n; n.begin=a;n.end=b;
    const int id=int(nodes.size());
    nodes.push_back(n);
    Box centers;
    for(int i=a;i<b;i++){
      auto& f=faces[i];centers.add(f.mid);
      n.box.add(f.p);n.box.add(f.p+f.e1);n.box.add(f.p+f.e2);
    }
    if(b-a>7){
      V size=centers.hi-centers.lo;
      int axis=size.x>size.y?0:1;
      if(size.z>size[axis])axis=2;
      const int m=(a+b)/2;
      std::nth_element(faces.begin()+a,faces.begin()+m,faces.begin()+b,
        [=](const Face& x,const Face& y){return x.mid[axis]<y.mid[axis];});
      n.l=build(a,m);n.r=build(m,b);
    }
    nodes[id]=n;
    return id;
  }
  void cast(int id,V o,V d,V inv,float& far) const {
    const auto& n=nodes[id];
    if(!n.box.hit(o,inv,far))return;
    if(n.l>=0){cast(n.l,o,d,inv,far);cast(n.r,o,d,inv,far);return;}
    for(int i=n.begin;i<n.end;i++)faces[i].cast(o,d,far);
  }
  // Low discrepancy cosine-weighted hemisphere sample. Only cast within
  // one rigid link. Inter-link shadows are evaluated dynamically at run time.
  int light(V p,V n) const {
    V x=(std::abs(n.z)<.91f?V{0,0,1}:V{0,1,0}).cross(n).unit();
    V y=n.cross(x);
    constexpr int rays=96;
    constexpr float extent=24.f;
    V origin=p+n*.068f;
    float total=0;
    const auto reciprocal=[](float a){return std::abs(a)<1.e-8f?1.e8f:1.f/a;};
    for(int k=0;k<rays;k++){
      float t=(k+.5f)/rays,r=std::sqrt(t),z=std::sqrt(1-t);
      float a=k*2.39996323f;
      V d=x*(std::cos(a)*r)+y*(std::sin(a)*r)+n*z;
      V inv{reciprocal(d.x),reciprocal(d.y),reciprocal(d.z)};
      float far=extent;cast(0,origin,d,inv,far);
      total+=1.f-far/extent;
    }
    return int(std::lround(std::clamp(1.f-total/rays,0.f,1.f)*255.f));
  }
};
struct Smooth {V direction,average;int source;};
template<typename T>void load(std::istream& in,T* values,size_t count){
  in.read(reinterpret_cast<char*>(values),sizeof(T)*count);
  if(!in)throw std::runtime_error("short input");
}
template<typename T>void emit(std::ostream& out,const T* values,size_t count){
  out.write(reinterpret_cast<const char*>(values),sizeof(T)*count);
  if(!out)throw std::runtime_error("short output");
}
// Two signed 12-bit octahedral coordinates and one byte of ambient visibility.
u32 pack(V n,int light){
  float f=1.f/(std::abs(n.x)+std::abs(n.y)+std::abs(n.z));
  float x=n.x*f,y=n.y*f;
  if(n.z<0){
    float x0=x;
    x=(1-std::abs(y))*(x<0?-1:1);
    y=(1-std::abs(x0))*(y<0?-1:1);
  }
  const auto oct=[](float a){return u32(std::lround((1+a)*2047.5f));};
  return (u32(light)<<24)|(oct(y)<<12)|oct(x);
}
void convert(std::istream& in,std::ostream& out,int link){
  u32 meta[5];load(in,meta,5);
  u32 verts=meta[0],indices=std::accumulate(meta+1,meta+5,0u);
  if(verts>65535||indices>1000000||indices%3||!verts||!indices)throw std::runtime_error("invalid mesh");
  std::vector<s16> points(verts*3);std::vector<u16> source(indices);
  load(in,points.data(),points.size());load(in,source.data(),indices);
  auto point=[&](int i){return V{points[3*i]*.01f,points[3*i+1]*.01f,points[3*i+2]*.01f};};
  std::vector<std::vector<int>> around(verts);
  std::vector<Smooth> normals;
  std::vector<u32> remapped(indices);
  Tree tree;
  for(u32 i=0;i<indices;i+=3){
    for(int j=0;j<3;j++)if(source[i+j]>=verts)throw std::runtime_error("bad vertex");
    V p[]={point(source[i]),point(source[i+1]),point(source[i+2])};
    V n=(p[1]-p[0]).cross(p[2]-p[0]).unit();
    tree.faces.emplace_back(p[0],p[1],p[2]);
    if(n.dot(n)<.5f)n={0,0,1};
    for(int j=0;j<3;j++){
      auto v=source[i+j];
      int id=-1;
      float best=.8660254f; // Smooth circular cylinders, preserve hard chamfers.
      for(int other:around[v]){
        float dot=n.dot(normals[other].direction);
        if(dot>best){best=dot;id=other;}
      }
      if(id<0){
        id=int(normals.size());around[v].push_back(id);
        normals.push_back(Smooth{n,{},v});
      }
      const V a=(p[(j+1)%3]-p[j]).unit(),b=(p[(j+2)%3]-p[j]).unit();
      const float angle=std::acos(std::clamp(a.dot(b),-1.f,1.f));
      normals[id].average=normals[id].average+n*std::max(.0001f,angle);
      remapped[i+j]=id;
    }
  }
  tree.build(0,int(tree.faces.size()));
  meta[0]=u32(normals.size());
  emit(out,meta,5);
  for(const auto& group:normals)emit(out,&points[group.source*3],3);
  std::vector<u32> data(meta[0]);
  #ifdef _OPENMP
  #pragma omp parallel for schedule(dynamic,128)
  #endif
  for(int i=0;i<int(normals.size());i++){
    auto& group=normals[i];
    V n=group.average.unit();
    data[i]=pack(n,tree.light(point(group.source),n));
  }
  emit(out,data.data(),data.size());
  if(meta[0]<65536){
    std::vector<u16> ids(remapped.begin(),remapped.end());
    emit(out,ids.data(),ids.size());
  }else emit(out,remapped.data(),remapped.size());
  std::cout<<link<<"  "<<verts<<" -> "<<meta[0]<<" vertices, "<<indices/3<<" faces"<<std::endl;
}
}
int main(int argc,char**argv){
  if(argc!=3){std::cerr<<"usage: finish_mesh original.bin robot.bin\n";return 2;}
  try{
    std::ifstream in(argv[1],std::ios::binary);
    std::ofstream out(argv[2],std::ios::binary);
    if(!in||!out)throw std::runtime_error("cannot open mesh files");
    u32 magic=0x324c4552u;
    emit(out,&magic,1);
    for(int i=-1;i<6;i++)convert(in,out,i);
    if(in.peek()!=std::char_traits<char>::eof())throw std::runtime_error("trailing bytes");
    std::cout<<out.tellp()<<" bytes"<<std::endl;
  }catch(const std::exception& ex){std::cerr<<ex.what()<<'\n';return 1;}
}
