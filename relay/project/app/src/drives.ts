import * as T from 'three'
import {bracket,catalogue,mounts,type Drive} from './motors.ts'

// A revolved, chamfered casing, gasket, flange and socket caps. Each rigid
// component uses one indexed mesh. Dimensions bound the complete assembly.
// Rings and fasteners are schematic, never a mounting template.
function shell(m:Drive,shaft:boolean){
  const spec=catalogue[m.sku],r=spec.mm/2,h=spec.depth/2
  const v:number[]=[],n:number[]=[],c:number[]=[],ix:number[]=[]
  function ring(r1:number,y1:number,r2:number,y2:number,value:number,segments=48,cx=0,cz=0){
    const base=v.length/3
    const length=Math.hypot(y2-y1,r2-r1)
    const radial=(y2-y1)/length,vertical=(r1-r2)/length
    for(let i=0;i<=segments;i++){
      const theta=i*Math.PI*2/segments,x=Math.sin(theta),z=Math.cos(theta)
      v.push(cx+r1*x,y1,cz+r1*z,cx+r2*x,y2,cz+r2*z)
      n.push(x*radial,vertical,z*radial,x*radial,vertical,z*radial)
      c.push(value,value,value,value,value,value)
      const a=base+2*i
      if(i<segments){
        if(r1>0)ix.push(a,a+2,a+1)
        if(r2>0)ix.push(a+1,a+2,a+3)
      }
    }
  }
  // Radius fractions, absolute axial positions and incoming surface brightness.
  function profile(rows:number[][]){
    for(let i=1;i<rows.length;i++){
      const [a,b]=rows[i-1],[d,e,f]=rows[i]
      ring(a*r,b,d*r,e,f)
    }
  }
  if(!shaft){
    profile([[0,-h],[.37,-h,128],[.4,-h+.65,240],[.57,-h+.65,83],[.59,-h+.12,210],
      [.92,-h+.12,164],[.976,-h+1.65,242],[.976,-h+5.6,197],[.956,-h+6.1,80],
      [.956,-h+7.1,70],[1,-h+7.85,234],[1,-h+10,218],[.984,-h+10.5,132],[.984,-h+11.2,105],
      [1,-h+11.9,248],[1,h-16.6,213],[.985,h-16.2,140],[.985,h-15.4,92],[1,h-14.9,236],
      [1,h-13.7,222],[.984,h-13.2,113],
      [.984,h-12.3,58],[1,h-11.7,249],[1,h-6.2,217],[.962,h-4.9,244],
      [.69,h-4.9,169],[.68,h-5.2,72],[0,h-5.2,114]])
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4,x=.78*r*Math.sin(a),z=.78*r*Math.cos(a)
      ring(0,-h+.03,.032*r,-h+.03,36,6,x,z)
      ring(.032*r,-h+.03,.052*r,-h+.03,232,8,x,z)
    }
  }else{
    profile([[0,h-5.35],[.642,h-5.35,104],[.642,h-1.6,155],[.59,h-.45,247],
      [.33,h-.45,194],[.3,h,233],[.16,h,159],[.16,h-2.4,66],[0,h-2.4,48]])
    for(let i=0;i<6;i++){
      const a=i*Math.PI/3,x=.47*r*Math.sin(a),z=.47*r*Math.cos(a)
      ring(.059*r,h-.37,0,h-.37,52,8,x,z)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(v,3))
  g.setAttribute('normal',new T.Float32BufferAttribute(n,3))
  g.setAttribute('color',new T.Uint8BufferAttribute(c,3,true))
  g.setIndex(ix)
  g.addGroup(0,ix.length,shaft?3:1)
  return g
}

export function addDrives(pivots:T.Group[],parts:T.Mesh[],materials:T.Material[]){
  for(const m of mounts){
    const p=pivots[m.joint],z=m.axis==='Z'
    for(const shaft of [false,true]){
      const piece=new T.Mesh(shell(m,shaft),materials)
      piece.userData.drive=m.joint
      piece.name='J'+m.joint+'-'+m.sku+(shaft?'-flange':'-case')
      piece.rotation.x=(z?Math.PI/2:0)+(m.face<0?Math.PI:0)
      if(z)piece.position.z=m.offset
      else piece.position.y=m.offset
      if(m.joint===5){
        // Both surfaces follow the two support plates. Transmission ratio
        // and direction are unconfirmed, so no fabricated shaft motion.
        piece.position.fromArray(bracket.center)
        piece.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),new T.Vector3().fromArray(bracket.direction))
        pivots[3].add(piece)
      }else if(shaft)p.add(piece)
      else{
        piece.position.add(p.position)
        p.parent!.add(piece)
      }
      piece.castShadow=piece.receiveShadow=true
      parts.push(piece)
    }
  }
}
