import {unzlibSync} from 'fflate'
import studioMap from './studio.bin?inline'
import * as T from 'three'
import {bus} from './engine.ts'
import {plainStage,type VisualMode} from './visualMode.ts'

import {floorZ} from './motors.ts'
const origin=new T.Vector3(0,floorZ,-39.7)

function ground(){
  const plane=new T.PlaneGeometry(3900,3900)
  const shader=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{gridOn:{value:1},dark:{value:0}},
    vertexShader:`varying vec2 coord;
    void main(){
      coord=position.xy;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader:`varying vec2 coord;
    uniform float gridOn;
    uniform float dark;
    float grid(vec2 p,float spacing){
      vec2 g=p/spacing;
      vec2 d=abs(fract(g-.5)-.5)/max(vec2(.0001),fwidth(g));
      return 1.-smoothstep(.05,.92,min(d.x,d.y));
    }
    float falloff(vec2 p,vec2 r){return exp(-dot(p/r,p/r));}
    void main(){
      vec2 p=coord;
      float a=grid(p,40.);
      float b=grid(p,200.);
      float fade=1.-smoothstep(.25,1.16,length((p-vec2(85.,-16.))/vec2(630.,480.)));
      float fine=1.-smoothstep(7.,21.,max(fwidth(p).x,fwidth(p).y));
      float g=(a*.111*fine+b*.086)*fade*gridOn*mix(1.,.56,dark);
      float rail=falloff((p+vec2(-12.,5.)),vec2(126.,56.))*.20;
      float base=falloff(p,vec2(54.,48.))*.55;
      float seal=(1.-smoothstep(37.,50.,length(p)))*.56;
      float occ=clamp(base+rail+seal,0.,.92);
      vec3 ink=mix(vec3(.31,.399,.48),vec3(.55,.62,.70),dark);
      vec3 shade=mix(vec3(.124,.152,.19),vec3(.016,.025,.035),dark);
      float alpha=occ+(1.-occ)*g;
      vec3 shadeRGB=mix(ink,shade,occ/max(alpha,.001));
      gl_FragColor=vec4(pow(shadeRGB,vec3(1.95))+.022,alpha);
    }`
  })
  const mesh=new T.Mesh(plane,shader)
  mesh.rotation.x=-Math.PI*.5
  mesh.position.copy(origin);mesh.position.y-=.37
  return mesh
}

// The stationary studio is prefiltered by tools/bake.py. Decode once per
// renderer. Moving joints still get per-pixel reflections, roughness and shadows.
export function studio(){
  const raw=atob(studioMap.slice(studioMap.indexOf(',')+1))
  const packed=new Uint8Array(raw.length)
  for(let k=0;k<raw.length;k++)packed[k]=raw.charCodeAt(k)
  const bytes=unzlibSync(packed)
  const w=336,h=256
  if(bytes.length!==w*h*6)throw Error('Invalid studio map')
  const rgb=new Uint16Array(bytes.buffer,bytes.byteOffset,w*h*3)
  const rgba=new Uint16Array(w*h*4)
  for(let p=0,q=0;p<rgb.length;p+=3,q+=4){
    rgba[q]=rgb[p];rgba[q+1]=rgb[p+1];rgba[q+2]=rgb[p+2];rgba[q+3]=0x3c00
  }
  const tex=new T.DataTexture(rgba,w,h,T.RGBAFormat,T.HalfFloatType)
  tex.mapping=T.CubeUVReflectionMapping
  tex.minFilter=tex.magFilter=T.LinearFilter
  tex.colorSpace=T.LinearSRGBColorSpace
  tex.needsUpdate=true
  return tex
}

export function useGPU(canvas:HTMLCanvasElement,context:WebGL2RenderingContext,scene:T.Scene,camera:T.OrthographicCamera){
  const renderer=new T.WebGLRenderer({canvas,context,alpha:true,antialias:false,depth:false,powerPreference:'high-performance'})
  // Resolve the geometry in one bounded multisample target. Avoid allocating
  // a second antialiased depth buffer for the transparent browser compositor.
  const target=new T.WebGLRenderTarget(1,1,{samples:Math.min(2,renderer.capabilities.maxSamples),
    depthBuffer:true,stencilBuffer:false,resolveDepthBuffer:false,resolveStencilBuffer:false})
  const display=new T.Scene()
  const flat=new T.OrthographicCamera(-1,1,1,-1,0,1)
  const resolve=new T.ShaderMaterial({
    uniforms:{source:{value:target.texture},contour:{value:new T.Vector3()}},
    depthTest:false,depthWrite:false,blending:T.NoBlending,
    vertexShader:`varying vec2 tex;
      void main(){tex=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`varying vec2 tex;
      uniform sampler2D source;
      uniform vec3 contour;
      void main(){
        vec4 fg=texture2D(source,tex);
        gl_FragColor=vec4(fg.rgb/max(.003,fg.a),fg.a);
        if(contour.x>0. && fg.a>0.){
          vec2 u=vec2(contour.x,0.), v=vec2(0.,contour.y);
          float adjacent=min(min(texture2D(source,tex+u).a,texture2D(source,tex-u).a),
                             min(texture2D(source,tex+v).a,texture2D(source,tex-v).a));
          vec3 ink=mix(vec3(.013,.028,.066),vec3(.32,.58,.81),contour.z);
          gl_FragColor.rgb=mix(gl_FragColor.rgb,ink,smoothstep(.1,.92,fg.a-adjacent));
        }
        gl_FragColor.rgb*=toneMappingExposure;
        #include <colorspace_fragment>
        gl_FragColor.rgb*=fg.a;
      }`
  })
  const square=new T.Mesh(new T.PlaneGeometry(2,2),resolve)
  square.frustumCulled=false
  display.add(square)
  renderer.toneMapping=T.NeutralToneMapping
  renderer.toneMappingExposure=.95
  renderer.setClearColor(0x000000,0)
  renderer.shadowMap.enabled=true
  // 光源及投影范围固定，纯镜头变化复用上一次的深度图。
  renderer.shadowMap.autoUpdate=false
  renderer.shadowMap.needsUpdate=true
  renderer.shadowMap.type=T.PCFShadowMap
  const lighting=studio()
  scene.environment=lighting
  scene.environmentIntensity=.66
  const floor=ground()
  floor.renderOrder=-3
  scene.add(floor)
  const shadow=new T.Mesh(new T.PlaneGeometry(1720,1720),new T.ShadowMaterial({color:0x1a2839,opacity:.18,depthWrite:false}))
  shadow.receiveShadow=true;shadow.position.copy(origin);shadow.position.y-=.21
  shadow.rotation.x=-Math.PI/2;shadow.renderOrder=-2
  scene.add(shadow)
  const key = new T.DirectionalLight(0xfff8f0,1.7)
  key.position.set(-255,1220,60);key.castShadow=true
  key.shadow.mapSize.set(1024,1024)
  key.shadow.normalBias=.44;key.shadow.bias=-.00032;key.shadow.radius=11
  key.target.position.set(120,95,-42)
  Object.assign(key.shadow.camera,{left:-475,right:475,top:475,bottom:-475,near:30,far:2100})
  key.shadow.camera.updateProjectionMatrix()
  const rim=new T.DirectionalLight(0xe7f1ff,2.05)
  rim.position.set(330,270,-520)
  const fill=new T.DirectionalLight(0xfff9f2,.56)
  fill.position.set(320,150,410)
  scene.add(key,key.target,rim,fill,new T.HemisphereLight(0xe3edff,0xb2bed3,.34))
  // 在第一次真正提交前批量链接材质，避免边画边等待每种材质的编译日志。
  // 轮询由视口现有的动画帧驱动，切页后没有额外计时器或悬空的材质回调。
  let parallel=context.getExtension('KHR_parallel_shader_compile')
  let warming=false,prepared=false,startedAt=0
  const ready=(now:number)=>{
    if(prepared||!parallel)return true
    if(!warming){
      warming=true;startedAt=now
      // 颜色空间和着色器由当前渲染目标决定，必须与 draw 顺序相同。
      renderer.setRenderTarget(target)
      try{renderer.compile(scene,camera)}finally{renderer.setRenderTarget(null)}
      renderer.compile(display,flat)
    }
    const ext=parallel
    const pending=renderer.info.programs?.some(p=>p.program&&
      !context.getProgramParameter(p.program as WebGLProgram,ext.COMPLETION_STATUS_KHR))
    if(pending&&now-startedAt<4000)return false
    prepared=true
    return true
  }
  const rebuild=()=>{
    parallel=context.getExtension('KHR_parallel_shader_compile')
    warming=prepared=false
    lighting.needsUpdate=true
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap
    renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true
  }
  canvas.addEventListener('webglcontextrestored',rebuild)
  return {
    ready,
    resize:(w:number,h:number,ratio:number)=>{
      const size=renderer.getSize(new T.Vector2())
      if(size.x!==w||size.y!==h||renderer.getPixelRatio()!==ratio){
        renderer.setDrawingBufferSize(w,h,ratio)
        target.setSize(canvas.width,canvas.height)
      }
    },
    draw:(showGrid:boolean,base:boolean,shadowChanged=true,mode:VisualMode='realistic')=>{
      if(shadowChanged)renderer.shadowMap.needsUpdate=true
      const night=bus.prefs.dark
      renderer.toneMappingExposure=night?1.04:.945
      scene.environmentIntensity=night?.93:.755
      rim.intensity=night?2.74:2.35
      fill.intensity=night?.52:.49
      floor.position.y=(base?floorZ:-65)-.37
      shadow.position.y=(base?floorZ:-65)-.21
      floor.material.uniforms.gridOn.value=showGrid?1:0
      floor.material.uniforms.dark.value=bus.prefs.dark?1:0
      shadow.material.color.setHex(bus.prefs.dark?0x080c14:0x1a2839)
      shadow.material.opacity=bus.prefs.dark?.24:.124
      const outline=resolve.uniforms.contour.value
      if(mode==='engineering')outline.set(1/target.width,1/target.height,night?1:0)
      else outline.set(0,0,0)
      floor.visible=shadow.visible=!plainStage(mode)
      renderer.setRenderTarget(target)
      try{renderer.render(scene,camera)}finally{
        floor.visible=shadow.visible=true
        renderer.setRenderTarget(null)
      }
      renderer.render(display,flat)
    },
    dispose:()=>{
      canvas.removeEventListener('webglcontextrestored',rebuild)
      for(const obj of [floor,shadow]){obj.geometry.dispose();obj.material.dispose()}
      target.dispose();resolve.dispose();square.geometry.dispose()
      key.shadow.dispose()
      lighting.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    }
  }
}
