"""Generate the offline surface comparison from real Playwright captures."""
from pathlib import Path
import argparse,base64,json
p=argparse.ArgumentParser()
p.add_argument('run',type=Path)
p.add_argument('output',type=Path)
a=p.parse_args()
folder=a.run/'surface-webkit'
proof=json.loads((folder/'finish.json').read_text(encoding='utf8'))
assert proof['ok'] and proof['sameReadouts']
names=['粉晶','烟晶','冰晶','钛银','岩黑','琥珀','原色','樱铠']
notes=['半透明粉色支架搭配珍珠白电机，边缘高光随观察方向变化。','深色透光支架搭配拉丝金属，方便观察轴端与安装面。','更轻的蓝绿色，正面透光更明显。','银灰金属和暖色高光，表面不透光。','深石墨色连杆，用银色区分安装板。','用暖橙色区分关节板，保持金属电机。','保留旧版银蓝配色，使用新版镜头和光照。','可选的粉白烤漆外壳跟随六轴运动。外壳不参与装配检视和质量计算。']
def uri(name):
    return 'data:image/png;base64,'+base64.b64encode((folder/(name+'.png')).read_bytes()).decode('ascii')
pics=[uri('material-'+str(i)) for i in range(7)]+[uri("costume")]
doc="""<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><title>Relay · 同姿态材质对照</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#101418;color:#eff6fb;font:15px/1.7 system-ui,"Microsoft YaHei UI","PingFang SC",sans-serif;font-variant-numeric:tabular-nums}
main{width:min(1150px,94vw);margin:auto;padding:31px 0 48px}
header,nav,.foot,.caption{display:flex;align-items:center;justify-content:space-between;gap:14px}
header{border-bottom:1px solid #323d46;padding-bottom:14px;margin-bottom:22px}
header b{font-size:21px;letter-spacing:-.8px}header i{font-size:13px;color:#a9bbc8;margin-left:16px;font-weight:500;font-style:normal;letter-spacing:.03em}
h1{font-size:clamp(22px,3vw,34px);font-weight:600;margin:0;line-height:1.45}
p{color:#bacbd6;margin:7px 0 19px;font-size:14px}a{color:#c5edff;text-underline-offset:4px}.link{border:1px solid #526573;padding:5px 14px;border-radius:60px;color:white;text-decoration:none;font-size:13px}
nav{gap:7px;flex-wrap:wrap;justify-content:start;padding:1px 0 16px}
button{display:flex;gap:9px;align-items:center;border:1px solid #3a4a56;border-radius:30px;padding:6px 16px;color:#dfeaf0;background:#1c232a;font:inherit;font-size:14px;cursor:pointer}
button[aria-pressed=true]{background:#e6f5fd;color:#0a2234}button:hover{border-color:#94cdea}
button i{width:15px;height:15px;border-radius:50%;background:linear-gradient(138deg,#0003 12%,#fffd 37%,#fff1 56%,#0009 98%),var(--ink)}
.compare{isolation:isolate;position:relative;overflow:hidden;border:1px solid #4c5b66;border-radius:20px;background:#19232d;--pos:50%;touch-action:pan-y}
img{display:block;width:100%}#after{position:absolute;inset:0;clip-path:inset(0 0 0 var(--pos))}
.divider{position:absolute;left:var(--pos);width:1px;background:white;height:100%;top:0;box-shadow:0 0 8px #162731a3;pointer-events:none}
.divider b{position:absolute;top:57%;left:0;transform:translate(-50%,-50%);width:39px;line-height:37px;text-align:center;background:#dcefff;color:#112231;border-radius:50%;font-size:21px;box-shadow:0 2px 14px #10233599}
.compare input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:ew-resize}
.compare:focus-within{outline:2px solid #91cdff;outline-offset:4px}
.compare .label{position:absolute;top:14%;color:white;background:#0d1823bc;padding:3px 12px;border-radius:14px;font-size:12px;pointer-events:none;backdrop-filter:blur(9px)}
#left{left:12%}#right{right:12%}
.caption{margin-top:12px}.caption p{margin:0}.caption button{padding:5px 14px;white-space:nowrap;font-size:13px}
.foot{margin-top:22px;border-top:1px solid #303c45;padding:16px 0;align-items:flex-start}
.foot span{font-size:13px;color:#afc0cc}.foot a{font-size:13px;white-space:nowrap}
@media(max-width:650px){main{padding-top:16px}.foot,.caption{flex-wrap:wrap}.compare{border-radius:11px}.compare .label{top:7%;font-size:11px;padding:1px 7px}
.divider b{width:25px;line-height:25px;font-size:16px}nav button{font-size:13px;padding:4px 11px}header b{font-size:18px}header i{margin-left:10px}}
</style></head>
<body><main>
<header><b>Relay <i>表面材质</i></b><a class="link" href="Relay.html">打开工作台 ↗</a></header>
<h1>同一姿态，八款外观</h1>
<p>左右拖动分界线，查看原色与所选材质。也可以用键盘方向键作小幅调整。工作台中点击模型下方的材质圆球即可打开皮肤库。</p>
<nav aria-label="右侧表面"></nav>
<div class="compare"><img alt="原色金属" id="before"><img id="after" alt="所选材质">
<div class="divider"><b>↔</b></div><span class="label" id="left">原色</span><span class="label" id="right">粉晶</span>
<input aria-label="原色区域百分比" type="range" value="50" min="0" max="100"></div>
<div class="caption"><p aria-live="polite" id="explain"></p><button id="single">单独查看</button></div>
<div class="foot"><span>两个画面都来自 0.17.0 离线运行截图。固定角度为 J0 −12°、J1 22°、J2 14°、J3 −24°、J4 −10°、J5 15°。J5 原点均为 (322.3, −31.1, 216.8) mm。外观只影响显示。</span><a href="电机模型/装配检视.html">查看电机装配 ↗</a></div>
</main>
<script>
const images=__PICS__,names=__NAMES__,notes=__NOTES__,inks=['#ee98b6','#7997a6','#b0e9fe','#c4bfba','#484d53','#d67733','#567990','#f9a9c2'];
const get=id=>document.getElementById(id),view=document.querySelector('.compare'),range=view.querySelector('input');
get('before').src=images[6];
function draw(){
 const n=Number(range.value);
 view.style.setProperty('--pos',n+'%');
 get('left').hidden=n<26;get('right').hidden=n>74;
 get('single').textContent=n===0?'恢复对照':'单独查看'
}
function choose(k){
 get('after').src=images[k];get('right').textContent=names[k];get('explain').textContent=notes[k];
 [...document.querySelectorAll('nav button')].forEach((e,j)=>e.setAttribute('aria-pressed',String(k===j)));
 if(k===6||Number(range.value)===100)range.value=0;
 draw()
}
names.forEach((n,k)=>{
 const a=document.createElement('button'),i=document.createElement('i');a.style.setProperty('--ink',inks[k]);a.append(i,n);a.onclick=()=>choose(k);document.querySelector('nav').append(a)
});
range.oninput=draw;get('single').onclick=()=>{range.value=Number(range.value)===0?50:0;draw()};
choose(0);
</script></body></html>"""
a.output.write_text(doc.replace('__PICS__',json.dumps(pics)).replace('__NAMES__',json.dumps(names)).replace('__NOTES__',json.dumps(notes)),encoding='utf8')
