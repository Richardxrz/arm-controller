"""M07 foreground-like, continuously drawing, offscreen Qt exercise.
Runs only against the same local resource, app engine and C++ test host as R1.
"""
import argparse,os,statistics,sys,json
from pathlib import Path
import runner as r
from score import cpu,lines,pct,save
def sample(p,seen):
    x=regular_sample(p,seen)
    if x and x['privateMiB'] and x['privateMiB']>2560:
        print('M07 resource cap reached. Stopping the M07 test process.',flush=True)
        p.terminate()
    return x
p=argparse.ArgumentParser()
p.add_argument('html',type=Path)
p.add_argument('output',type=Path)
p.add_argument('--qt',type=Path,default=Path(os.environ.get('QTDIR','../terminal/Qt/6.10.3/msvc2022_64')))
p.add_argument('--host',type=Path,default=Path('bench-build/bench_host.exe' if os.name=='nt' else 'bench-build/bench_host'))
p.add_argument('--loads',action='store_true')
p.add_argument('--seconds',type=int,default=600)
a=p.parse_args()
qt,host,html,folder=map(Path.resolve,(a.qt,a.host,a.html,a.output))
folder.mkdir(exist_ok=False,parents=True)
if not 15<=a.seconds<=1800:raise ValueError('seconds out of range')
resource=r.make_resource(qt,html,folder)
original=(Path(__file__).parent/'probe.js').read_text(encoding='utf8')
extra="""    if(cfg.mode==='active'){
      phase('warm')
      await rest(5000)
      phase('active')
      const start=now()
      const report=()=>send('beat',{s:(now()-start)/1000,...stats()})
      report()
      do {
        const wait=Math.min(10000,Math.max(10,cfg.seconds*1000-(now()-start)))
        await rest(wait)
        report()
      }while(now()-start<cfg.seconds*1000)
      done({seconds:(now()-start)/1000})
      return
    }
"""
if original.count('    await steady()')!=1:raise ValueError('Unexpected probe source')
if a.loads:
    steps="""
      const push=async selector=>{const b=elem(selector);if(!b)throw Error(selector);b.click();await rest(150)}
      await push('.joint-tabs button:last-child')
      await push('.load-foot button:last-child')
      await push('.load-layout .load-chips button:nth-child(2)')
      await push('.load-dialog footer .primary')
      await rest(600)
      if(!elem('.payload-mark')||elem('.payload-mark').style.display==='none')throw Error('payload')
      const record=()=>all('.load-value').map(x=>[Number(x.dataset.nm),Number(x.dataset.mode)])
    """
    extra=extra.replace("      phase('active')",steps+"      phase('active')").replace("...stats()","loads:record(),...stats()")
probe=folder/'active-probe.js'
probe.write_text(original.replace('    await steady()',extra+'    await steady()'),encoding='utf8')
cfg=dict(mode='active',width=1280,height=720,timeout=a.seconds+52,seconds=a.seconds)
regular_sample=r.tree_sample
r.tree_sample=sample
save(folder/'environment.json',dict(html=r.sha(html),host=r.sha(host),probe=r.sha(probe),started=r.stamp(),capMiB=2560,mode='offscreen-active'))
run=folder/'run-1'
ok=r.launch(host,resource,probe,cfg,run,qt)
points=lines(run/'trace.ndjson')
samples=[x for x in lines(run/'resources.ndjson') if x['phase']=='active' and x['privateMiB'] is not None]
beats=[e for e in points if e['type']=='beat']
if len(beats)<2:raise RuntimeError('Incomplete session')
f,l=beats[0],beats[-1]
span=l['s']-f['s']
rate=lambda key:(l[key]-f[key])/span
stalled=sum(1 for x,y in zip(beats,beats[1:]) if y['s']-x['s']>4 and (x['channels']>=y['channels'] or x['modelFrames']>=y['modelFrames'] or x['graphFrames']>=y['graphFrames']))
mem=[s['privateMiB'] for s in samples]
startWindow=[s['privateMiB'] for s in samples if s['ms']<f['ms']+30000]
endWindow=[s['privateMiB'] for s in samples if s['ms']>l['ms']-30000]
result=dict(seconds=span,frames=l['modelFrames']-f['modelFrames'],fps=rate('modelFrames'),plotHz=rate('graphFrames'),inputHz=rate('channels'),received=l['channels']-f['channels'],
    abnormal=sum(x['type'] in ('timeout','error','fault','console-error','render-exit','invalid-json') for x in points),
    nativeErrors=l['nativeErrors'],broken=l['broken'],stalled=stalled,hidden=sum(x['hidden'] for x in beats),blocked=l['blocked'],
    core=cpu(samples,'active'),privateMiB_start=statistics.median(startWindow),privateMiB_end=statistics.median(endWindow),privateMiB_p95=pct(mem),peakMiB=max(mem),
    rasterizer=f['rasterizer'],complete=ok)
result['ok']=bool(ok and span>=a.seconds-.1 and a.seconds>=600 and result['fps']>0 and not any(result[k] for k in ['abnormal','nativeErrors','broken','stalled','hidden','blocked']))
if a.loads:
    reads=[b.get('loads',[]) for b in beats]
    result['loadBeats']=len(reads)
    result['loadErrors']=sum(len(r)!=6 or any(not isinstance(n,(int,float)) or mode!=1 for n,mode in r) for r in reads)
    result['changed']=[len(set(round(r[i][0],6) for r in reads if len(r)==6 and r[i][0]!=None)) for i in range(6)]
    result['ok']=result['ok'] and result['loadErrors']==0 and min(result['changed'])>3 and result['fps']>=40 and result['inputHz']>=98
save(folder/'summary.json',result)
print(result,flush=True)
sys.exit(0 if result['ok'] else 1)
