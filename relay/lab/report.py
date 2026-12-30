"""Assemble R1 without filling missing observations from a different release."""
from pathlib import Path
from score import grade, status, contract, load, save
from html import escape
import hashlib
import re
import sys

home = Path(__file__).resolve().parents[1]
base = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else home/'results'
root = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else home/'publish/v17'
old = home/'publish/v16a'
out = root/'评估'
out.mkdir(exist_ok=True)
frozen = 'a1e8b4954247f958485d711d86fabd3539c9eaf94ea89961cd2f3511d4992933'
metrics = {m['id']: m for m in contract['metrics']}
notes = []
engines = ('edge', 'webkit')


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None


if digest(home/'lab/contract.json') != frozen:
    raise ValueError('R1 目标文件校验失败')


def read(p, **expected):
    if not p.is_file():
        return {}
    try:
        record = load(p)
        if isinstance(record, dict) and all(v is not None and record.get(k) == v for k, v in expected.items()):
            return record
    except ValueError:
        pass
    notes.append(p.relative_to(base).as_posix() + ' 格式、版本或文件校验未通过，未计入。')
    return {}


def measured(tag, suite, key=None):
    info = read(base/tag/'summary.json')
    env = info.get('environment', {})
    if info and (env.get('contract') != frozen or env.get('suite') != suite or not env.get('page')
                 or key is not None and env.get('page') != key):
        notes.append(tag + ' 的页面、协议或测试类型不匹配，未计入。')
        return {}
    return info


def desktop(path, version):
    qa = read(path)
    if not qa:
        return None
    backend = qa.get('backend', '')
    if 'v'+version not in backend.splitlines():
        notes.append(path.relative_to(base).as_posix() + ' 桌面版本不匹配，未计入。')
        return None
    if not all(k in qa for k in ('joints', 'cards', 'issue')):
        return None
    return len(qa['joints']) == 6 and qa['cards'] == 5 and 'Qt 6' in backend and not qa['issue']


def release(tag, version, soak, delivery):
    folder = base/tag
    page, archive = delivery/'Relay.html', delivery/'Relay-Windows-x64.zip'
    key = digest(page)
    if not key:
        key = read(folder/'environment.json', contract=frozen, suite='series').get('page')
    series = measured(tag, 'series', key)
    key = key or series.get('environment', {}).get('page')
    data = read(folder/'data.json', page=key, version=version)
    v = dict(series.get('values', {}))
    v.update(data.get('values', {}))
    if page.is_file():
        v['A03'] = page.stat().st_size/1048576
    if archive.is_file():
        v['A04'] = archive.stat().st_size/1048576

    native = desktop(folder/'native/relay-qa.json', version)
    flows = [read(folder/f'check-{e}/flow.json', page=key, engine=e) for e in (*engines, 'cpu')]
    if all('external' in s for s in flows[:2]):
        v['A05'] = sum(len(s['external']) for s in flows[:2])
    if native is not None and all(isinstance(s.get('ok'), bool) for s in flows):
        v['A06'] = 25*(int(native)+sum(s['ok'] for s in flows))
    if 'fallbackHz' in flows[2]:
        v['C11'] = flows[2]['fallbackHz']
    a = data.get('annotations', {})
    if 'routing' in a and 'routePass' in a and all('blur' in s for s in flows):
        v['E01'] = 100*(a['routePass']+sum(bool(s['blur']) for s in flows))/(len(a['routing'])+len(flows))
    states = ('simulation', 'manual', 'pause', 'replay')
    if all(k in s.get('states', {}) for s in flows for k in states):
        v['F07'] = sum(not s['states'][k] for s in flows for k in states)
    layouts = [read(folder/f'layout-{e}.json', page=key, engine=e) for e in engines]
    for k in ('F01', 'F02', 'F03', 'F04', 'F06'):
        if all(not x.get('errors') and x.get('values', {}).get(k) is not None for x in layouts):
            v[k] = (min if k == 'F03' else max)(x['values'][k] for x in layouts)
    duration = measured(soak, 'soak', key) if key else {}
    for k in ('D05', 'D06', 'D07', 'D08', 'D09', 'D10'):
        if k in duration.get('values', {}):
            v[k] = duration['values'][k]
    if v.keys()-metrics.keys():
        raise ValueError('发现未知指标')
    return dict(tag=tag, version=version, hash=key, values=v, grade=grade(v), summary=series,
                soak=duration, node=data.get('node'))


current = release('v17', '0.17.0', 'soak17', root)
before = release('v16a', '0.16.1', 'soak16a', old)
v, g, key = current['values'], current['grade'], current['hash']
labels = {'v01':'初始分栏原型', 'v02':'按需刷新与复用', 'v03':'高密度网格试验', 'v04':'回退绘制开销',
          'v08':'金属装配与交互', 'v11':'恢复原机构外形', 'v12':'透光材质', 'v13':'双板内安装',
          'v14':'樱铠皮肤库', 'v14b':'镜头和分页过渡', 'v16a':'模型库、键鼠控制和镜头过渡', 'v17':'电机负载、材料与姿态对比'}
progress, durations, activity = {}, {}, {}
latest = {x['tag']: x for x in (before, current)}
for t, label in labels.items():
    s = latest[t]['summary'] if t in latest else measured(t, 'series')
    if s or t in latest:
        h = latest[t]['hash'] if t in latest else s['environment']['page']
        progress[t] = dict(values=s.get('values', {}), label=label, hash=h)
for suffix in ['8', '11', '12', '13', '14', '14b', '16a', '17']:
    t = 'v'+suffix.zfill(2)
    h = progress.get(t, {}).get('hash')
    soak, active = 'soak'+suffix, 'active'+suffix
    durations[soak] = latest[t]['soak'] if t in latest else measured(soak, 'soak', h) if h else {}
    if suffix in ('8', '12', '14b', '16a', '17'):
        activity[active] = read(base/active/'summary.json') if read(base/active/'environment.json', html=h) else {}

folder = base/'v17'
cad = root/'Relay-CAD.js'
component = dict(hash=digest(cad), MiB=cad.stat().st_size/1048576 if cad.is_file() else None)
models = root/'电机模型'
checks, aux = {}, {}
pairs = [
    ('双方案、关键帧和 30 列输出', 'compare-@/comparison.json', {'sha256':digest(root/'负载示例/六轴负载对照.html')}),
    ('负载分解、材料编辑、姿态对比与导出', 'load-@/loads.json', {'sha256':key}),
    ('七种材质、樱铠和状态岛', 'surface-@/finish.json', {'page':key}),
    ('电机切换与定位', 'motor-@/motor.json', {'input':key}),
    ('装配检视、导出和回读', 'review-@/sheet.json', {'html':digest(models/'装配检视.html')}),
    ('操作状态与键鼠释放', 'extra-@/extra.json', {'input':key}),
    ('视角连续性、中途改向和减少动效', 'motion-@.json', {'page':key}),
    ('键鼠映射、滚轮与模型重开', 'controls-@/controls.json', {'page':key}),
    ('模型导入、缺件、损坏保护与移除', 'catalog-@/catalog.json', {'html':key, 'cad':component['hash']}),
]
for _, pattern, expected in pairs:
    for e in engines:
        name = pattern.replace('@', e)
        aux[name] = read(folder/name, engine=e, **expected)
aux['camera/summary.json'] = read(folder/'camera/summary.json', hash=key)
aux['physics.json'] = read(folder/'physics.json', model=current['version'])
aux['glb.json'] = read(folder/'glb.json', glb=digest(models/'Relay-Arm.glb'), glass=digest(models/'Relay-Arm-Glass.glb'))
checks.update({name: record.get('ok') for name, record in aux.items()})
quick = read(folder/'escape.json', page=key)
checks['escape.json'] = quick.get('ok')
checks['native/relay-qa.json'] = desktop(folder/'native/relay-qa.json', current['version'])
for kind in ('portable', 'moved'):
    checks[kind+'/relay-qa.json'] = desktop(folder/kind/'relay-qa.json', current['version'])

for kind in ('native','portable','moved'):
    name=kind+'/loads-qa.json'
    aux[name]=read(folder/name)
    checks[name]=aux[name].get('ok')
for name in ('load/reference.json','load-timing.json'):
    aux[name]=read(folder/name)
    checks[name]=aux[name].get('ok')
for name,fields in [('sample-check.json',dict(sha256=key)),('mac-load/sample-check.json',dict(sha256=key)),('delivery.json',dict(page=key,mac=digest(root/'Relay-Mac.zip'),cad=component['hash']))]:
    aux[name]=read(folder/name,**fields)
    checks[name]=aux[name].get('ok')
audit=read(folder/'audit/采样与质量.json',sample=digest(root/'负载示例/01-姿态与转速.csv'),reference=digest(root/'负载示例/04-负载参考结果.csv'),native=digest(root/'Windows/RelayLoad.exe'),script=digest(home/'lab/verify_load_trace.py'))
checks['audit/采样与质量.json']=audit.get('ok')
source_check=read(folder/'source-check.json',source=digest(root/'Relay-源码与测试.zip'),page=key,cad=component['hash'])
checks['source-check.json']=source_check.get('ok')
active_load=read(base/'activeLoad17/summary.json') if read(base/'activeLoad17/environment.json',html=key) else {}
checks['continuous-load']=active_load.get('ok')
pack = dict(source_check=source_check,loads=dict(audit=audit,active=active_load,reference=aux['load/reference.json'],timing=aux['load-timing.json'],samples=aux['sample-check.json']),contract=contract, sha256=frozen, current=current, prior=before, iterations=progress,
            duration=durations, continuous=activity, checks=checks, cad=component,
            camera=aux['camera/summary.json'], excluded=notes)
save(out/'评估结果.json', pack)
for r in (current, before):
    a = r['grade']
    print('R1', r['version'], round(a['score'],3), 'pass', len(a['passed']), 'missing', a['missing'],
          'fail', a['fail'], 'P0', a['unmetP0'])
for note in notes:
    print(note)


def fmt(x):
    if x is None:
        return '缺测'
    if isinstance(x,int) or x==0:
        return str(x)
    if abs(x)<.01:
        return f'{x:.4g}'
    return f'{x:,.3f}'.rstrip('0').rstrip('.')


def row(xs, head=False, attrs=''):
    tag = 'th' if head else 'td'
    return '<tr '+attrs+'>'+''.join('<'+tag+'>'+str(x)+'</'+tag+'>' for x in xs)+'</tr>'


def table(titles, lines, ident=''):
    return '<div class="scroll"><table id="'+ident+'"><thead>'+row(titles,True)+'</thead><tbody>'+''.join(lines)+'</tbody></table></div>'


def badge(result):
    if result is None or isinstance(result, bool):
        result = 'missing' if result is None else 'pass' if result else 'fail'
    return '<i class="'+result+'">'+{'pass':'通过','missing':'缺测','fail':'未达标'}[result]+'</i>'


def version(tag):
    suffix = re.sub(r'^[a-z]+', '', tag)
    return '0.16.1' if suffix=='16a' else '0.14.1' if suffix=='14b' else '0.'+str(int(suffix))+'.0'


columns = ['编号','项目','级别','预期',before['version'],current['version'],'本版判定','如何测量']
details = []
for k, m in metrics.items():
    x = v.get(k)
    s = status(m,x)
    goal = m['op'].replace('<=','≤').replace('>=','≥')+' '+fmt(m['goal'])+' '+m['unit']
    if m.get('tolerance'):
        goal += ' ± '+str(m['tolerance'])
    details.append(row([k,m['name'],m['priority'],goal,fmt(before['values'].get(k)),fmt(x),badge(s),escape(m['definition'])],
                       attrs='data-status="'+s+'" data-level="'+m['priority']+'"'))
history = table(['版本','改动','启动 ms','模型 帧/s','切页 P95 ms','静止绘制 帧/s','静止 CPU 核','私有内存 MiB','切页增量 MiB'],
    [row([version(t),info['label']]+[fmt(info['values'].get(k)) for k in ('A01','C01','C08','C12','D02','D03','D04')])
     for t,info in progress.items()])
stability = table(['版本','分钟','时长 D05','收到帧数','进程或通信异常','时序异常','后台内存变化 MiB','录制终点 s'],
    [row([version(t),fmt(z.get('values',{}).get('D05')),badge(status(metrics['D05'],z.get('values',{}).get('D05'))),fmt(z.get('samples'))]
         +[fmt(z.get('values',{}).get(k)) for k in ('D06','D08','D07','D10')]) for t,z in durations.items()])
continuous = table(['版本','连续秒数','输入 Hz','模型 帧/s','波形 帧/s','头 30 秒 MiB','末 30 秒 MiB','峰值 MiB','M07'],
    [row([version(t)]+[fmt(z.get(k)) for k in ('seconds','inputHz','fps','plotHz','privateMiB_start','privateMiB_end','peakMiB')]
         +[badge(z.get('ok'))]) for t,z in activity.items()])
cards = ''.join(f'<article>{name}<b>{k["passed"]} / {k["n"]}</b><progress max="{k["n"]}" value="{k["passed"]}"></progress>'
                f'<small>{k["points"]:.2f} 分，权重 {contract["weights"][name]}%</small></article>' for name,k in g['suites'].items())
tests = table(['本版补充核对','Edge','WebKit'],
    [row([name]+[badge(checks[pattern.replace('@',e)]) for e in engines]) for name,pattern,_ in pairs])
camera = pack['camera']
extra = table(['本版专项检查','结论','本版记录'],[
    row(['采样率与称重影响',badge(checks['audit/采样与质量.json']),'逐组重力矩、解析五次轨迹与四档输入。<a href="负载估算复核.md">查看复核</a>']),
    row(['源码包独立重建',badge(checks['source-check.json']),'C++ 试验、前端测试、页面和 8 份示例重新生成']),
    row(['扭矩独立复算',badge(checks['load/reference.json']),fmt(aux['load/reference.json'].get('poses'))+' 组姿态，按动能与势能独立求解']),
    row(['负载计算耗时',badge(checks['load-timing.json']),'单帧 P95 '+fmt(aux['load-timing.json'].get('inc',{}).get('p95'))+' ms，整段 P95 '+fmt(aux['load-timing.json'].get('batch',{}).get('p95'))+' ms']),
    row(['示例、零件图册与跨端文件',badge(checks['sample-check.json']),'核对演示轨迹、重量与偏心件参考结果']),
    row(['四包与 Mac 包离线预览',badge(checks['delivery.json']),'ZIP、来源文件、键鼠与模型回读，Windows WebKit']),
    row(['Mac 包内六轴示例',badge(checks['mac-load/sample-check.json']),'从实发 Mac 包解压后在 Windows WebKit 复算']),
    row(['持续显示 250 g 偏心件和六轴负载',badge(active_load.get('ok')),fmt(active_load.get('seconds'))+' 秒，'+fmt(active_load.get('fps'))+' 帧/s，采样 '+fmt(active_load.get('inputHz'))+' Hz']),
    *[row([label,badge(checks[k+'/loads-qa.json']),'Qt 回放姿态、CSV 和参数格式']) for k,label in [('native','桌面负载自检'),('portable','免安装包负载自检'),('moved','迁移后负载自检')]],
    row(['放大后快速点电机，再按 Esc',badge(checks['escape.json']),fmt(len(quick.get('runs', [])))+' 次连续检查']),
    row(['Qt 镜头轨迹',badge(camera.get('ok')),'路径 {} 条，最少 {} 次更新，最长 {} ms，最大单步变化 {}'.format(
        *[fmt(camera.get(k)) for k in ('arcs','minChanges','maxMs','maxStep')]) if camera else '缺测']),
    row(['电机模型与质量',badge(checks['physics.json']),'，'.join(
        f"{escape(str(n))} 台配置 {fmt(a.get('count'))} 个姿态" for n,a in aux['physics.json'].get('mass',{}).items()) or '缺测']),
    row(['GLB 回读',badge(checks['glb.json']),'变换核对次数 '+fmt(aux['glb.json'].get('checks'))]),
    *[row([label,badge(checks[k+'/relay-qa.json']),k+'/relay-qa.json']) for k,label in
      [('native','Qt 桌面自检'),('portable','免安装包自检'),('moved','迁移后自检')]]])
smooth = []
for e in engines:
    arcs = [x for x in aux[f'motion-{e}.json'].get('arcs',[]) if not x.get('reduced') and 'smooth' in x]
    smooth.append(('Edge' if e=='edge' else 'WebKit')+' '+(str(sum(bool(x['smooth']) for x in arcs))+' / '+str(len(arcs)) if arcs else '缺测'))
duration = v.get('D05')
goal = metrics['D05']['goal']
duration_text = f'本版缺少可核对的后台长稳记录，尚未证明连续运行 {goal} 分钟。'
if duration is not None:
    verdict = '达到' if status(metrics['D05'],duration)=='pass' else '未达到'
    duration_text = f'本版后台长稳记录为 {fmt(duration)} 分钟，{verdict} {goal} 分钟的时长要求。'
spec = current['summary'].get('display',{})
env = current['summary'].get('environment',{})
machine = ' · '.join(str(x) for x in [env.get('platform'),env.get('bits'),spec.get('backend','').split('\n')[0],
    'Node '+current['node'] if current['node'] else None,
    f"{spec['width']} × {spec['height']}" if 'width' in spec and 'height' in spec else None,
    'DPR '+fmt(spec.get('dpr'))] if x)
facts = '，'.join(label+' '+(fmt(val)+unit if val is not None else '缺测') for label,val,unit in [
    ('模型提交速率',v.get('C01'),' 帧/s'),('启动中位数',v.get('A01'),' ms'),('稳态私有内存 P95',v.get('D03'),' MiB'),
    ('Windows 完整包',v.get('A04'),' MiB'),('单个 HTML',v.get('A03'),' MiB'),('按需加载的 STEP 组件',component['MiB'],' MiB')])
misses = '、'.join(k+' '+metrics[k]['name'] for k in g['fail']+g['missing']) or '无'
context = dict(version=current['version'], prior=before['version'], score=f"{g['score']:.2f}",
    status='达到本轮目标' if g['meets'] else '尚未达到验收条件', count=len(g['passed']), total=len(metrics),
    missing=len(g['missing']), miss=len(g['fail']), hard='、'.join(g['unmetP0']) or '无', hash=key or '缺测',
    cad=component['hash'] or '缺测', cards=cards, details=table(columns,details,'metrics'), history=history,
    stability=stability, continuous=continuous, tests=tests, extra=extra, facts=facts, smooth='，'.join(smooth),
    environment=escape(machine), device=escape(spec.get('rasterizer') or '渲染器缺测'), failed=escape(misses),
    duration=duration_text, exclusions=escape(' '.join(notes)), frozen=contract['frozen_utc'])
template = (home/'lab/report.html').read_text(encoding='utf8')
page = re.sub(r'@(\w+)@',lambda m:str(context[m[1]]),template)
(out/'评估报告.html').write_text(page,encoding='utf8')
