"""Exploratory isolation of graphics memory. These numbers never replace the scored benchmark."""
import runner as r,sys,json,os,psutil,statistics
from pathlib import Path
root=Path(sys.argv[2]).resolve()
root.mkdir(exist_ok=False,parents=True)
html=Path(sys.argv[1]).resolve()
qt=Path(os.environ.get('QTDIR','../terminal/Qt/6.10.3/msvc2022_64')).resolve()
host=Path('bench-build/bench_host.exe' if os.name=='nt' else 'bench-build/bench_host').resolve()
res=r.make_resource(qt,html,root)
code="""(()=>{
 const cfg=window.__labConfig
 const emit=(type,info={})=>console.info('@@RELAY/'+JSON.stringify({type,t:performance.now(),...info}))
 const orig=HTMLCanvasElement.prototype.getContext
 const opts=cfg.variant.split('+')
 if(opts.includes('quiet')){
   const prev=window.setInterval
   window.setInterval=(cb,ms,...a)=>prev(cb,(ms>=50&&ms<=120)?200:ms,...a)
 }
 HTMLCanvasElement.prototype.getContext=function(type,params,...rest){
   let attr=params
   const plot=!!this.closest('.plot'), model=!!this.closest('.viewport')
   if(plot && opts.includes('softwarePlot'))attr={...params,willReadFrequently:true}
   if(model && opts.includes('noaa'))attr={...params,antialias:false}
   const c=orig.call(this,type,attr,...rest)
   if(!c)return c
   if(plot && opts.includes('noplot')){
      for(const f of ['beginPath','moveTo','lineTo','stroke','arc','closePath','fillText','clearRect','fill','rect','clip','save','restore','setLineDash','setTransform'])c[f]=()=>{}
   }
   if(model && opts.includes('nodraw')){
      for(const f of ['drawArrays','drawElements','clear','drawArraysInstanced','drawElementsInstanced'])c[f]=()=>{}
   }
   return c
 }
 const keep=new Set()
 addEventListener('DOMContentLoaded',()=>{
    setTimeout(()=>{
    if(opts.includes('simple')){
      const st=document.createElement('style')
      st.textContent='*{font-family:Arial,sans-serif!important;font-variant-numeric:normal!important;text-rendering:auto!important}'
      document.head.appendChild(st)
    }
    if(opts.includes('strip'))document.querySelectorAll('script').forEach(s=>s.remove())
    if(opts.includes('lite')){
      const st=document.createElement('style')
      st.textContent='.coords,.rail input,.joint output,.status-right{display:none!important}'
      document.head.appendChild(st)
    }
    if(opts.includes('hideJoints'))document.querySelector('.joints').style.display='none'
    if(opts.includes('hideText')){
      const sheet=document.createElement('style')
      sheet.textContent='.joint output,.rail input,.coords{display:none!important}'
      document.head.appendChild(sheet)
    }
    if(opts.includes('titleOnly')){
      const sheet=document.createElement('style')
      sheet.textContent='.joint output,.coords{font:14px monospace!important}.joint input{display:none!important}'
      document.head.appendChild(sheet)
    }
    if(opts.includes('hideControls')){
      const sheet=document.createElement('style')
      sheet.textContent='.joint input{display:none!important}'
      document.head.appendChild(sheet)
    }
    if(opts.includes('hideFrames')){
      const sheet=document.createElement('style')
      sheet.textContent='.coords,.rail,.joint-label{display:none!important}'
      document.head.appendChild(sheet)
    }
    if(opts.includes('dashboard'))document.querySelectorAll('.topbar nav button')[1]?.click()
    if(opts.includes('fixed'))document.querySelectorAll('.joint input[type=range]').forEach((x,i)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(x,i+5)
      x.dispatchEvent(new Event('input',{bubbles:true}))
    })
    if(opts.includes('stop'))document.querySelector('[aria-label="暂停波形"]')?.click()
    if(opts.includes('replay'))document.querySelectorAll('.topbar nav button')[3]?.click()
    if(opts.includes('pauseRAF')){
      window.requestAnimationFrame=f=>0
    }
    if(opts.includes('noUI'))document.querySelector('.application').style.display='none'
    if(opts.includes('stopTimer')){
      const last=window.setInterval(()=>{},1000)
      for(let j=0;j<=last;j++)if(!keep.has(j))clearInterval(j)
    }
    if(opts.includes('removeStyles'))document.querySelectorAll('style').forEach(n=>n.remove())
    setInterval(()=>{
      const m=performance.memory||{}
      emit('inspect',{heap:m.usedJSHeapSize,total:m.totalJSHeapSize,elements:document.querySelectorAll('*').length,animations:document.getAnimations().length,mark:document.querySelector('.joint output')?.textContent,held:!!document.querySelector('.follow'),frozen:!!document.querySelector('[aria-label="继续波形"]')})
    },2000)
    emit('ready')
    },600)
    keep.add(setTimeout(()=>emit('phase',{name:'observe'}),3400))
    keep.add(setTimeout(()=>emit('done',{mode:document.querySelector('.viewport')?.dataset.mode,err:document.querySelector('.fail')?.textContent}),1000*(3.4+cfg.duration)))
 },{once:true})
})()"""
test=root/'isolate.js'
test.write_text(code,encoding='utf8')
orig=r.tree_sample
def details(p,seen):
    k=orig(p,seen)
    if not k:return None
    k['split']=[]
    for c in [p,*p.children(True)]:
        try:
            m=c.memory_info()
            k['split'].append([c.name(),round(getattr(m,'private',0)/1048576,2)])
        except psutil.Error:pass
    return k
r.tree_sample=details
entries={}
r.save(root/'input.json',dict(sha=r.sha(html),started=r.stamp()))
for tag in sys.argv[3:] or ['default','noplot','softwarePlot','fixed+stop','fixed','stop','nodraw','noaa']:
    options=dict(mode='isolate',duration=float(os.environ.get('INTERVAL','12')),width=1280,height=720,variant=tag,timeout=max(65,int(float(os.environ.get('INTERVAL','12')))+15))
    folder=root/tag
    if not r.launch(host,res,test,options,folder,qt):continue
    pattern=[json.loads(s) for s in (folder/'resources.ndjson').read_text().splitlines() if '"observe"' in s]
    a=[k for k in pattern if k['processes']==3 and k['privateMiB']]
    if len(a)<3:continue
    mid=lambda name:round(statistics.median(x[name] for x in a),3)
    row={'count':len(a),'privateMedian':mid('privateMiB'),'privateMax':round(max(i['privateMiB'] for i in a),1),'cpu':mid('cpuCores'),'end':a[-1]['split']}
    print(tag,row,flush=True)
    entries[tag]=row
    r.save(root/'summary.json',entries)
