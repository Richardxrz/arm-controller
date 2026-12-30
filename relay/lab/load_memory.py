"""对发布 HTML 做持续负载内存观察。仅采集自建 Qt 进程树的汇总量。"""
from pathlib import Path
import json,sys,statistics,math,argparse,os
import psutil,numpy as np
lab=Path(__file__).resolve().parent
sys.path.insert(0,str(lab))
import runner as r
from score import lines,save
parser=argparse.ArgumentParser()
parser.add_argument('page',type=Path)
parser.add_argument('output',type=Path)
parser.add_argument('--qt',type=Path,default=Path(os.environ.get('QTDIR','../terminal/Qt/6.10.3/msvc2022_64')))
parser.add_argument('--host',type=Path,default=Path('bench-build/bench_host.exe'))
parser.add_argument('--seconds',type=int,default=1200)
args=parser.parse_args()
page,base,qt,host=map(Path.resolve,(args.page,args.output,args.qt,args.host))
limit=2560
duration=args.seconds
if duration<60 or duration>1800:raise ValueError('seconds')
base.mkdir(exist_ok=False,parents=True)
res=r.make_resource(qt,page,base)
script=base/'probe.js'
orig=(lab/'probe.js').read_text(encoding='utf8')
insert="""    if(cfg.mode==='active'){
       phase('warm')
       await rest(5000)
       const push=async selector=>{const item=elem(selector);if(!item)throw Error(selector);item.click();await rest(250)}
       await push('.joint-tabs button:last-child')
       await push('.load-foot button:last-child')
       await push('.load-layout .load-chips button:nth-child(2)')
       await push('.load-dialog footer .primary')
       await rest(750)
       if(!elem('.payload-mark')||elem('.payload-mark').style.display==='none')throw Error('payload')
       const start=now()
       const report=stage=>send('beat',{s:(now()-start)/1000,stage,dom:document.getElementsByTagName('*').length,
         canvases:all('canvas').length,heap:performance.memory?.usedJSHeapSize??null,heapAllocated:performance.memory?.totalJSHeapSize??null,
         loads:all('.load-value').map(el=>[Number(el.dataset.nm),Number(el.dataset.mode)]),...stats()})
       const part=async(stage,n)=>{
         phase(stage)
         report(stage)
         const end=now()+n*1000
         do{await rest(Math.max(12,Math.min(end-now(),10000)));report(stage)}while(end-now()>5)
       }
       await part('loaded',cfg.seconds)
       await nav(1);await rest(800)
       await part('devices',60)
       await nav(0);await rest(800)
       if(!elem('.load-value'))await push('.joint-tabs button:last-child')
       await rest(400)
       await part('return',60)
       done({seconds:(now()-start)/1000})
       return
    }
"""
assert orig.count('    await steady()')==1
script.write_text(orig.replace('    await steady()',insert+'    await steady()'),encoding='utf8')
cfg=dict(mode='active',width=1280,height=720,timeout=duration+185,seconds=duration)
save(base/'environment.json',dict(page=r.sha(page),host=r.sha(host),probe=r.sha(script),started=r.stamp(),capMiB=limit,seconds=duration,scope='Qt simulation only'))
original=r.tree_sample
def inspect_own_tree(p,seen):
    value=original(p,seen)
    if not value:return value
    sums={key:0. for key in ('host','renderer','gpu','other')}
    try:children=p.children(recursive=True)
    except psutil.Error:children=[]
    for child in [p]+children:
        try:
            if child==p:tag='host'
            else:
                args=child.cmdline()
                tag='renderer' if '--type=renderer' in args else 'gpu' if '--type=gpu-process' in args else 'other'
            sums[tag]+=child.memory_info().private/1048576
        except psutil.Error:pass
    for tag,x in sums.items():value[tag+'MiB']=round(x,3)
    if value['privateMiB'] and value['privateMiB']>limit:
        print('终止独立内存试验，超过进程树 2.5 GiB 阈值。',flush=True)
        p.terminate()
    return value
r.tree_sample=inspect_own_tree
run=base/'run-1'
ok=r.launch(host,res,script,cfg,run,qt)
trace=lines(run/'trace.ndjson')
stats=[i for i in trace if i.get('type')=='beat']
mem=[i for i in lines(run/'resources.ndjson') if i.get('privateMiB')]
result=dict(ok=ok,errors=[x['type'] for x in trace if x.get('type') in ('error','console-error','timeout','fault','render-exit')])
def med(v):return round(statistics.median(v),3)
for stage in ['loaded','devices','return']:
    samples=[x for x in stats if x.get('stage')==stage]
    if len(samples)<2:
        result['ok']=False
        continue
    first,last=samples[0],samples[-1]
    span=last['s']-first['s']
    invalid=sum(x['nativeErrors'] or x['broken'] or x['blocked'] or x['hidden'] or 0 for x in samples)
    count=sum(1 for x in samples if len(x['loads'])!=6 or any(m!=1 or t is None or not math.isfinite(t) for t,m in x['loads']))
    minutes=[]
    for i in range(round(span/60)):
        low=first['ms']+i*60000;high=low+60000
        sample_set=[y for y in mem if low<=y['ms']<high]
        frame_set=[y for y in samples if low<=y['ms']<high]
        if not sample_set:continue
        values={key:med([y[key] for y in sample_set]) for key in ('privateMiB','hostMiB','rendererMiB','gpuMiB','otherMiB')}
        heaps=[y['heap']/1048576 for y in frame_set if y['heap']]
        minutes.append(dict(minute=i+1,**values,JSHeapMiB=med(heaps) if heaps else None,dom=med([y['dom'] for y in frame_set]) if frame_set else None))
    result[stage]=dict(seconds=round(span,3),points=len(samples),changes=last['modelFrames']-first['modelFrames'],fps=round((last['modelFrames']-first['modelFrames'])/span,3),
      hz=round((last['channels']-first['channels'])/span,3),invalid=invalid,badLoads=count if stage!='devices' else None,minutes=minutes)
    if stage!='devices' and (invalid or count): result['ok']=False
result['maxPrivateMiB']=max(x['privateMiB'] for x in mem)
result['ok']=result['ok'] and not result['errors']
save(base/'summary.json',result)
print(json.dumps({s:{k:v for k,v in result.get(s,{}).items() if k!='minutes'} for s in ['loaded','devices','return']}),flush=True)
print('pass',result['ok'],'peak',result['maxPrivateMiB'],flush=True)
sys.exit(0 if result['ok'] else 1)