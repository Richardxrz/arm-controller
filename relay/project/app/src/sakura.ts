import * as T from 'three'

// A cosmetic shell. All dimensions are in the joint-local millimetre frames.
// It is kept separate from the CAD meshes and the offline mass model.
const petal=0xf3a0b3, blossom=0xf5c3ce,rose=0xc85476,berry=0x854357,
  candy=0xe58ca1,pearl=0xfff5f6,snow=0xfffaff,shade=0xc8c6cb,ink=0x34323a,
  plum=0x625861,alloy=0x91879e,gold=0xcca277,lamp=0x94cccd
const pi=Math.PI,tau=2*pi
type Point=[number,number]
const rotX=(t:number)=>new T.Matrix4().makeRotationX(t)
const rotY=(t:number)=>new T.Matrix4().makeRotationY(t)
const rotZ=(t:number)=>new T.Matrix4().makeRotationZ(t)
const move=(x:number,y:number,z:number)=>new T.Matrix4().makeTranslation(x,y,z)
const unit=new T.Matrix4()
class Batch {
  // One indexed surface per moving link. Paint is per vertex, so the tiny
  // machining details don't create hundreds of new draw calls.
  private pos:number[]=[]
  private col:number[]=[]
  private nor:number[]=[]
  private tris:number[]=[]
  base=new T.Matrix4()
  add(g:T.BufferGeometry,color:number,matrix=unit){
    g.applyMatrix4(new T.Matrix4().multiplyMatrices(this.base,matrix))
    const {position:p,normal:n}=g.attributes
    const offset=this.pos.length/3,c=new T.Color(color)
    for(let i=0;i<p.count;i++){
      this.pos.push(p.getX(i),p.getY(i),p.getZ(i))
      this.nor.push(n.getX(i),n.getY(i),n.getZ(i))
      this.col.push(c.r*255,c.g*255,c.b*255)
    }
    if(g.index)for(const idx of g.index.array)this.tris.push(offset+idx)
    else for(let i=0;i<p.count;i++)this.tris.push(offset+i)
    g.dispose()
  }
  place(matrix:T.Matrix4,task:()=>void){
    const old=this.base
    this.base=new T.Matrix4().multiplyMatrices(old,matrix)
    task()
    this.base=old
  }
  build(){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(this.pos,3))
    g.setAttribute('normal',new T.Float32BufferAttribute(this.nor,3))
    g.setAttribute('color',new T.Uint8BufferAttribute(this.col.map(Math.round),3,true))
    g.setIndex(this.tris)
    g.addGroup(0,this.tris.length,4)
    return g
  }
  // Cross-sections are defined in the local XZ plane, with a small flat bevel.
  plate(rgb:number,profile:Point[],y:number,depth:number,chamfer=0){
    const path=new T.Shape(profile.map(([x,z])=>new T.Vector2(x,z)))
    const g=new T.ExtrudeGeometry(path,{depth,steps:1,bevelEnabled:chamfer>0,bevelSize:chamfer,bevelThickness:chamfer,bevelSegments:chamfer>2?3:1,curveSegments:3})
    this.add(g,rgb,move(0,y+depth*.5,0).multiply(rotX(pi/2)))
  }
  block(rgb:number,x:number,y:number,z:number,w:number,d:number,h:number){
    this.add(new T.BoxGeometry(w,d,h),rgb,move(x,y,z))
  }
  disc(rgb:number,r:number,a:number,b:number,top=r,n=48){
    this.add(new T.CylinderGeometry(top,r,b-a,n),rgb,move(0,(a+b)*.5,0))
  }
  arc(rgb:number,r:number,width:number,y:number,t:number,len:number){
    const n=Math.max(3,Math.ceil(len*8))
    this.add(new T.RingGeometry(r-width,r,n,1,t,len),rgb,move(0,y,0).multiply(rotX(pi/2)))
  }
  stud(rgb:number,x:number,y:number,z:number,r:number){
    this.add(new T.CylinderGeometry(r*.86,r,1.2,6),rgb,move(x,y,z))
  }
}

// Five cut petals and a small brass centre. Actual geometry, no decals in screen space.
function crest(b:Batch,r:number,y:number,rgb:number){
  const petalShape:Point[]=[[0,.09],[-.22,.39],[-.29,.69],[-.17,.93],[-.065,.98],[0,.84],[.08,.98],[.24,.85],[.29,.63],[.2,.36]]
  for(let j=0;j<5;j++){
    b.place(rotY(tau*j/5),()=>b.plate(rgb,petalShape.map(([x,z])=>[x*r,z*r]),y,.58))
  }
  b.disc(gold,r*.128,y-.48,y+.6,r*.15,10)
}

function pivot(b:Batch,r:number,half:number,style:'flower'|'band'|'lens',pink:boolean){
  b.disc(ink,r*.92,-half,half)
  const tint=pink?petal:pearl
  for(const side of [-1,1]){
    b.place(rotX(side<0?pi:0),()=>{
      b.disc(plum,r*.94,half-9,half-6)
      b.disc(rose,r*.97,half-6,half-3)
      b.disc(tint,r*1.025,half-3,half+2)
      b.disc(tint,r*1.025,half+2,half+6,r*.935)
      b.disc(pink?berry:shade,r*.83,half+6,half+7.1)
      b.disc(ink,r*.77,half+7.1,half+8.4)
      b.disc(alloy,r*.705,half+8.4,half+9.3,r*.66)
      b.disc(plum,r*.66,half+9.3,half+10)
      for(let k=0;k<3;k++)b.arc(k===1?gold:pearl,.75*r,.025*r,half+8.51,k*tau/3+.26,1.14)
      if(style==='flower'){
        b.disc(rose,r*.61,half+9.95,half+12,r*.58)
        b.disc(candy,r*.575,half+12,half+13,r*.53)
        crest(b,r*.412,half+13.4,snow)
      }else{
        const lens=style==='lens'
        b.disc(lens?petal:pearl,r*.58,half+10,half+12.5,r*.515)
        b.disc(lens?berry:rose,r*.41,half+12.5,half+13.4)
        b.disc(ink,r*.35,half+13.4,half+14,r*.31)
        b.disc(lens?lamp:gold,r*.235,half+14,half+14.6,r*.2)
        b.disc(lens?snow:pearl,r*.115,half+14.6,half+14.8,r*.104,12)
      }
      for(let j=0;j<6;j++){
        const t=tau*j/6+.22
        b.stud(pink?berry:alloy,Math.sin(t)*r*.895,half+6.16,Math.cos(t)*r*.895,Math.min(2,r*.037))
      }
    })
  }
}

// Segmented inset '06' stencil in the side guard's local plane.
function number06(b:Batch,x:number,y:number,z:number,h:number,color:number){
  const w=.545*h,s=h*.105,d=.45
  for(let digit=0;digit<2;digit++){
    const mid=x+(digit?1:-1)*w*.68
    for(const j of [-1,0,1])if(digit||j!==0)b.block(color,mid,y,z+j*h*.5,w-s,d,s)
    for(const j of [-1,1])for(const k of [-1,1]){
      if(digit&&k===1&&j===1)continue
      b.block(color,mid+j*(w-s)*.5,y,z+k*h*.25,s,d,h*.46)
    }
  }
}

// Profiles use real joint spacing, shrinking the distal section on each link.
function link(b:Batch,target:T.Vector3,w:number,d:number,index:number){
  const length=target.length(),n=target.clone().normalize()
  const x=new T.Vector3(0,1,0).cross(n).normalize()
  const side=n.clone().cross(x)
  const basis=new T.Matrix4().makeBasis(x,side,n)
  const panel=(color:number,pts:Point[],where:number,thick:number,bevel=0)=>{
    b.plate(color,pts.map(([a,t])=>[a*w,t*length]),where,thick,bevel)
  }
  b.place(basis,()=>{
    const t=index===1?.81:.78
    // Structural spine, rubber isolation breaks and two chamfered armour pieces.
    panel(ink,[[-.78,.03],[-.82,.22],[-.53,.86],[-.46,.967],[.45,.967],[.53,.84],[.81,.18],[.76,.03]],0,d*1.45,3)
    panel(index===2?pearl:blossom,[[-.94,.15],[-1,.25],[-.84,.45],[-.63,.79],[-.46,.84],[.52,.84],[.75,.78],[1,.31],[1,.2],[.62,.13]],0,d*1.62,3.5)
    panel(index===2?candy:pearl,[[-.71,.72],[-.74,.84],[-.56,.925],[.59,.925],[.69,.86],[.66,.764],[.19,.705]],0,d*1.79,2.2)
    // A black exterior rib is visible when the camera swings past the sides.
    for(const sign of [-1,1]){
      b.place(rotZ(sign<0?pi:0),()=>{
        panel(plum,[[-.84,.195],[-.79,.37],[-.53,.69],[.29,.78],[.55,.75],[.84,.244],[.5,.173]],-d*.87,4.5,1.5)
        panel(index===2?pearl:candy,[[-.99,.203],[-1,.31],[-.72,.646],[-.37,.716],[.23,.74],[.68,.682],[.93,.28],[.53,.195]],-d*.986,5,2.05)
        panel(index===2?blossom:petal,[[-.93,.20],[-.98,.26],[-.67,.58],[-.29,.658],[.38,.657],[.705,.36],[.73,.228]],-d*1.07,2.75,1.3)
        panel(pearl,[[-.925,.265],[-.68,.306],[-.34,.54],[-.34,.653],[-.65,.592],[-.91,.36]],-d*1.147,1.4,.6)
        panel(rose,[[.28,.64],[.6,.59],[.845,.326],[.71,.28],[.54,.482]],-d*1.145,1.35,.38)
        panel(ink,[[-.51,.706],[.13,.747],[.48,.721],[.43,.681],[-.23,.661]],-d*1.096,1.3,.45)
        panel(lamp,[[-.38,.699],[-.012,.72],[.145,.716],[.11,.702],[-.34,.684]],-d*1.132,1)
        if(index===1){
          number06(b,w*.045,-d*1.16,length*.475,w*.64,snow)
          for(let k=0;k<3;k++){
            const z=.258+k*.026
            panel(berry,[[-.45,z],[.26,z+.023],[.387,z+.041],[-.34,z+.018]],-d*1.156,1.35,.12)
          }
        }else{
          for(let k=0;k<3;k++){
            const z=.31+k*.058
            panel(k===0?gold:rose,[[-.36,z],[.34,z+.06],[.45,z+.103],[-.24,z+.043]],-d*1.16,1.1,.23)
          }
        }
        for(const [px,pz] of [[-.54,.26],[.42,.25],[.19,.604]]){
          b.stud(alloy,px*w,-d*1.158,pz*length,1.55)
        }
      })
    }
    // Ridge and three louvres across the narrow top surface.
    for(let i=0;i<3;i++){
      const h=length*(.47+i*.034)
      b.block(berry,w*(.89-i*.02),0,h,2.2,d*1.47,length*.014)
    }
    b.block(rose,.53*w,0,t*length,w*.32,d*1.76,2.8)
  })
}

// Bottom unit and wrist shells are turned about local Z.
function pedestal(b:Batch){
  b.place(rotX(pi/2),()=>{
    b.disc(ink,69,-65.7,-61.9,72)
    b.disc(shade,72,-61.9,-58.5,73)
    b.disc(pearl,73,-58.5,-53.5,71)
    b.disc(candy,71,-53.5,-49.5,66)
    b.disc(rose,65.8,-49.5,-46,64)
    b.disc(ink,61,-46,-36)
    b.disc(lamp,61.5,-42,-40.4)
    b.disc(alloy,58,-36,-33.5)
    b.disc(pearl,61,-33.5,-16,56)
    b.disc(blossom,56,-16,-11.4,55)
    b.disc(berry,54,-11.4,-8.2)
    b.disc(ink,51,-8.2,-4)
    b.disc(gold,51.25,-7.8,-6.45)
    b.disc(pearl,52,-4,0,51)
    for(let j=0;j<12;j++){
      b.place(rotY(j*tau/12),()=>{
        const mark=j%3===0
        b.block(mark?ink:candy,0,-26.6,58.4,mark?15:2.4,mark?7:9,3.8)
        if(mark)b.block(lamp,0,-26.6,60.6,10.5,2.4,1.7)
      })
    }
  })
}
function shoulder(b:Batch){
  b.place(rotX(pi/2),()=>{
    b.disc(rose,51,0,4,54)
    b.disc(blossom,54,4,12.6)
    b.disc(petal,54,12.6,22,47)
    b.disc(ink,46,22,31)
    b.disc(alloy,43,31,46,36)
  })
  for(const s of [-1,1])b.place(rotZ(s<0?pi:0),()=>{
    b.plate(pearl,[[-32,6],[-46,29],[-44,61],[-22,89],[17,91],[43,61],[42,22],[25,7]],-43,11,3)
    b.plate(candy,[[-30,8],[-44,28],[-43,56],[-31,59],[-17,20],[15,8]],-49,3,.8)
    b.plate(gold,[[14,14],[28,19],[33,29],[22,25]],-49,2,.6)
  })
}
// Cosmetic rotating trim only, with the end face and coupling left open.
function terminal(b:Batch){
  b.place(rotX(pi/2),()=>{
    b.disc(ink,27.5,-14,-11)
    b.disc(rose,28,-11,-7)
    b.disc(pearl,28.5,-7,-4,27)
    b.disc(gold,26.9,-4,-3)
    for(let i=0;i<8;i++){
      b.place(rotY(i*Math.PI/4),()=>b.block(ink,0,-8.4,28.1,4,1.4,.5))
    }
  })
}

function paint(){
  // Studio enamel with a soft specular shoulder. The same studio, key light
  // and shadows as the engineering view, with no cel-shaded illumination.
  const mat=new T.MeshStandardMaterial({color:0xffffff,metalness:.30,roughness:.245,
    vertexColors:true,side:T.DoubleSide})
  mat.customProgramCacheKey=()=> 'rose-enamel-v2'
  mat.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 n=normalize(normal);
      float edge=pow(1.-clamp(n.z,0.,1.),4.2);
      vec3 ray=reflect(-normalize(vec3(vViewPosition.xy*.001,1.)),n);
      float strip=1.-smoothstep(.025,.26,abs(dot(ray.xy,vec2(.8,.6))-.13));
      float fill=clamp(.94-vViewPosition.y*.0013,.62,1.23);
      vec3 paint=diffuseColor.rgb;
      float metal=1.-smoothstep(.07,.34,paint.g);
      outgoingLight=outgoingLight*fill*(.79+.12*metal)+paint*.062;
      outgoingLight+=vec3(.13,.157,.179)*edge+strip*.075*vec3(1.,.94,.88)*smoothstep(-.32,.6,ray.z);
      vec3 over=max(vec3(0.),outgoingLight-.50);
      outgoingLight=min(outgoingLight,vec3(.50))+.485*over/(over+vec3(.485));
      #include <opaque_fragment>
    `)
  }
  return mat
}

export function addShell(frame:T.Group,pivots:T.Group[],parts:T.Mesh[],materials:T.MeshStandardMaterial[],offsets:number[][]){
  materials.push(paint())
  const add=(name:string,id:number,parent:T.Group,build:(b:Batch)=>void)=>{
    const b=new Batch()
    build(b)
    const mesh=new T.Mesh(b.build(),materials)
    mesh.name=name
    mesh.userData.shell=id
    mesh.receiveShadow=true;mesh.castShadow=true
    parent.add(mesh);parts.push(mesh)
    return mesh
  }
  add('Sakura_Base',0,frame,pedestal).position.copy(pivots[0].position)
  add('Sakura_J0',0,pivots[0],shoulder)
  for(let i=1;i<=3;i++){
    add('Sakura_J'+i,i,pivots[i],b=>{
      if(i<3)link(b,new T.Vector3().fromArray(offsets[i+1]),[0,43,31,23][i],[0,33,25,20][i],i)
      pivot(b,[0,53,44,32][i],[0,51,39,31][i],i===1?'flower':i===2?'band':'lens',i!==1)
    })
  }
  add('Sakura_J5',5,pivots[5],b=>{
    b.place(rotX(pi/2),()=>{
      b.disc(plum,26,-56,-23)
      b.disc(pearl,30,-50,-36,30)
      b.disc(candy,28,-36,-19,26)
      b.disc(gold,28.3,-35,-32.6)
    })
    pivot(b,30,26,'flower',false)
  })
  add('Sakura_Port',5,pivots[5],terminal).position.set(0,2.5,-56.5)
  for(const p of parts)if(p.userData.shell!==undefined)p.visible=false
}
