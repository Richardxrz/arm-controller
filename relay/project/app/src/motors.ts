// Catalogue reference only. Nothing here is used by the input or output path.
export const catalogue={
  '8009':{model:'DM-J8009-2EC',mm:98,depth:61.7,g:896,ratio:9,rated:20,peak:40,rpm:100,free:160,edition:'2023.10.15',
    manual:'https://docs.openarm.dev/assets/files/dm8009-90ee7f15d06666e15afd49e5d5417150.pdf#page=8'},
  '4340':{model:'DM-J4340-2EC',mm:57,depth:53.3,g:362,ratio:40,rated:9,peak:27,rpm:36,free:52,edition:'2024.03.14',
    manual:'https://doc.switch-science.com/media/files/60198374-4f15-47e7-87ff-dbc539d61d72.pdf#page=8'}
} as const

export {bracket} from './geometry.ts'
export const mounts=[
  {joint:0,sku:'8009',axis:'Z',offset:-34.85,face:1,note:'底部转台，参考底板下表面定位。'},
  {joint:1,sku:'8009',axis:'Y',offset:-4.5,face:-1,note:'肩部大圆座，按装配记录另列一台 8009。'},
  {joint:3,sku:'4340',axis:'Y',offset:11.2,face:-1,note:'前臂俯仰，按两侧安装面居中。'},
  {joint:4,sku:'4340',axis:'梁向',offset:0,face:1,note:'双板之间，从末端往回数第二台 4340。壳体固定在 J3，法兰带动腕座、J5 和整个末端绕前臂纵轴旋转。'},
  {joint:5,sku:'4340',axis:'Y',offset:0,face:-1,note:'靠近 M2006 的横向 4340。壳体随 J4，法兰带动末端俯仰。M2006 只计随动质量和惯量。'}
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
  rotor:0.000024796937,output:0.025392063,overV:85,underV:16,
  minC:-20,windingC:130,driverC:90,encoderBits:15,pollHz:10000,baudMbps:[6,4],
  guide:'https://support.unitree.com/home/en/Motor_IM6014%20Development%20Guide/about_IM6014',
  manual:'https://www.unitree.com/cn/IM6014/'
} as const
export const motorNames=['8009','8009','IM6014','4340','4340','4340'] as const
export const axes=motorNames.map(name=>name==='IM6014'?im6014:catalogue[name])

export type RotorMode='table'|'reflected'|'off'
export const imEquivalent={table:im6014.output,reflected:im6014.rotor*im6014.ratio**2,off:0} as const
