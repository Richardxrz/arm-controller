;(function(){
  'use strict'
  const cfg=window.__labConfig
  const now=()=>performance.now()
  const send=(type,x={})=>console.info('@@RELAY/'+JSON.stringify({type,t:now(),...x}))
  const last=(a)=>a[a.length-1]
  const elem=(selector)=>document.querySelector(selector)
  const all=(selector)=>Array.from(document.querySelectorAll(selector))
  const rest=ms=>new Promise(res=>setTimeout(res,ms))
  const tick=()=>new Promise(res=>requestAnimationFrame(res))
  let stop=false
  const err=[]
  const addError=(e)=>{const s=String(e).slice(0,250);if(err.length<32){err.push(s);send('error',{text:s})}}
  const fail=e=>{if(stop)return;stop=true;send('fault',{text:String(e?.stack||e).slice(0,800),errors:err,...stats()})}
  addEventListener('error',e=>addError(e.message||'resource failure '+(e.target?.tagName||'')),true)
  addEventListener('unhandledrejection',e=>addError(e.reason))
  const phase=name=>{send('phase',{name});current=name}
  let current='',rasterizer='',lastTs=-1,webglDraws=0,modelFrames=0,graphFrames=0,rafTick=0,modelAt=-1,graphAt=-1
  let stamp=0,prevTs=-2,observedGL=null
  const mT=[],cT=[],aT=[],lt=[],packets=[]
  const nativeRAF=requestAnimationFrame.bind(window)
  window.requestAnimationFrame=f=>nativeRAF(t=>{
    stamp=t
    if(prevTs!==t){
      if(current==='steady')aT.push(t)
      prevTs=t;rafTick++
    }
    f(t)
  })
  function markModel(){
    if(stamp!==modelAt) {
      modelAt=stamp;modelFrames++;lastTs=now()
      if(current==='steady')mT.push(stamp)
    }
  }
  function markPlot(){
    if(stamp!==graphAt) {
      graphAt=stamp;graphFrames++
      if(current==='steady')cT.push(stamp)
    }
  }
  const ctx0=HTMLCanvasElement.prototype.getContext
  const wrapped=new WeakSet()
  function track(ctx,key,f){
    const original=ctx[key]
    if(!original)return
    ctx[key]=function(...args){
      const value=original.apply(this,args)
      f()
      return value
    }
  }
  HTMLCanvasElement.prototype.getContext=function(...args){
    const ctx=ctx0.apply(this,args)
    if(!ctx||wrapped.has(ctx))return ctx
    if(this.closest('.viewport')){
      if(args[0]==='webgl2'){
        observedGL=ctx
        for(const method of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){
          track(ctx,method,()=>{webglDraws++;markModel()})
        }
        const ext=ctx.getExtension('WEBGL_debug_renderer_info')
        rasterizer=String(ctx.getParameter(ext?ext.UNMASKED_RENDERER_WEBGL:ctx.RENDERER))
      }else if(args[0]==='2d'){
        rasterizer='CPU 3D';track(ctx,'drawImage',markModel);track(ctx,'putImageData',markModel)
      }
      wrapped.add(ctx)
    }else if(this.closest('.plot')&&args[0]==='2d'){
      track(ctx,'stroke',markPlot);track(ctx,'drawImage',markPlot);wrapped.add(ctx)
    }
    return ctx
  }

  // A model matrix change is checked while all six live inputs are held.
  // Enable this extra observation only during the controlled step response.
  let matrixLog=[],availableMatrices=false,lastChange=-1
  function trackMatrices(){
    const gl=observedGL
    if(!gl)return
    const old=gl.uniformMatrix4fv
    let matrices=[],slot=-1,frame=-1
    gl.uniformMatrix4fv=function(...args){
      const out=old.apply(this,args)
      if(frame!==stamp){frame=stamp;slot=-1}
      slot++
      const mat=args[2],at=args[3]||0
      let previous=matrices[slot],changed=false
      if(!previous) previous=matrices[slot]=new Float32Array(16)
      for(let i=0;i<16;i++){
        const x=mat[at+i]
        if(Math.abs(previous[i]-x)>.0001)changed=true
        previous[i]=x
      }
      if(changed)lastChange=now()
      availableMatrices=true
      return out
    }
    return ()=>{gl.uniformMatrix4fv=old}
  }
  const hasLong=typeof PerformanceObserver!=='undefined'&&PerformanceObserver.supportedEntryTypes.includes('longtask')
  if(hasLong)new PerformanceObserver(list=>{
    for(const e of list.getEntries()) if(current==='steady')lt.push([e.startTime,e.duration])
  }).observe({entryTypes:['longtask']})

  let channels=0,prev=0,broken=0,packetCount=0,steadyRows=0,firstPacketAt=0
  const consume=rows=>{
    if(!Array.isArray(rows[0])||rows[0].length!==11)return
    const t=now()
    if(!packetCount)firstPacketAt=t
    packetCount++
    if(current==='steady'){packets.push(t);steadyRows+=rows.length}
    for(const r of rows){
      const index=Math.round(Number(r[0])*100)
      if(prev>0&&index!==prev+1)broken+=Math.max(1,Math.abs(index-prev-1))
      if(r.length!==11||!r.every(Number.isFinite))broken++
      prev=index;channels++
    }
  }
  const originalParse=JSON.parse
  JSON.parse=function(...args){
    const obj=originalParse.apply(this,args)
    if(obj?.object==='relay'&&obj.type===1&&Array.isArray(obj.args?.[0]))consume(obj.args[0])
    return obj
  }
  // Where Qt transports predecoded objects, observe the same receiver once.
  function ensureChannel(){
    const t=window.qt?.webChannelTransport
    if(t&&typeof t.onmessage==='function'&&!packetCount){
      const old=t.onmessage
      t.onmessage=function(e){
        const obj=e.data
        if(typeof obj==='object'&&obj?.object==='relay'&&obj.type===1&&Array.isArray(obj.args?.[0]))consume(obj.args[0])
        return old.call(this,e)
      }
    }
  }
  const stats=()=>({modelFrames,graphFrames,rafTick,channels,broken,steadyRows,packetCount,firstPacketAt,webglDraws,rasterizer,hidden:document.hidden,errors:err})
  const done=extras=>{if(stop)return;stop=true;send('done',{...stats(),...extras})}
  const gap=list=>list.slice(1).map((v,i)=>+(v-list[i]).toFixed(3))
  const fps=list=>list.length>=2?(list.length-1)*1000/(last(list)-list[0]):null
  async function until(fn,timeout=2400,msg='wait'){
    const start=now()
    for(;;){
      if(fn())return
      if(now()-start>timeout)throw new Error(msg+': '+JSON.stringify(stats()))
      await tick()
    }
  }
  const vset=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
  function value(el,v){
    vset.call(el,String(v));el.dispatchEvent(new Event('input',{bubbles:true}))
  }
  const getValue=i=>{
    const el=all('.joint output')[i]
    return el?parseFloat(el.textContent.replace('−','-')):NaN
  }
  const joint=i=>all('.joint .rail input[type=range]')[i]
  const mode=i=>all('.topbar nav button')[i]
  const targets=['.workspace','.device-page','.mapping','.replay']
  let timeouts=0
  async function nav(i){
    const c=modelFrames
    const t=now()
    mode(i).click()
    await until(()=>{
      const node=elem(targets[i])
      return node&&node.offsetWidth>0&&Number(getComputedStyle(node.closest('.tab')||node).opacity)>.94&&
        ((i!==0&&i!==3)||(elem('.viewport')?.dataset.mode&&modelFrames>c))
    },3200,'navigate '+i)
    await tick()
    return now()-t
  }
  async function steady(){
    phase('warm')
    await rest(cfg.warm*1000)
    phase('steady')
    const start=now()
    await rest(cfg.steady*1000)
    const span=now()-start
    phase('after')
    send('series',{span,frames:gap(mT),charts:gap(cT),raf:gap(aT),batches:gap(packets),
      fps:fps(mT),chartHz:fps(cT),rafHz:fps(aT),long:hasLong?lt:null,...stats()})
  }
  async function exercise(){
    phase('sliders')
    const manual=[-14,25,14,-23,-9,7]
    manual.forEach((k,i)=>value(joint(i),k))
    const release=trackMatrices()
    await rest(430)
    const ui=[],pose=[]
    for(let i=0;i<cfg.slides;i++){
      const target=+((i%2?11:22)+i%9*.6).toFixed(1)
      const s=now()
      value(joint(2),target)
      await tick()
      await until(()=>Math.abs(getValue(2)-target)<.051,600,'joint')
      ui.push(now()-s)
      await until(()=>lastTs>=s&&(!availableMatrices||lastChange>=s),600,'pose')
      pose.push(Math.max(lastTs,availableMatrices?lastChange:0)-s)
      matrixLog.push(lastChange>=s)
      await rest(38+(i%3)*6)
    }
    release?.()
    const follow=elem('.follow')
    if(!follow)throw Error('no manual status')
    follow.click()
    send('sliders',{ui,pose,matrix:matrixLog,observed:availableMatrices})
    phase('nav-warm')
    for(let i=1;i<=4;i++){await nav(i%4);await rest(170)}
    phase('before-swap')
    await rest(4600)
    phase('navigation')
    const times=[]
    for(let i=1;i<=cfg.switches;i++){
      times.push([i%4,await nav(i%4)])
      await rest(120)
    }
    send('navigation',{times})
    phase('after-swap')
    await rest(5300)
    await nav(3);await rest(810)
    phase('seek')
    const seeks=[]
    for(const point of cfg.seeks){
      const s=now()
      value(elem('.transport input[type=range]'),point[0])
      await tick()
      await until(()=>point[1].every((v,i)=>Math.abs(getValue(i)-v)<.053),800,'seek '+point[0])
      seeks.push(now()-s)
      await rest(45)
    }
    send('seeks',{seeks})
    await rest(1500)
    phase('idle')
    const m=modelFrames,g=graphFrames,t=now()
    await rest(cfg.idle*1000)
    const elapsed=now()-t
    send('idle',{deltaModel:modelFrames-m,deltaPlot:graphFrames-g,elapsed})
    phase('finish')
    done({timeouts})
  }
  let soakedAt=-1,previousBeat=0,soakStep=-1,started=false,cycleSeen=-1,limit=null
  const changePage=(i)=>{if(!elem(targets[i]))mode(i)?.click()}
  let shown=true,originSamples=0
  const show=visible=>{
    if(shown===visible)return
    shown=visible
    send('visibility',{show:visible})
  }
  function soak(){
    phase('soak')
    soakedAt=now();originSamples=channels
    elem('.top-actions .primary').click()
    started=!!elem('.top-actions .primary')
    send('soak-start',{channels,started})
    window.__soakPoll=()=>{
      if(stop)return
      try{
        const s=(now()-soakedAt)/1000
        const cycle=Math.floor(s/240),pos=s%240
        if(s<3)show(true)
        else if(s<126)show(false)
        else if(s<142){
          show(true)
          if(s>=128)changePage(3)
          if(s>=131&&elem('.transport input')){
            if(limit===null){
              limit=Number(elem('.transport input').max)
              send('record-check',{seconds:limit,clips:all('.clip').length,recording:!!elem('.recording')})
            }
            if(s<135&&!started)return
            if(s<135&&started){elem('.play')?.click();started=false}
          }
          if(s>138)changePage(0)
        }else if(pos<15){
          show(true)
          const section=Math.min(4,Math.floor(pos/3))
          if(cycle!==cycleSeen||section!==soakStep){
            changePage([0,1,2,3,0][section])
            cycleSeen=cycle;soakStep=section
          }
        }else{
          if(!elem('.workspace')&&shown)changePage(0)
          show(false)
        }
        if(s-previousBeat>=10||previousBeat===0){
          previousBeat=s
          send('beat',{s,limit,cycle,active:shown,page:targets.findIndex(x=>!!elem(x)),...stats()})
        }
        if(s>=cfg.seconds){
          send('beat',{s,limit,cycle,active:shown,page:targets.findIndex(x=>!!elem(x)),...stats()})
          done({seconds:s,limit,originSamples,cycle})
        }
      }catch(e){fail(e)}
    }
  }
  function shot(i){
    return new Promise(resolve=>{window.__nextShot=resolve;send('shot',{i})})
  }
  async function capture(){
    const root=elem('.application')
    if(cfg.theme&&root?.dataset.theme!==cfg.theme)elem('[aria-label="切换主题"]')?.click()
    await rest(1350)
    await shot(0)
    if(cfg.one){done({});return}
    for(let i=1;i<=3;i++){
      await nav(i);await rest(510);await shot(i)
    }
    await nav(0);await rest(550)
    value(joint(2),28.4)
    elem('.joint:nth-child(3) .joint-name')?.click()
    await rest(610);await shot(4)
    done({})
  }
  async function run(){
    await until(()=>modelFrames>0&&graphFrames>0&&all('.joint output').length===6&&elem('.top-actions .primary')?.disabled===false,16000,'startup')
    ensureChannel()
    send('ready',{...stats(),width:innerWidth,height:innerHeight,dpr:devicePixelRatio,backend:elem('.status-right')?.innerText})
    if(cfg.mode==='capture')return capture()
    if(cfg.mode==='start'){done({});return}
    if(cfg.mode==='soak'){soak();return}
    await steady()
    if(cfg.mode==='smoke'){done({});return}
    await exercise()
  }
  document.addEventListener('DOMContentLoaded',()=>run().catch(e=>{timeouts++;fail(e)}),{once:true})
})()
