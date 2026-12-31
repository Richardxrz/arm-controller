// 体验示例只保存当前控件位置。没有设备槽位、时钟、缓存或导出接口。
export type Stick={x:number;y:number}
export const centered:Stick={x:0,y:0}
export function stickAt(x:number,y:number):Stick{
  if(!Number.isFinite(x)||!Number.isFinite(y))return centered
  const radius=Math.max(1,Math.hypot(x,y))
  return {x:x/radius,y:y/radius}
}
const step=(value:number,direction:number)=>Math.round((value+direction*.1)*100)/100
export function nudge(stick:Stick,key:string){
  const {x,y}=stick
  switch(key){
    case 'ArrowUp':return stickAt(x,step(y,-1))
    case 'ArrowDown':return stickAt(x,step(y,1))
    case 'ArrowLeft':return stickAt(step(x,-1),y)
    case 'ArrowRight':return stickAt(step(x,1),y)
    case 'Home':return centered
    default:return null
  }
}
