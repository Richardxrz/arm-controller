"""Repeatable local performance driver. No networking or desktop screenshots."""
from pathlib import Path
import argparse, sys, math, time, xml.sax.saxutils, datetime, os, subprocess, platform, json, shutil, hashlib, statistics, psutil
HOME=Path(__file__).resolve().parent
ROOT=HOME.parent
CONTRACT=json.loads((HOME/'contract.json').read_text(encoding='utf-8'))
def sha(f):
    return hashlib.sha256(Path(f).read_bytes()).hexdigest()
def stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds')
def save(p,data):
    p.write_text(json.dumps(data,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf8')
def pose(t):
    a=math.sin
    return [-14+8*a(1.11*t+.38)+3*a(2.2*t+.3),25+4.6*a(.84*t+.9)+2.3*a(1.84*t-1.3),
        14+6.2*a(.93*t+2.3)+3.5*a(1.42*t+.1),-23+10*a(1.53*t+1.9)+4*a(.93*t+1.1),
        -9+12*a(1.28*t+2.3)+3*a(2.45*t),7+14*a(1.36*t-.86)+6*a(2.1*t+.3)]
def options(par,mode):
    formal=CONTRACT['normal']
    seconds=par.minutes*60
    full=mode=='full'
    seeks=[round(((i*57+12)%119)*.1,1) for i in range(formal['seek_count'] if full else 4)]
    return dict(mode=mode,width=par.width,height=par.height,theme=par.theme,one=par.one,warm=formal['warmup_seconds'] if full else 1.0,steady=formal['steady_seconds'] if full else 4.,idle=8 if full else 2.5,seconds=seconds,
        timeout=(seconds+120 if mode=='soak' else 190 if full else 75),
        slides=formal['input_count'] if full else 8,switches=formal['changes'] if full else 4,seeks=[[v,pose(v)] for v in seeks])
def make_resource(qt,html,folder):
    markup='<RCC><qresource prefix="/ui"><file alias="index.html">'+xml.sax.saxutils.escape(html.resolve().as_posix())+'</file></qresource></RCC>'
    path=folder/'page.qrc';path.write_text(markup,encoding='utf8')
    rcc=qt/'bin'/('rcc.exe' if os.name=='nt' else 'rcc')
    subprocess.run([rcc,'--binary','--no-compress','-o',folder/'page.rcc',path],check=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    return folder/'page.rcc'
def tree_sample(p,seen):
    cpu=0.;private=0;rss=0;count=0;known=True
    try:group=[p,*p.children(recursive=True)]
    except psutil.Error:return None
    for child in group:
        try:
            with child.oneshot():
                ident=(child.pid,child.create_time()); t=child.cpu_times(); m=child.memory_info()
                total=t.user+t.system
                if ident in seen:cpu+=max(total-seen[ident],0)
                seen[ident]=total
                if not hasattr(m,'private'):known=False
                private+=getattr(m,'private',0)
                rss+=m.rss;count+=1
        except psutil.Error:continue
    if count==0:return None
    return dict(cpuSeconds=cpu,privateMiB=round(private/1048576,4) if known else None,rssMiB=round(rss/1048576,4),processes=count)
def launch(exe,resource,probe,cfg,folder,qt):
    folder.mkdir(exist_ok=True,parents=True)
    state=folder/'state';state.mkdir(exist_ok=True)
    env={**os.environ,'PATH':str(qt/'bin')+os.pathsep+os.environ['PATH'],'APPDATA':str(state),'LOCALAPPDATA':str(state),'TEMP':str(state),'TMP':str(state),'QT_FORCE_STDERR_LOGGING':'1'}
    for item in ['QTWEBENGINE_REMOTE_DEBUGGING','QTWEBENGINE_CHROMIUM_FLAGS','QT_QUICK_BACKEND','QT_QPA_PLATFORM','QT_SCALE_FACTOR']:
        env.pop(item,None)
    if os.name=='nt':env['QT_PLUGIN_PATH']=str(qt/'plugins')
    logfile=folder/'trace.ndjson'
    save(folder/'settings.json',cfg)
    started=stamp()
    stderr=(folder/'qt.log').open('wb')
    begin=time.monotonic()
    process=subprocess.Popen([exe,resource,probe,folder/'settings.json',logfile],cwd=folder,env=env,stdout=stderr,stderr=stderr,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    proc=psutil.Process(process.pid)
    readiness=None;seen={};previous=begin;sampleAt=begin+.4;errors=[]
    phase='load';observed=False;cursor=0;buf=b'';beat=-1
    with (folder/'resources.ndjson').open('w',encoding='utf8') as fp:
        while process.poll() is None:
            if logfile.exists():
                try:
                    with logfile.open('rb') as fh:
                        fh.seek(cursor);buf+=fh.read();cursor=fh.tell()
                    while b'\n' in buf:
                        raw,buf=buf.split(b'\n',1)
                        row=json.loads(raw);what=row['type']
                        if what=='ready' and readiness is None:readiness=(time.monotonic()-begin)*1000
                        if what=='phase':phase=row['name']
                        if what=='visibility':phase='awake' if row['show'] else 'background'
                        if what=='beat' and int(row['s']/300)>beat:
                            beat=int(row['s']/300);print(f"{stamp()} endurance {row['s']:.1f}s, {row['channels']} received, {row['broken']} bad, limit {row.get('limit')}",flush=True)
                        if what in ('error','fault','render-exit','console-error','invalid-json','timeout'):errors.append(row)
                except PermissionError:pass
            current=time.monotonic()
            if current>=sampleAt:
                sample=tree_sample(proc,seen)
                if sample:
                    wall=current-previous;sampleAt=current+.5
                    if observed:sample.update(cpuCores=round(sample['cpuSeconds']/wall,6))
                    sample.update(ms=round(1000*(current-begin),2),dt=round(wall,5),phase=phase)
                    previous=current;observed=True
                    fp.write(json.dumps(sample,separators=(',',':'))+'\n');fp.flush()
            if current-begin>cfg['timeout']+18:
                # Abort only this test instance in case of a hung renderer.
                process.terminate()
                errors.append({'type':'timeout','source':'parent'})
                break
            try:process.wait(timeout=(.012 if readiness is None else .19 if cfg['mode']=='soak' else .085))
            except subprocess.TimeoutExpired:pass
    code=process.wait(timeout=15)
    stderr.close()
    duration=time.monotonic()-begin
    rows=[json.loads(l) for l in logfile.read_text(encoding='utf8').splitlines()] if logfile.exists() else []
    end=next((x for x in rows if x['type']=='done'),{})
    ok=code==0 and end and not errors and not end.get('errors')
    stat=dict(started=started,finished=stamp(),mode=cfg['mode'],wall_s=round(duration,4),startMs=round(readiness,3) if readiness else None,code=code,ok=bool(ok),errors=errors)
    save(folder/'run.json',stat)
    print(folder.name,cfg['mode'],stat['startMs'],'ms,',round(duration,1),'s, exit',code,'status',stat['ok'],flush=True)
    if not ok:print('last',str(rows[-1])[:500] if rows else 'no trace',str(errors)[:280],flush=True)
    return bool(ok)
def main():
    p=argparse.ArgumentParser()
    p.add_argument('html',type=Path);p.add_argument('output',type=Path)
    p.add_argument('--qt',type=Path,default=Path(os.environ.get('QTDIR','../terminal/Qt/6.10.3/msvc2022_64')))
    p.add_argument('--host',type=Path,default=Path('bench-build/bench_host.exe' if os.name=='nt' else 'bench-build/bench_host'))
    p.add_argument('--mode',choices=['series','full','soak','smoke','short','capture','start'],default='series')
    p.add_argument('--minutes',type=float,default=91)
    p.add_argument('--width',type=int,default=1280);p.add_argument('--height',type=int,default=720)
    p.add_argument('--theme',default='default');p.add_argument('--one',action='store_true')
    args=p.parse_args()
    qt=args.qt.resolve();exe=args.host.resolve();out=args.output.resolve();html=args.html.resolve()
    probe=HOME/'probe.js'
    out.mkdir(exist_ok=True,parents=True)
    if (out/'environment.json').exists():raise SystemExit('Choose a fresh results folder to preserve existing runs.')
    print('lab',args.mode,'started',stamp(),flush=True)
    res=make_resource(qt,html,out)
    save(out/'environment.json',dict(contract=sha(HOME/'contract.json'),page=sha(html),probe=sha(probe),host=sha(exe),suite=args.mode,initiated=stamp(),python=sys.version.split()[0],platform=platform.platform(),bits=platform.machine(),logical=psutil.cpu_count(),ramGiB=round(psutil.virtual_memory().total/2**30,2)))
    modes=['full','start','full','start','full'] if args.mode=='series' else [args.mode]
    good=[]
    for i,m in enumerate(modes):
        cfg=options(args,m)
        good.append(launch(exe,res,probe,cfg,out/('run-'+str(i+1)),qt))
        if i==0 and not good[-1]:break
    if not all(good):raise SystemExit(1)
if __name__=='__main__':main()
