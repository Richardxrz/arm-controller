// Offline illustrative data only. Nothing is sent to a device.
import {writeFileSync,readFileSync,mkdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {defaults,initialSetup,exportProfile,massOf,materials,compileRig,bodies,categorySums} from '../app/src/loadRig.ts'
import {mountChoices} from '../app/src/tool.ts'
import {axes,motorNames,mounts} from '../app/src/motors.ts'
import {partData} from '../app/src/partData.ts'
import {LoadStudy,summary,loadCSV} from '../app/src/loads.ts'
import {asCSV,parseCSV} from '../app/src/signal.ts'
if(!process.argv[2])throw Error('需要目标文件夹')
const root=resolve(process.argv[2])
mkdirSync(root,{recursive:true})
const put=(name,value)=>writeFileSync(join(root,name),value)
const json=(name,data)=>put(name,JSON.stringify(data,null,2)+'\n')
const a=[-30,-18,22,-22,9,0]
const b=[-30,60,-20,-50,-42,0]
const c=[20,60,-20,-50,-42,0]
const d=[20,60,-20,-50,-42,80]
const schedule=[[0,a],[1.4,a],[4,b],[5.5,b],[8.5,c],[9.5,c],[12.5,b],[13.5,b],[15,c],[16,c],[18,d],[19.5,d],[22.5,a],[23.5,a]]
const f=Array.from({length:2351},(_,i)=>{
  const t=i/100
  const k=Math.max(1,schedule.findIndex(([at])=>at>=t))
  const [start,q]=schedule[k-1],[end,r]=schedule[k]
  const u=(t-start)/(end-start)
  const ease=u**3*(10+u*(-15+6*u))
  return {t,v:q.map((v,n)=>v+(r[n]-v)*ease)}
})
const input=asCSV(f)
const frames=parseCSV(input)
const s=defaults(),offset={...s,payload:250,centre:[40,0,-80],radius:25}
put('01-姿态与转速.csv',input)
put('02-偏心载荷250g.json',exportProfile(offset))
put('03-默认空载.json',exportProfile(s))
const expected=loadCSV(frames,new LoadStudy(offset))
put('04-负载参考结果.csv',expected)
const attached=initialSetup()
put('07-上部打印接口.json',exportProfile(attached))
put('08-已挂载六轴负载.csv',loadCSV(frames,new LoadStudy(attached)))
for(const {yaw,name} of mountChoices.slice(1))
  put('预览-'+name+'.json',exportProfile({...attached,tool:{...attached.tool,yaw}}))
const checkpoints=cfg=>{
  const rows=new LoadStudy(cfg).series(frames)
  const read=t=>rows[t*100].v
  const yaw=(lo,hi)=>summary(rows.filter(f=>f.t>=lo&&f.t<=hi)).peaks[0].max
  const speeds=[yaw(5.5,8.85),yaw(13.5,15.35)].map(m=>[m.t,m.v[0]])
  return {j1_folded:read(1)[1],j1_extended:read(5)[1],j5_rotated:read(19)[5],yaw:speeds,
    dynamic:rows.filter(r=>r.mode===1).length,frames:rows.length}
}
const order=['固定座','J0','J1','J2','J3','J4','J5']
const rig=compileRig(s)
const summaryData={base:checkpoints(s),load:checkpoints(offset),total:rig.total,fixed:rig.fixed,moving:rig.moving,grams:categorySums(s)}
console.log(JSON.stringify(summaryData))
const merged=bodies(s)
const data=JSON.parse(readFileSync(new URL('../assets/mass-groups.json',import.meta.url),'utf8'))
const number=n=>+n.toFixed(5)
const rows=[['随动部位','零件组','来源实体号','估算类别','CAD 体积 mm³','CAD 板厚 mm','折算板厚 mm','质量 g','局部重心 X mm','Y mm','Z mm','估算说明']]
for(const [i,g] of partData.entries()){
  rows.push([order[g.link+1],g.name,g.ids.join(' / '),materials[g.kind],g.volume,g.thickness||'',g.thickness?s.plate:'',number(massOf(i,s)),...g.com,g.note])
}
for(const [k,m] of mounts.entries()){
  const body=merged[k+partData.length]
  rows.push([order[body.link+1],'J'+m.joint+' 驱动','新增包络',axes[m.joint].model,'','','',number(body.kg*1000),...body.pos.map(x=>number(x*1000)),m.note])
}
put('05-默认质量清单.csv','\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n')
json('06-模型与校核点.json',{units:{mass:'kg',time:'s',length:'m',angle:'deg',torque:'N m',inertia:'kg m²'},
  note:'离线工作台 arm2 估算。固定质量含底座与 J0 电机。默认连杆惯量为本体质心处，顺序为 xx xy xz yy yz zz。外载与基准示例独立。',
  summary:summaryData,defaultLinks:rig.links,axes:axes.map((x,i)=>({id:i,name:motorNames[i],output:x}))})
const icons=[...new Set(partData.map(g=>g.thumb))]
const sprite=readFileSync(new URL('../app/src/plates.webp',import.meta.url)).toString('base64')
const approx=new Set(data.parts.filter(p=>p.method==='box'||p.method==='tube').map(p=>p.id))
const cards=partData.map((g,i)=>{
  const idx=icons.indexOf(g.thumb)
  const proxy=g.ids.filter(id=>approx.has(id))
  return `<article data-link="${g.link}" data-kind="${g.kind}"><div class="img" style="background-position:${idx%6*20}% ${Math.floor(idx/6)*20}%"></div>
    <div><span>${order[g.link+1]}　·　${materials[g.kind]}${g.thickness?'　·　'+g.thickness+' → 4 mm':''}</span>
    <h3>${g.name}<b>${massOf(i,s).toFixed(1)} g</b></h3>
    <p>${g.note}</p>
    <small>实体 ${g.ids.join('、')}　·　局部重心 ${g.com.map(v=>+v.toFixed(1)).join(' / ')} mm</small>
    ${proxy.length?'<small>惯量近似的实体　'+proxy.join('、')+'</small>':''}</div></article>`
}).join('')
const page=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Relay · 结构质量估算</title>
<style>
*{box-sizing:border-box}body{margin:0;background:linear-gradient(150deg,#f8eaf1,#fcfafb 38%,#f2f3fa);color:#302531;font:14px/1.65 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif;min-height:100vh}
main{max-width:1100px;margin:auto;padding:44px 24px}header{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}h1,h2,h3,p{margin:0}h1{font-size:29px;margin:6px 0 8px;font-weight:650}h2{font-size:18px;margin:29px 0 10px}
em{color:#963852;font:600 12px/1.1 system-ui;letter-spacing:.09em}a{color:#893451;text-decoration:none}header a{background:#342733;border-radius:30px;color:white;padding:9px 18px}
nav{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0}select{font:inherit;border:1px solid #ead9df;background:#fffcfe;border-radius:14px;padding:6px 13px;color:#513947}
section{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}article,li{background:#ffffffcf;border:1px solid white;box-shadow:0 3px 16px #54223507;border-radius:20px;padding:17px}article{display:grid;grid-template-columns:92px 1fr;gap:12px}article[hidden]{display:none}
h3{font-size:15px}b{float:right;font:600 15px/1.5 ui-monospace,monospace}span,small{font-size:12px;color:#97607a}small{display:block;color:#6d616b}p{color:#5c4a58;margin:4px 0 8px}ul{display:grid;grid-template-columns:repeat(4,1fr);list-style:none;gap:11px;padding:0}li strong{display:block;font:630 22px/1.5 system-ui}
.img{width:92px;height:78px;background-size:600% 600%;background-image:url(data:image/webp;base64,${sprite})}
aside{background:#fff6fa;padding:14px 19px;border-radius:19px;margin:20px 0;border:1px solid #efdee7}
@media(max-width:860px){section{grid-template-columns:1fr}ul{grid-template-columns:repeat(2,1fr)}main{padding:19px 14px}article{grid-template-columns:68px 1fr;padding:12px}.img{width:68px;height:58px}}
@media print{article{break-inside:avoid}nav,header a{display:none}}
</style><main><em>RELAY　/　ARM 2</em>
<header><h1>机械臂质量估算</h1><a href="05-默认质量清单.csv" download>下载质量清单</a></header>
<p>117 个原装配实体，空载时按随动部位合成 ${partData.length} 组。卡片为默认值，每组只展示一件代表零件。要修改数值，请在工作台进入「负载 → 负载分析 → 零件质量」。</p>
<ul><li>空载总质量<strong>${rig.total.toFixed(3)} kg</strong></li><li>固定部分<strong>${rig.fixed.toFixed(3)} kg</strong></li>
<li>随动部分<strong>${rig.moving.toFixed(3)} kg</strong></li><li>外载<strong>0 g</strong></li></ul>
<aside>总数已包含另外五台驱动，共 2.878 kg。J0 的 8009 固定，J1 的 8009 随 J0，J3 和 J4 的 4340 各随上一级，J5 的 4340 随 J4。卡片中的 IM6014 和 M2006 已按整机计重。末端组件见 07 和 08 号文件，未计入此图册的空载数据。</aside>
<h2>分组核对</h2>
<nav><select id="link" aria-label="随动部位"><option value="">全部部位</option>${order.map((n,i)=>'<option value="'+(i-1)+'">'+n+'</option>').join('')}</select>
<select id="kind" aria-label="材料与类型"><option value="">全部类型</option>${Object.entries(materials).map(([k,n])=>'<option value="'+k+'">'+n+'</option>').join('')}</select>
<output id="sum"></output></nav><section>${cards}</section>
<aside>图中厚度箭头从 CAD 值指向质量估算用的实物值。实际板厚采用 4 mm，等效实心率默认 50%。图纸不含材料信息，空心梁、隔块和五金件的分类尤其需要称重复核。估算未计线束和未建模附件。请勿用作实机承载限值。</aside>
</main><script>
const weights=${JSON.stringify(partData.map((_,i)=>massOf(i,s)))}
const filters=[...document.querySelectorAll('select')]
function update(){let count=0,g=0;document.querySelectorAll('article').forEach((a,i)=>{a.hidden=filters.some(s=>s.value&&s.value!==a.dataset[s.id]);if(!a.hidden){count++;g+=weights[i]}});document.getElementById('sum').textContent='所选 '+count+' 组 · '+g.toFixed(1)+' g（只计卡片内实体）'}
filters.forEach(s=>s.onchange=update);update()
</script></html>`
put('零件质量图册.html',page)
