import type {Mesh,MeshStandardMaterial} from 'three'

export const visualModes=['realistic','engineering','xray','wireframe'] as const
export type VisualMode=typeof visualModes[number]
export const visualNames:Record<VisualMode,string>={
  realistic:'写实',engineering:'工程',xray:'透视',wireframe:'线框'
}
export const visualInfo:Record<VisualMode,string>={
  realistic:'原始皮肤、光照与反射',
  engineering:'纯色背景、轮廓与 J5 坐标',
  xray:'半透明外壳，观察可见内部件',
  wireframe:'显示三角网格，放大检查细节'
}
export function resolveVisualMode(request:unknown,workbench:boolean):VisualMode{
  return workbench?visualModes.find(key=>key===request)??'realistic':'realistic'
}
export const plainStage=(mode:VisualMode)=>mode==='engineering'||mode==='wireframe'
export const showCoords=(mode:VisualMode,preference:boolean)=>preference||mode==='engineering'

// The first four slots are the assembly finishes. Slot four is the dedicated
// cosmetic shell, including when reserved before its first display.
const outer=(i:number)=>i===0||i===2||i===4
const day=[0x94a9bb,0x34495b,0x477a97,0x526272,0x819aaa,0x6b8293]
const night=[0xbdcfde,0x64839b,0x6ea9c5,0xadbdce,0x99acbe,0x91aabf]
function finish(copy:MeshStandardMaterial,i:number,mode:VisualMode,dark:boolean){
  const wire=mode==='wireframe',glass=mode==='xray'
  copy.wireframe=wire
  copy.transparent=glass
  copy.depthWrite=!glass
  copy.opacity=glass?(i===4?.13:.19):1
  copy.vertexColors=!wire&&!glass&&i<4
  copy.roughness=glass?.44:.81
  copy.metalness=glass?.06:0
  copy.envMapIntensity=glass?.65:.26
  if(glass)copy.color.setHex(dark?0x81bfd3:0x6ca0bb)
  else if(wire)copy.color.setHex(dark?(i===1?0x86bed5:0xadcce1):(i===1?0x435d78:0x2d5573))
  else copy.color.setHex((dark?night:day)[i]??(dark?0x91aabf:0x6b8293))
  copy.emissive.copy(copy.color)
  copy.emissiveIntensity=wire?(dark?.49:.1):.046
}

type Target={part:Mesh;visible:boolean}
type Materials=MeshStandardMaterial[]

// A view-local palette. The original materials and mesh buffers are never
// edited. Hidden motor choices still take priority over the inspection lens.
export class VisualPass{
  private readonly variants=new Map<VisualMode,Map<MeshStandardMaterial,MeshStandardMaterial>>()
  private readonly targets:Target[]=[]
  private original:Materials=[]
  private alternate:Materials=[]

  prepare(parts:readonly Mesh[],materials:Materials,mode:VisualMode,dark:boolean,cosmetic:boolean,hidden:number){
    this.targets.length=0
    this.original=materials
    if(mode==='realistic'){this.alternate=materials;return}
    let variants=this.variants.get(mode)
    if(!variants){variants=new Map();this.variants.set(mode,variants)}
    const cache=variants
    this.alternate=materials.map((source,i)=>{
      if(mode==='xray'&&!outer(i))return source
      let copy=cache.get(source)
      if(!copy){
        // The technical views deliberately omit the photographic finish's
        // custom shader, especially the simulated glass opacity and glare.
        copy=source.clone()
        cache.set(source,copy)
      }
      finish(copy,i,mode,dark)
      return copy
    })
    for(const part of parts){
      if(part.material!==materials)continue
      const drive=part.userData.drive
      const reveal=mode==='xray'&&cosmetic&&!part.userData.attachment&&Number.isInteger(drive)&&
        drive>=0&&drive<6&&!(hidden&(1<<drive))
      if(part.visible||reveal)this.targets.push({part,visible:part.visible})
    }
  }

  draw(render:(materials:Materials)=>void){
    try{
      for(const {part} of this.targets){
        part.material=this.alternate
        part.visible=true
      }
      render(this.alternate)
    }finally{
      for(const {part,visible} of this.targets){
        part.material=this.original
        part.visible=visible
      }
    }
  }

  dispose(){
    this.targets.length=0
    for(const cache of this.variants.values())for(const material of cache.values())material.dispose()
    this.variants.clear()
    this.original=[];this.alternate=[]
  }
}

// CPU rendering uses the projected barycentric gradients. The line width
// therefore stays close to one raster pixel as the camera zooms in and out.
export function edgeWidth(dx:number,dy:number){
  return .57*Math.sqrt(dx*dx+dy*dy)
}

// Dark or light ink on the occupied side of the silhouette, matching the
// WebGL resolve pass. An empty pixel and its alpha stay fully transparent.
export function outlinePixels(pixels:Uint32Array,width:number,height:number,dark:boolean){
  const ink=dark?0xffedcb9a:0xff482f1e
  for(let y=1;y<height-1;y++){
    for(let i=y*width+1,end=i+width-2;i<end;i++){
      if(pixels[i]&&(!pixels[i-1]||!pixels[i+1]||!pixels[i-width]||!pixels[i+width]))pixels[i]=ink
    }
  }
}
