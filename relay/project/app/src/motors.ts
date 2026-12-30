// Catalogue reference only. Nothing here is used by the input or output path.
export const catalogue={
  '8009':{model:'DM-J8009-2EC',mm:98,depth:61.7,g:896,ratio:9,rated:20,peak:40,rpm:100,free:160,edition:'2023.10.15',
    manual:'https://docs.openarm.dev/assets/files/dm8009-90ee7f15d06666e15afd49e5d5417150.pdf#page=8'},
  '4340':{model:'DM-J4340-2EC',mm:57,depth:53.3,g:362,ratio:40,rated:9,peak:27,rpm:36,free:52,edition:'2024.03.14',
    manual:'https://doc.switch-science.com/media/files/60198374-4f15-47e7-87ff-dbc539d61d72.pdf#page=8'}
} as const

// Longitudinal drive for J5, in the bracket on J3. Do not attach it to
// the output shaft. The two support planes are at 53 and ~105.25 mm.
// Only the smaller output flange projects into the front plate's aperture.
const length=Math.hypot(133.9,66)
const direction=[133.9/length,0,-66/length] as const
const station=53+catalogue['4340'].depth/2
export const bracket={
  direction,station,
  center:[station*direction[0],5,station*direction[2]] as const
} as const
// Other drives are centred along the URDF joint axis in millimetres.
export const mounts=[
  {joint:0,sku:'8009',axis:'Z',offset:-34.85,face:1,note:'底部转台，参考底板下表面定位。'},
  {joint:1,sku:'8009',axis:'Y',offset:-4.5,face:-1,note:'肩部大圆座，按装配记录另列一台 8009。'},
  {joint:3,sku:'4340',axis:'Y',offset:11.2,face:-1,note:'腕部第一轴，按两侧安装面居中。'},
  {joint:4,sku:'4340',axis:'Y',offset:-2.5,face:-1,note:'腕部第二轴，按两侧安装面居中。'},
  {joint:5,sku:'4340',axis:'梁向',offset:station,face:1,note:'安装在 J3 与 J4 两台 4340 之间的双板内，随前臂运动。末端 2006 和原传动件保留。'}
] as const
export const floorZ=-61+mounts[0].offset-catalogue['8009'].depth/2
export type Drive=typeof mounts[number]
export function properties(m:Drive){
  const spec=catalogue[m.sku]
  const kg=spec.g*.001,r=spec.mm/2000,h=spec.depth/1000
  const axial=kg*r*r/2,transverse=kg*(3*r*r+h*h)/12
  return {kg,axial,transverse}
}

// 宇树参数表分扭矩与转速同向 / 反向。这里没有推算持续额定值。
export const im6014={
  model:'N6014B-12.6',mm:65,depth:60,g:535,ratio:38/3,rated:null,
  peak:31.7,opposite:34.4,freeRad:54.2,volts:[24,75],maxLineA:40,
  manual:'https://www.unitree.com/cn/IM6014/'
} as const
export const motorNames=['8009','8009','IM6014','4340','4340','4340'] as const
export const axes=motorNames.map(name=>name==='IM6014'?im6014:catalogue[name])
