import {LoadStudy,summary,percentages,reasons,supported} from '../../app/src/loads.ts'
import {payloadOf,withoutPayload,stepProperties} from '../../app/src/tool.ts'
import {importProfile,defaults,initialSetup,massOf,materials} from '../../app/src/loadRig.ts'
import {motorNames} from '../../app/src/motors.ts'
import {partData} from '../../app/src/partData.ts'
import {parseCSV,findFrame} from '../../app/src/signal.ts'
const $=s=>document.getElementById(s)
const put=(id,t)=>{$(id).textContent=t}
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))
const pressed=(node,state)=>node.setAttribute('aria-pressed',String(state))
const fmt=(n,d=3)=>(Math.abs(n)<.5*10**-d?0:n).toFixed(d).replace('-','−')
const sign=(n,d=3)=>(n>=.5*10**-d?'+':'')+fmt(n,d)
const timeText=t=>t.toFixed(3).replace(/(\.\d\d)0$/,'$1')+' s'
const show=msg=>{put('feedback',msg);$('feedback').hidden=!msg}
const preset=()=>[defaults(),initialSetup()]
let baseB
let frames,plan,names,origin,dynamic,demo,axis,at,series,stats,peakIndex,scale,clock,raf=0
let plotX=f=>0,plotY=n=>0,total
const times=[['收臂',1,1],['伸臂',5,1],['慢转',6.11,0],['快转',13.82,0],['末端俯仰',19,5]]
const columns=motorNames.map((name,i)=>{
  const btn=document.createElement('button')
  btn.className='data'
  btn.title='切换至 J'+i+' 的扭矩曲线'
  btn.innerHTML='<span><b>J'+i+'</b> <small>'+name+'</small></span><span class="a"></span><span class="b"></span><span></span>'
  $('matrix').append(btn)
  btn.onclick=()=>{axis=i;draw();paint()}
  return btn
})
const waypoints=times.map(([title,t,i])=>{
  const el=document.createElement('button')
  el.textContent=title+' '+t+' s'
  el.onclick=()=>{stop();axis=i;at=findFrame(frames,t);draw();paint()}
  $('waypoints').append(el)
  return el
})
function stop(){
  cancelAnimationFrame(raf);raf=0
  $('play').setAttribute('aria-label','播放')
  $('play').innerHTML='<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.7 Q4 1.4 5.2 2.1 L14 7.25 Q15 8 14 8.75 L5.2 13.9 Q4 14.6 4 13.3Z" fill="currentColor"/></svg>'
}
function move(t){
  const next=(t-clock)/1000
  if(next>=total){stop();at=frames.length-1}
  else {at=findFrame(frames,Math.max(0,next));raf=requestAnimationFrame(move)}
  paint()
}
$('play').onclick=()=>{
  if(raf){stop();return}
  if(at===frames.length-1)at=0
  $('play').setAttribute('aria-label','暂停')
  $('play').innerHTML='<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 2h4v12H3zM9 2h4v12H9z"/></svg>'
  clock=performance.now()-frames[at].t*1000
  raf=requestAnimationFrame(move)
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
function nearest(t){
  const i=findFrame(frames,t)
  return frames[i+1]&&frames[i+1].t-t<t-frames[i].t?i+1:i
}
$('time').oninput=e=>{stop();at=nearest(+e.currentTarget.value/1000);paint()}
$('time').onkeydown=e=>{
  const direction={ArrowLeft:-1,ArrowRight:1,ArrowDown:-1,ArrowUp:1,PageDown:-10,PageUp:10}[e.key]
  if(direction){stop();e.preventDefault();at=clamp(at+direction,0,frames.length-1);paint()}
}
$('peak').onclick=()=>{stop();at=peakIndex;paint()}
function seek(e){
  const pos=e.clientX-$('stage').getBoundingClientRect().left
  const t=clamp((pos-scale.left)/scale.width,0,1)*total
  at=nearest(t)
  paint()
}
$('stage').onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return
  stop();$('stage').setPointerCapture(e.pointerId);seek(e)
}
$('stage').onpointermove=e=>{if($('stage').hasPointerCapture(e.pointerId))seek(e)}
function compareParts(){
  const [A,B]=plan,node=$('diff')
  node.replaceChildren()
  const line=(label,values)=>{
    const div=document.createElement('div')
    div.className='diff'
    const left=document.createElement('span'),right=document.createElement('span')
    left.textContent=label;right.textContent=values;div.append(left,right);node.append(div)
  }
  const display=p=>{
    const load=payloadOf(p)
    return fmt(load.grams,2)+' g · ['+load.centre.map(x=>fmt(x,2)).join(', ')+'] mm · '+(p.tool.enabled?'顶部打印接口 '+p.tool.yaw+'°':'手动半径 '+p.radius+' mm')
  }
  line('外载 · A → B',display(A)+'　→　'+display(B))
  const method=s=>({table:'截图输出惯量',reflected:'转子折算',off:'仅刚体'})[s.imMode]+(s.imRated?'，自填额定 '+s.imRated+' N·m':'，额定待标定')
  line('J2 参数',method(A)+'　→　'+method(B))
  const groups=s=>{
    const x=stepProperties(s)
    return x.rows.map(r=>({name:r.group.name,g:s.tool.enabled?r.grams*x.scale:0}))
  }
  const g0=groups(A),g1=groups(B)
  g1.forEach(({name,g},i)=>{if(Math.abs(g0[i].g-g)>.00001)line('末端 · '+name,fmt(g0[i].g,2)+' g → '+fmt(g,2)+' g')})
  line('J5 外部速比',A.ratio+'　→　'+B.ratio)
  const parts=partData.map((p,i)=>({p,i,a:massOf(i,A),b:massOf(i,B)})).filter(x=>Math.abs(x.a-x.b)>.00001)
  parts.sort((l,r)=>Math.abs(r.b-r.a)-Math.abs(l.b-l.a))
  if(!parts.length)line('机械臂 '+partData.length+' 组','两套方案各组质量相同')
  for(const {p,i,a,b} of parts){
    const kind=P=>P.grams[i]!=null?'指定质量':materials[P.kind[i]??p.kind]
    line((p.link<0?'固定座':'J'+p.link)+' · '+p.name,kind(A)+' '+fmt(a,2)+' g → '+kind(B)+' '+fmt(b,2)+' g')
  }
  line('计入运动项',stats.dynamic+' / '+frames.length+' 帧')
}
function recalc(onlyB=false){
  stop()
  total=frames.at(-1).t
  $('time').max=Math.round(total*1000)
  $('waypoints').hidden=!demo
  put('source',origin+'　·　'+frames.length.toLocaleString('zh-CN')+' 帧　·　'+timeText(total))
  pressed($('dyn'),dynamic);pressed($('stat'),!dynamic)
  if(!onlyB){series=[];$('mass').max=Math.max(2500,Math.ceil(payloadOf(plan[1]).grams))}
  plan.forEach((p,i)=>{
    if(!onlyB||i===1){
      const calc=new LoadStudy({...p,dynamic})
      series[i]=calc.series(frames)
      put('name'+i,(i?'B':'A')+'　'+names[i])
      $('name'+i).title=names[i]
      put('desc'+i,'总质量 '+fmt(calc.rig.total)+' kg　·　外载 '+fmt(calc.rig.tool.grams,2)+' g')
    }
  })
  const grams=payloadOf(plan[1]).grams
  $('mass').value=grams
  put('massOut',+grams.toFixed(2)+' g')
  stats=summary(series[1])
  compareParts();draw();paint()
}
function loadDemo(){
  frames=parseCSV(DEMO_CSV)
  plan=preset()
  baseB=plan[1]
  names=['空载','发射机构 5.0'];origin='示例 · 姿态与转速'
  dynamic=true;demo=true;axis=1;at=500
  show('');recalc()
}
function draw(){
  if(!series)return
  put('title','J'+axis+' · '+motorNames[axis]+'　N·m')
  const peak=stats.peaks[axis].max
  peakIndex=findFrame(frames,peak.t)
  put('peak','定位 B 峰值　'+fmt(peak.v[axis])+' N·m　·　'+timeText(peak.t))
  const el=$('stage'),canvas=el.querySelector('canvas')
  const w=el.clientWidth,h=el.clientHeight
  if(w<40||h<40)return
  const dpr=Math.min(3,devicePixelRatio||1)
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)
  const ctx=canvas.getContext('2d')
  ctx.scale(dpr,dpr)
  const style=getComputedStyle(document.body)
  const color=name=>style.getPropertyValue('--'+name).trim()
  const digits=total<.1?3:total<1?2:total<10?1:1
  const top=8,bottom=h-26
  let high=0,low=0
  for(const rows of series)for(const r of rows){
    high=Math.max(high,r.v[axis]);low=Math.min(low,r.v[axis])
  }
  const span=Math.max(.004,high-low),scale0=10**Math.floor(Math.log10(span/4))
  const step=([1,1.25,1.5,2,2.5,3,4,5,6,8,10].find(x=>x*scale0>=span/4)??10)*scale0
  high=Math.ceil((high+span*.025)/step)*step
  low=Math.floor((low-span*.025)/step)*step
  const dec=Math.min(6,[0,1,2,3,4,5,6].find(n=>Math.abs(Math.round(step*10**n)-step*10**n)<.000001)??6)
  const left=Math.max(34,(dec+5)*6.4),width=w-left-8
  scale={left,width}
  plotX=t=>left+t/total*width
  plotY=n=>top+(high-n)/(high-low)*(bottom-top)
  ctx.font='11px system-ui,sans-serif'
  ctx.textAlign='right';ctx.textBaseline='middle';ctx.fillStyle=color('dim')
  for(let j=0;j<=Math.round((high-low)/step);j++){
    const n=high-j*step,y=plotY(n)
    ctx.fillText(fmt(n,dec),left-8,y)
    ctx.strokeStyle=color(Math.abs(n)<1e-10?'dim':'border')
    ctx.lineWidth=Math.abs(n)<1e-10 ? .85 : .8
    ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(w-8,y);ctx.stroke()
  }
  const ticks=Math.min(Math.round(1000*total),w<370?3:w<600?4:6)
  for(let j=0;j<=ticks;j++){
    ctx.textAlign=j===0?'left':j===ticks?'right':'center'
    const t=total*j/ticks
    ctx.fillText((j===0?'0':j===ticks?String(t):t.toFixed(digits))+' s',plotX(t),h-10)
  }
  // Draw the dashed A line last. If traces coincide both colours stay visible.
  for(const k of [1,0]){
    ctx.strokeStyle=color(k?'b':'a');ctx.lineWidth=k?2.2:1.85
    ctx.setLineDash(k?[]:[5,4]);ctx.lineJoin='round';ctx.lineCap='round';ctx.beginPath()
    for(const row of series[k])ctx.lineTo(plotX(row.t),plotY(row.v[axis]))
    ctx.stroke()
  }
}
function paint(){
  if(!series)return
  const [a,b]=series.map(x=>x[at])
  const t=b.t,i=axis
  $('time').value=Math.round(t*1000)
  const time=timeText(t)
  $('time').setAttribute('aria-valuetext',time)
  put('timeLabel',time+' / '+timeText(total))
  put('va',fmt(a.v[i]));put('vb',fmt(b.v[i]));put('delta',sign(b.v[i]-a.v[i]))
  put('status',reasons[b.mode]+(b.mode>1?' · 仅重力':''))
  const cursor=$('cursor')
  cursor.style.left=plotX(t)+'px'
  cursor.children[0].style.top=(plotY(a.v[i])-8)+'px'
  cursor.children[1].style.top=(plotY(b.v[i])-8)+'px'
  columns.forEach((button,j)=>{
    pressed(button,j===i)
    button.children[1].textContent=fmt(a.v[j])
    button.children[2].textContent=fmt(b.v[j])
    button.children[3].textContent=sign(b.v[j]-a.v[j])
  })
  waypoints.forEach((button,j)=>pressed(button,demo&&times[j][1]===t&&times[j][2]===i))
  put('angles','J'+i+'　'+fmt(frames[at].v[i],1)+'°')
  const ref=percentages(b,i)
  put('percent','B 占峰值 '+fmt(ref.peakPct,2)+'%')
  put('pieces','B 重力 '+fmt(b.hold[i])+'　·　运动 '+(b.mode===1?fmt(b.extra[i]):'—')+' N·m')
  let note='点电机行可切换曲线，拖动图表定位。选中时间轴后，可用方向键逐帧查看。'
  if(b.mode>1)note='此帧'+reasons[b.mode]+'，两套方案均只显示重力项。'
  else if(i===0)note=dynamic?'底座转轴竖直，重力矩为零。转动加减速和关节耦合会产生运动扭矩。':'底座转轴竖直，重力矩为零。切换到「重力 + 运动」可看加减速时的变化。'
  else if(i===4)note='J4 为双板内的 4340，腕座随前臂纵轴滚转。'
  else if(i===5)note='末端重心偏离轴线后，J5 旋转会改变重力矩。M2006 只计随动重量。'
  else if(demo&&i===1)note='切换「收臂」和「伸臂」，观察重心相对肩轴的位置如何影响保持扭矩。'
  else if(i===2)note=(ref.rated?'B 的自填持续额定值为 '+ref.rated+' N·m。':'IM6014 持续额定值待标定。')+'方案 B 本帧的参考峰值为 '+ref.peak+' N·m。'
  put('explain',note)
}

const picker=$('picker')
let pending=-1,epoch=0
function choose(which){
  stop();pending=which;epoch++
  picker.accept=which<0?'.csv':'.json'
  picker.value='';picker.click()
}
picker.onchange=async()=>{
  const file=picker.files?.[0],seq=epoch,id=pending
  if(!file)return
  try{
    if(file.size>(id<0?2000000:16000))throw Error('文件过大')
    const text=await file.text()
    if(epoch!==seq)return
    if(id<0){
      const next=parseCSV(text)
      frames=next;at=0;demo=false;origin=file.name
    }else{
      const next=importProfile(text)
      plan[id]=next;names[id]=file.name;if(id===1)baseB=next
    }
    show(id>=0&&plan[id].dynamic!==dynamic?'已读入质量与传动参数。页面两套方案共用当前计算方式，可在图表上方切换。':'');recalc()
  }catch(err){
    if(seq===epoch)show('未载入。'+err.message+'。原有数据已保留。')
  }
}
$('open').onclick=()=>choose(-1)
$('read0').onclick=()=>choose(0)
$('read1').onclick=()=>choose(1)
$('reset').onclick=()=>{epoch++;loadDemo()}
$('mass').oninput=e=>{
  const grams=+e.target.value
  plan[1]=baseB.tool.enabled?(grams?{...baseB,tool:{...baseB.tool,weighed:grams}}:withoutPayload(baseB)):{...baseB,payload:grams}
  if(!names[1].endsWith(' · 试调'))names[1]+=' · 试调'
  show('');recalc(true)
}
$('stat').onclick=()=>{dynamic=false;recalc()}
$('dyn').onclick=()=>{dynamic=true;recalc()}
$('export').onclick=()=>{
  const weights=plan.map(p=>+payloadOf(p).grams.toFixed(6))
  const fields=['time_s','mode','A_payload_g','B_payload_g','A_J5_ratio','B_J5_ratio',
    ...columns.flatMap((_,j)=>['deg','A_Nm','B_Nm','B_minus_A_Nm'].map(s=>'J'+j+'_'+s))]
  const rows=frames.map((f,k)=>{
    const a=series[0][k],b=series[1][k]
    return [f.t.toFixed(3),a.mode,...weights,plan[0].ratio,plan[1].ratio,
      ...f.v.flatMap((v,j)=>[v.toFixed(3),a.v[j].toFixed(6),b.v[j].toFixed(6),(b.v[j]-a.v[j]).toFixed(6)])].join(',')
  })
  const file=new Blob([[fields.join(','),...rows,''].join('\r\n')],{type:'text/csv;charset=utf-8'})
  const link=document.createElement('a')
  link.href=URL.createObjectURL(file)
  link.download='Relay-负载对照.csv'
  document.body.append(link);link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
if(!supported()){
  show('浏览器未能载入计算模块。请使用支持 WebAssembly 的新版浏览器。')
  document.querySelectorAll('button,input').forEach(el=>el.disabled=true)
}else{
  loadDemo()
  const repaint=()=>{draw();paint()}
  new ResizeObserver(repaint).observe($('stage'))
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change',repaint)
}
