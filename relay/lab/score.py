"""Read-only evaluation against the frozen contract. Empty measurements stay empty."""
from pathlib import Path
from statistics import median,mean
import sys,math,hashlib,json,csv
HOME=Path(__file__).resolve().parent
def load(path):return json.loads(Path(path).read_text(encoding='utf8'))
def lines(path):return [json.loads(s) for s in Path(path).read_text(encoding='utf8').splitlines() if s.strip()]
def save(path,payload):Path(path).write_text(json.dumps(payload,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf8')
contract=load(HOME/'contract.json')
def pct(values,q=.95):
    if not values:return None
    return sorted(values)[max(0,math.ceil(len(values)*q)-1)]
def cpu(rows,phase):
    r=[x for x in rows if x.get('phase')==phase and 'cpuCores' in x]
    if len(r)<3:return None
    # The first observation overlaps the preceding phase.
    return sum(x['cpuSeconds'] for x in r[1:])/sum(x['dt'] for x in r[1:])
def priv(rows,phase,tail=False):
    seq=[x['privateMiB'] for x in rows if x.get('phase')==phase and x.get('privateMiB') is not None]
    if tail:seq=seq[-5:]
    return seq if len(seq)>2 else []
def summary(run):
    events=lines(run/'trace.ndjson')
    stats=load(run/'run.json')
    resources=lines(run/'resources.ndjson')
    bytype={r['type']:r for r in events}
    if not stats['ok'] or not bytype.get('done'):
        raise ValueError('Missing or abnormal run: '+str(run))
    s=bytype['series']; end=bytype['done']; frames=s['frames']
    if s['span']<29500 or len(frames)<5:raise ValueError('Insufficient steady frames')
    intervals=end['nativeGaps']
    moves=bytype['sliders']; swaps=bytype['navigation']['times']; seeks=bytype['seeks']['seeks']
    check=contract['normal']
    if len(moves['ui'])<check['input_count'] or len(swaps)<check['changes'] or len(seeks)<check['seek_count']:
        raise ValueError('Missing interactions')
    idle=bytype['idle'];before=priv(resources,'before-swap',True);after=priv(resources,'after-swap',True)
    values={
      'B01':abs(end['steadyHz']-100) if len(intervals)>0 else None,'B02':pct(intervals),'B03':pct(intervals,.99),
      'B04':end['nativeErrors'] if end['nativeFrames']>0 else None,
      'B09':end['broken'] if end['channels']>100 and s['steadyRows']>100 else None,'B10':pct(s['batches']),
      'C01':s['fps'],'C02':pct(frames),'C03':pct(frames,.99),'C04':sum(x>34 for x in frames)*100/len(frames),
      'C05':s['chartHz'],'C06':pct(moves['ui']),'C07':pct(moves['pose']) if (moves['observed'] and all(moves['matrix'])) else None,
      'C08':pct([x[1] for x in swaps]),'C09':pct(seeks),'C10':end['timeouts'],
      'C12':(idle['deltaModel']+idle['deltaPlot'])*1000/idle['elapsed'],
      'C13':len(s['long'])*30000/s['span'] if s['long'] is not None else None,
      'D01':cpu(resources,'steady'),'D02':cpu(resources,'idle'),'D03':pct(priv(resources,'steady')),
      'D04':median(after)-median(before) if before and after else None,
    }
    notes=dict(steadyHz=end['steadyHz'],steadyFrames=end['steadyFrames'],channelFrames=s['steadyRows'],rafHz=s['rafHz'],sampleMax=max(intervals),frameMax=max(frames),
     over100=sum(x>100 for x in frames),swapMedian={str(i):median(x[1] for x in swaps if x[0]==i) for i in range(4)},submissionCount=len(frames)+1,
     idleModel=idle['deltaModel']*1000/idle['elapsed'],idleChart=idle['deltaPlot']*1000/idle['elapsed'],beforeMiB=before,afterMiB=after,startMs=stats['startMs'])
    return values,notes
def series(root):
    runs=[root/('run-'+str(i)) for i in range(1,6)]
    settings=[load(r/'settings.json') for r in runs]
    assert [x['mode'] for x in settings]==['full','start','full','start','full']
    stats=[load(r/'run.json') for r in runs]
    if not all(x['ok'] and x['startMs'] for x in stats): raise ValueError('Failed startup')
    if load(root/'environment.json')['contract']!=hashlib.sha256((HOME/'contract.json').read_bytes()).hexdigest():raise ValueError('Changed target definitions')
    starts=[x['startMs'] for x in stats]
    raw=[summary(r) for r in runs[::2]]
    rows=[x[0] for x in raw]
    values={'A01':median(starts),'A02':pct(starts)}
    for k in rows[0]:
        x=[r[k] for r in rows]
        values[k]=None if None in x else sum(x) if k in ('B04','B09','C10') else median(x)
    return dict(values=values,runValues=rows,notes=[x[1] for x in raw],launch=starts,environment=load(root/'environment.json'),display=next(x for x in lines(runs[0]/'trace.ndjson') if x['type']=='ready'))
def endurance(root):
    run=root/'run-1'
    events=lines(run/'trace.ndjson');resources=lines(run/'resources.ndjson')
    beats=[e for e in events if e['type']=='beat']
    if not beats:raise ValueError('No heartbeat')
    last=events[-1]
    began=next(e['ms'] for e in events if e['type']=='soak-start')
    elapsed=last.get('seconds',beats[-1]['s'])
    initial=[x['privateMiB'] for x in resources if x['phase']=='background' and x['privateMiB'] is not None and 300<=(x['ms']-began)*.001<=600]
    final=[x['privateMiB'] for x in resources if x['phase']=='background' and x['privateMiB'] is not None and elapsed-300<=(x['ms']-began)*.001<=elapsed]
    missed=sum(1 for x,y in zip(beats,beats[1:]) if y['s']-x['s']>30 or y['s']-x['s']>3 and y['channels']<=x['channels'])
    errors=sum(e['type'] in ['error','fault','render-exit','timeout','invalid-json','console-error'] for e in events)+missed
    errors+=int(last['type']!='done')
    if last['type']=='done':errors+=int(not load(run/'run.json')['ok'])
    gapCount=max(last.get('broken',0),last.get('nativeErrors',0)) if beats[-1]['channels']>0 else None
    moments=[x for x in events if x['type']=='record-check']
    limit=moments[-1]['seconds'] if moments and moments[-1]['clips']>1 and not moments[-1]['recording'] else None
    return dict(values={'D05':elapsed/60,'D06':errors,'D07':median(final)-median(initial) if initial and final else None,'D08':gapCount,'D09':cpu(resources,'background'),'D10':limit},
        heartbeatCount=len(beats),activeWindows=sum(1 for x in events if x['type']=='visibility' and x.get('show')),samples=last.get('channels'),nativeFrames=last.get('nativeFrames'),recLimit=limit,
        initialMiB=median(initial) if initial else None,finalMiB=median(final) if final else None,peakMiB=max((e.get('privateMiB',0) or 0) for e in resources),seenErrors=errors,mode=last['type'],environment=load(root/'environment.json'))
def status(m,v):
    if v is None:return 'missing'
    if not isinstance(v,(float,int)) or not math.isfinite(v):raise ValueError('Expected finite result')
    delta=v-m['goal']
    tol=m.get('tolerance',0)
    return 'pass' if ({'<=':delta<=tol,'>=':delta>=-tol,'=':abs(delta)<=tol}[m['op']]) else 'fail'
def grade(values):
    suites={};total=0;hard=[];missing=[];fail=[];passed=[]
    for name,weight in contract['weights'].items():
        subset=[x for x in contract['metrics'] if x['suite']==name]
        got=0
        for x in subset:
            k=x['id'];result=status(x,values.get(k))
            if result=='pass':got+=1;passed.append(k)
            elif result=='missing':missing.append(k)
            else:fail.append(k)
            if result!='pass' and x['priority']=='P0':hard.append(k)
        total+=weight*got/len(subset)
        suites[name]=dict(passed=got,n=len(subset),points=weight*got/len(subset))
    return dict(score=total,suites=suites,unmetP0=hard,missing=missing,fail=fail,passed=passed,meets=not hard and total>=90)
if __name__=='__main__':
    for f in sys.argv[1:]:
        p=Path(f)
        result=endurance(p) if load(p/'environment.json')['suite']=='soak' else series(p)
        save(p/'summary.json',result)
        print(p.name, {k:round(v,3) if v is not None else None for k,v in result['values'].items()})
