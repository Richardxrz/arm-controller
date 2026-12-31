(() => {
  const frames=[], charts=[], requests=[], input=[], stalls=[]
  let first=0, nextPaint=0, frame=-1, chart=-1, stamp=-1, backend='', pending=0, gpu='unknown', draws=0
  const now=()=>performance.now()
  const raf=requestAnimationFrame.bind(window)
  window.requestAnimationFrame=callback=>raf(t=>{
    if(stamp!==t)requests.push(t)
    stamp=t
    callback(t)
  })
  try {
    const obs=new PerformanceObserver(list=>{ for(const p of list.getEntries())stalls.push(p.duration) })
    obs.observe({entryTypes:['longtask']})
  }catch{}
  Object.defineProperty(navigator,'getGamepads',{value:()=>[]})
  Object.defineProperty(navigator,'serial',{value:undefined})
  const tracked=new WeakSet()
  const get=HTMLCanvasElement.prototype.getContext
  function hook(ctx,key,model) {
    const method=ctx[key]
    if(!method)return
    ctx[key]=function(...args){
      const out=method.apply(this,args)
      if(model){
        draws++
        if(frame!==stamp) {
          if(!first){
            first=now()
            // 记下第一次实际绘制结束后的下一个动画回调，补充首次提交的观测。
            raf(()=>{nextPaint=now()})
          }
          frame=stamp
          frames.push(stamp)
          if(pending){input.push(now()-pending);pending=0}
        }
      } else if(chart!==stamp) {
        chart=stamp
        charts.push(stamp)
      }
      return out
    }
  }
  HTMLCanvasElement.prototype.getContext=function(type,...args){
    const ctx=get.call(this,type,...args)
    if(!ctx||tracked.has(ctx))return ctx
    if(this.closest('.viewport')){
      if(type==='webgl2') {
        backend='webgl'
        const ext=ctx.getExtension('WEBGL_debug_renderer_info')
        const name=ctx.getParameter(ext?ext.UNMASKED_RENDERER_WEBGL:ctx.RENDERER)
        gpu=/swiftshader|llvmpipe|software|basic render|warp/i.test(name)?'software':ext?'accelerated':'unknown'
        for(const k of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced'])hook(ctx,k,true)
      }else if(type==='2d'){
        backend='cpu'
        for(const k of ['putImageData','drawImage'])hook(ctx,k,true)
      }
      tracked.add(ctx)
    }else if(type==='2d'&&this.closest('.plot')){
      for(const k of ['drawImage','stroke'])hook(ctx,k,false)
      tracked.add(ctx)
    }
    return ctx
  }
  addEventListener('pointermove',e=>{if(e.buttons&&e.target?.closest?.('.viewport')&&!pending)pending=now()},true)
  let since=0
  const q=(a,p)=>a.length?+a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*p)-1].toFixed(2):null
  function sample(t) {
    const gaps=t.slice(1).map((v,i)=>v-t[i])
    return {n:t.length,fps:gaps.length?+(1000*gaps.length/(t.at(-1)-t[0])).toFixed(2):0,
      p50:q(gaps,.5),p95:q(gaps,.95),over50:gaps.filter(g=>g>50.25).length,over100:gaps.filter(g=>g>100.25).length}
  }
  window.__webProbe={
    get first(){return first},
    start(){for(const a of [frames,charts,requests,input,stalls])a.length=0;draws=pending=0;since=now()},
    summary(){return {backend,gpu,ms:Math.round(now()-since),model:sample(frames),plot:sample(charts),raf:sample(requests),
      draws,dragCount:input.length,drag50:q(input,.5),drag95:q(input,.95),stalls:stalls.length,maxStall:q(stalls,1)}},
    initial(){
      const res=['navigation','resource'].flatMap(t=>performance.getEntriesByType(t)).filter(p=>p.name.startsWith('http'))
      return {backend,gpu,first:Math.round(first),afterDraw:Math.round(nextPaint),maxTask:q(stalls,1),fcp:Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime||0),
        encoded:res.reduce((n,p)=>n+p.encodedBodySize,0),bytes:res.reduce((n,p)=>n+p.transferSize,0),
        items:res.map(p=>[p.name.split('/').pop(),p.transferSize,p.encodedBodySize]),
        focus:document.hasFocus(),version:document.querySelector('.version')?.textContent,
        ratio:document.querySelector('.viewport canvas')?.width/document.querySelector('.viewport canvas')?.clientWidth}
    }
  }
})();
