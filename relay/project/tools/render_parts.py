"""从 arm2 源网格重建零件组缩略图。用法见负载构建.md。"""
from pathlib import Path
import base64, json, math, sys
import numpy as np
from playwright.sync_api import sync_playwright

if len(sys.argv) not in (3,4):
    raise SystemExit("python tools/render_parts.py <arm2> <输出目录> [msedge|chromium]")
from cad_mass import each
engine=sys.argv[3] if len(sys.argv)==4 else 'msedge'
if engine not in ('msedge','chromium'):
    raise SystemExit('请选择 msedge 或 chromium。')
sheet=Path(sys.argv[2])
sheet.mkdir(exist_ok=True,parents=True)
datafile=Path(__file__).resolve().parents[1]/'assets/mass-groups.json'
groups=json.loads(datafile.read_text(encoding='utf8'))['groups']
ids=list(dict.fromkeys(g['thumb'] for g in groups))
options={'channel':engine} if engine=='msedge' else {}
# Render opaque solid parts with depth testing. Coordinates are local and in mm.
draw=r"""({data,id})=>{
 const c=document.createElement("canvas"); c.width=512;c.height=432;
 const gl=c.getContext("webgl2",{antialias:true,alpha:true,preserveDrawingBuffer:true})
 if(!gl) throw Error('需要 WebGL 2 才能重新渲染')
 const pg=gl.createProgram()
 const shader=(kind,src)=>{
   const s=gl.createShader(kind);gl.shaderSource(s,'#version 300 es\n'+src)
   gl.compileShader(s);if(!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));gl.attachShader(pg,s)
 }
 shader(gl.VERTEX_SHADER,'in vec3 p;out vec3 a;void main(){a=p; gl_Position=vec4(p.x*.84375,p.y,-p.z*.33,1.);}')
 shader(gl.FRAGMENT_SHADER,'precision highp float;in vec3 a;out vec4 color;void main(){vec3 n=normalize(cross(dFdx(a),dFdy(a)));float l=.20+.40*abs(n.z)+.30*max(0.,dot(n,normalize(vec3(-.55,.72,.55))));color=vec4(vec3(.08,.10,.15)+l*vec3(.85,.91,.98),1.);}')
 gl.linkProgram(pg);gl.useProgram(pg)
 const loc=gl.getAttribLocation(pg,'p');gl.enableVertexAttribArray(loc)
 const arr=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,arr,gl.STATIC_DRAW)
 gl.vertexAttribPointer(loc,3,gl.FLOAT,false,0,0);gl.viewport(0,0,c.width,c.height)
 gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
 gl.drawArrays(gl.TRIANGLES,0,arr.length/12)
 const t=document.createElement('canvas');t.width=198;t.height=168
 const ctx=t.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(c,0,0,198,168)
 const url=t.toDataURL('image/webp',.90)
 gl.getExtension("WEBGL_lose_context")?.loseContext()
 const d=document.createElement('div');d.innerHTML='<b>'+id+'</b><br><img src="'+url+'"/>';document.body.appendChild(d)
 return url.split(',')[1]
}"""
def project(a,i):
    yrot=-.48; xrot=.36
    if i in [50,51,52,53]:yrot=1.58
    if i in [56,72,73,74,75,76,83,84,100,111,112,113,115]:xrot=1.05
    dx,dy=math.sin(yrot),math.cos(yrot)
    c,s=math.cos(xrot),math.sin(xrot)
    v=a.reshape(-1,3)
    v=(v-v.mean(axis=0))@np.array([[dy,-dx*s,dx*c],[dx,dy*s,-dy*c],[0,c,s]])
    v-=(v.min(axis=0)+v.max(axis=0))/2
    v/=max(np.ptp(v[:,0])/2.24,np.ptp(v[:,1])/1.88)
    return base64.b64encode(v.astype('<f4').tobytes()).decode('ascii')
with sync_playwright() as pw:
    br=pw.chromium.launch(**options,args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=br.new_page(viewport={'width':1150,'height':780})
    page.context.set_offline(True)
    page.set_content('<style>body{display:grid;grid-template-columns:repeat(7,1fr);color:#283449;font:600 14px sans-serif}div{border:1px solid #dce5f2;padding:4px;background:#f4f8fe}img{width:100%}</style>')
    views={}
    for i,a,_,_ in each():
        if i in ids:
            views[i]=page.evaluate(draw,{'id':i,'data':project(a,i)})
    assert set(ids)==set(views)
    page.screenshot(path=str(sheet/'parts.png'),full_page=True)
    br.close()
    b=pw.chromium.launch(**options)
    page=b.new_page()
    page.context.set_offline(True)
    parts=[views[i] for i in ids]
    sprite=page.evaluate("""async parts=>{
      const s=document.createElement('canvas'),ctx=s.getContext('2d')
      s.width=132*6;s.height=112*Math.ceil(parts.length/6)
      ctx.imageSmoothingQuality='high'
      for(const [i,part] of parts.entries()){
        const a=new Image()
        a.src='data:image/webp;base64,'+part;await a.decode()
        ctx.drawImage(a,i%6*132,Math.floor(i/6)*112,132,112)
      }
      return s.toDataURL('image/webp',.85).split(',')[1]
    }""",parts)
    (sheet/'plates.webp').write_bytes(base64.b64decode(sprite))
    print('零件图',len(ids),'张，图集字节',len(base64.b64decode(sprite)))
    b.close()
