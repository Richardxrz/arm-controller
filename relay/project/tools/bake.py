"""Bake the studio's linear HDR CubeUV lookup with the project's own Three.js.
Requires npm dependencies and Playwright (WebKit). No network or external image."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import base64,zlib,subprocess,struct,sys,hashlib,math
here=Path(__file__).resolve().parent
app=here.parent/'app'
out=Path(sys.argv[1]) if len(sys.argv)>1 else app/'src/studio.bin'
code="""import * as T from 'three'
import {studio} from '../tools/studio-source.ts'
const canvas=document.createElement('canvas')
const renderer=new T.WebGLRenderer({canvas,alpha:true,depth:false,antialias:false})
const map=studio(renderer)
const gl=renderer.getContext()
const {width:w,height:h}=map
if(w!==336||h!==256)throw Error('Unexpected CubeUV layout')
renderer.setRenderTarget(map)
const raw=new Float32Array(4*w*h)
gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,raw)
if(gl.getError()!==gl.NO_ERROR)throw Error('Unable to read HDR light map')
const dst=new Uint16Array(3*w*h)
for(let j=0;j<w*h;j++)for(let k=0;k<3;k++)dst[j*3+k]=T.DataUtils.toHalfFloat(raw[j*4+k])
const bytes=new Uint8Array(dst.buffer)
let value=''
for(let j=0;j<bytes.length;j+=4096)value+=String.fromCharCode(...bytes.subarray(j,j+4096))
window.encoded=btoa(value)
map.dispose()
renderer.dispose()
"""
task="""const {buildSync}=require('esbuild')
const result=buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'ts',resolveDir:process.cwd()},bundle:true,write:false,format:'iife',platform:'browser',target:'es2022',minify:true})
process.stdout.write(result.outputFiles[0].contents)"""
js=subprocess.run(['node','-e',task],cwd=app,input=code.encode(),stdout=subprocess.PIPE,check=True).stdout.decode()
with sync_playwright() as p:
    b=p.webkit.launch(headless=True)
    ctx=b.new_context();ctx.set_offline(True)
    page=ctx.new_page()
    encoded=page.evaluate('()=>{'+js+';return window.encoded}')
    ctx.close();b.close()
buf=base64.b64decode(encoded)
assert len(buf)==336*256*3*2
hdr=struct.unpack('<%de'%(len(buf)//2),buf)
assert 3<max(hdr)<12 and min(hdr)>=0 and all(map(math.isfinite,hdr))
data=zlib.compress(buf,9)
out.write_bytes(data)
print('RGB16F',min(hdr),max(hdr),len(data),hashlib.sha256(data).hexdigest())
