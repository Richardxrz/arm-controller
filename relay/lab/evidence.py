"""Bundle only the intended measurement records, excluding profiles and caches."""
import sys,hashlib,zipfile,json
from pathlib import Path
base=Path(sys.argv[1]).resolve(); folder=Path(sys.argv[2]).resolve()
file=folder/'实验数据.zip'
names={'summary.json','data.json','environment.json','run.json','resources.ndjson','trace.ndjson','settings.json','layout-edge.json','layout-webkit.json','motion-edge.json','motion-webkit.json','glb.json','physics.json','flow.json','flow-layer-events.json','flow-queued-events.json','motor.json','extra.json','sheet.json','finish.json','relay-qa.json','node-tests.txt','controls.json','catalog.json','escape.json','cad-qa.json','delivery.json','loads.json','reference.json','loads-qa.json','load-timing.json','sample-check.json','comparison.json','source-check.json','采样与质量.json','称重影响.csv'}
wanted='v01 v02 v03 v04 v08 v11 v12 v13 v14 v14b v16a soak8 soak11 soak12 soak13 soak14 soak14b soak16a active8 active12 active14b active16a v17 active17 activeLoad17 soak17'.split()
checks={}
with zipfile.ZipFile(file,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
    for tag in wanted:
        for p in sorted((base/tag).rglob('*')):
            if p.name not in names or not p.is_file():continue
            if set(p.relative_to(base/tag).parts)&{'state','cache','demo','qtstate','winstate','profile','local'}:continue
            parts=p.relative_to(base/tag).parts
            if len(parts)>2 and not (tag in ('v16a','v17') and parts[:-1]==('camera','run-1') and
                                    p.name in {'trace.ndjson','resources.ndjson','settings.json','run.json'}):continue
            b=p.read_bytes()
            if b'\\Users\\' in b or b'/Users/' in b or b'github_pat_' in b or b'ghp_' in b:continue
            name='results/'+p.relative_to(base).as_posix()
            z.writestr(name,b);checks[name]=hashlib.sha256(b).hexdigest()
    for e in ['contract.json','冻结记录.txt','评估结果.json','验收方案.md','附加检查.md','负载估算复核.md','称重影响.csv','采样与质量.json']:
        z.write(folder/e,e)
    for e in ['镜头复测.md','复测.md']:
        z.write(Path(__file__).with_name(e),e)
    z.writestr('记录校验.json',json.dumps(checks,ensure_ascii=False,indent=2))
with zipfile.ZipFile(file) as z:
    assert z.testzip() is None
print('records',len(checks),'bytes',file.stat().st_size)
