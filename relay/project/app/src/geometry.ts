// mm。J4 在前臂双板之间，J5 在原横向 4340 中心。所有角均按局部右手系。
const beam=[133.9,0,-66]
const direction=beam.map(x=>x/Math.hypot(...beam))
export const bracket={
  direction,station:53+53.3/2,
  center:direction.map((v,i)=>i===1?5:v*(53+53.3/2))
}
export const offsets=[
  [0,39.7,-61],[0,0,61],[-95.65,-8.3,270.85],[117.15,-1.4,182.35],
  bracket.center,[133.9,5,-66].map((v,i)=>v-bracket.center[i])
]
export const axisVectors=[[0,0,1],[0,1,0],[0,1,0],[0,1,0],direction,[0,1,0]]
// 原输出盘只作为参考点。它与 M2006 都固定在 J5 下，没有第七个输入。
export const toolPort=[0,2.5,-56.5]
// J5 环座的外肩平面。对准照片中的顶部打印接口，远端突出的嵌件进入中孔。
export const mountingFace=[0,2.5,-60.96]
export function turn(axis:readonly number[],rad:number){
  const [x,y,z]=axis,c=Math.cos(rad),s=Math.sin(rad),d=1-c
  return [[c+x*x*d,x*y*d-z*s,x*z*d+y*s],[y*x*d+z*s,c+y*y*d,y*z*d-x*s],[z*x*d-y*s,z*y*d+x*s,c+z*z*d]]
}
export const applyRotation=(m:number[][],v:readonly number[])=>m.map(r=>r[0]*v[0]+r[1]*v[1]+r[2]*v[2])
export function rotateFrames(a:number[][],b:number[][]){
  return a.map(r=>r.map((_,i)=>r[0]*b[0][i]+r[1]*b[1][i]+r[2]*b[2][i]))
}
export function kinematics(deg:number[],origins=offsets){
  let p=[0,0,0],r=[[1,0,0],[0,1,0],[0,0,1]]
  return axisVectors.map((v,i)=>{
    p=applyRotation(r,origins[i]).map((d,k)=>d+p[k])
    const axis=applyRotation(r,v)
    r=rotateFrames(r,turn(v,deg[i]*Math.PI/180))
    return {p,axis,r}
  })
}
