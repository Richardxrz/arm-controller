"""Read axis positions after each presented animation callback in an isolated Qt host."""
from pathlib import Path
import json,os,sys,hashlib
import runner as r
page=Path(sys.argv[1]).resolve();folder=Path(sys.argv[2]).resolve()/'camera'
folder.mkdir(exist_ok=False,parents=True)
host=Path('bench-build/bench_host.exe').resolve()
qt=Path(os.environ.get('QTDIR','../terminal/Qt/6.10.3/msvc2022_64')).resolve()
resource=r.make_resource(qt,page,folder)
probe=folder/'watch.js'
probe.write_text("""(()=>{
  const send=(type,entry={})=>console.info('@@RELAY/'+JSON.stringify({type,...entry}))
  const tick=()=>new Promise(r=>requestAnimationFrame(r))
  const wait=n=>new Promise(r=>setTimeout(r,n))
  const el=s=>document.querySelector(s)
  const axes=()=>Array.from(document.querySelectorAll('.axes line')).flatMap(x=>['x2','y2'].map(k=>Number(x.getAttribute(k))/22))
  const delta=(a,b)=>Math.max(...a.map((x,k)=>Math.abs(x-b[k])))
  const view=s=>{const picker=el('select[aria-label=观察视角]');picker.value=s;picker.dispatchEvent(new Event('change',{bubbles:true}))}
  async function measure(start,goal,cut=''){
    let stamp=performance.now(),t=stamp,redirect=0,before=null,previous=axes(),seq=[[0,...previous]]
    let jumps=[]
    view(goal)
    while(performance.now()-stamp<2400){
      await tick()
      t=performance.now()-stamp
      const a=axes(),gap=delta(a,previous)
      if(gap>.00001){jumps.push(gap);seq.push([t,...a]);previous=a}
      if(cut&&!redirect&&jumps.length>1&&t>=170){before=a;redirect=t;view(cut)}
      if(t-redirect>=700&&t-seq.at(-1)[0]>83)break
    }
    send('arc',{start,goal,cut,redirect,before,seq,steps:jumps.length,max:Math.max(...jumps),duration:seq.at(-1)[0]})
  }
  async function run(){
    while(!el('.viewport canvas')||el('.top-actions .primary').disabled)await tick()
    await wait(710)
    send('ready')
    const names=['斜视','正视','侧视','俯视']
    // Euler cycle containing each directed pair once, ending where it started.
    const order=[0,1,2,0,3,1,0,2,3,2,1,3,0]
    for(let i=1;i<order.length;i++)await measure(names[order[i-1]],names[order[i]])
    await measure('斜视','侧视','俯视')
    send('done')
  }
  addEventListener('DOMContentLoaded',()=>run().catch(e=>send('fault',{error:String(e)})))
})()""",encoding='utf8')
ok=r.launch(host,resource,probe,dict(mode='camera',timeout=55,width=1280,height=720),folder/'run-1',qt)
arcs=[json.loads(row) for row in (folder/'run-1/trace.ndjson').read_text(encoding='utf8').splitlines() if json.loads(row)['type']=='arc']
assert ok and len(arcs)==13
seq=arcs[:-1];last=arcs[-1]
outputs={a['goal']:a['seq'][-1][1:] for a in seq}
D=lambda a,b:max(abs(x-y) for x,y in zip(a,b))
assert len({(a['start'],a['goal']) for a in seq})==12
reached=max(D(a['seq'][-1][1:],outputs[a['cut'] or a['goal']]) for a in arcs)
summary={'hash':r.sha(page),'arcs':len(seq),'minChanges':min(a['steps'] for a in seq),'maxStep':max(a['max'] for a in arcs),'minMs':min(a['duration'] for a in seq),'maxMs':max(a['duration'] for a in seq),'redirectedAt':last['redirect'],'redirectEndMs':last['duration'],'maxEndpointDelta':reached}
summary['ok']=bool(summary['minChanges']>=6 and summary['maxStep']<.5 and 300<=summary['minMs']<=summary['maxMs']<=750 and reached<.0001 and last['redirect'] and D(last['seq'][0][1:],last['before'])>.01 and D(last['before'],outputs[last['goal']])>.01)
r.save(folder/'summary.json',summary)
print(summary)
sys.exit(0 if summary['ok'] else 1)
