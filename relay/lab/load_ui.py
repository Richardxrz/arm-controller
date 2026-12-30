"""两种浏览器离线核对负载面板。输入为本地生成的虚拟轨迹。"""
import hashlib,json,sys,os,time,math,csv,io
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
html=Path(sys.argv[1]).resolve()
engine=sys.argv[3] if len(sys.argv)>3 else 'webkit'
out=Path(sys.argv[2]).resolve()/('load-'+engine)
out.mkdir(parents=True,exist_ok=True)
trace=dict(sha256=hashlib.sha256(html.read_bytes()).hexdigest(),engine=engine,ok=False,cases=[],errors=[],network=[])
def step(v):
    print(v,flush=True)
    trace['cases'].append(v)
def near(x,y,eps=1e-6):
    assert abs(x-y)<eps,(x,y)
def test():
    page.goto(html.as_uri())
    wait=page.wait_for_timeout
    el=page.locator
    def b(name):return page.get_by_role('button',name=name,exact=True)
    def click(name):b(name).click()
    def save(name,action):
        with page.expect_download(timeout=18000) as action_result:
            click(action)
        item=action_result.value
        assert item.suggested_filename.startswith('Relay-Load')
        item.save_as(out/name)
        return (out/name).read_bytes().decode('utf8')
    def capture(name):
        wait(200);page.screenshot(path=out/(name+'.png'),timeout=18000)
    def number(i):
        return float(el('.tab .load-value').nth(i).get_attribute('data-nm'))
    def mark(i,x):
        click('精确输入 J%d 角度'%i)
        el('.degree-input').fill(str(x))
        el('.degree-input').press('Enter')
        expect(el('.degree-input')).to_have_count(0)
    def openpane(name):
        click('负载分析')
        if name!='扭矩分解':click(name)
    def value(name,v):
        field=page.get_by_label(name,exact=True)
        field.fill(str(v));field.press('Tab')
    def size(w,h):
        page.set_viewport_size({'width':w,'height':h});wait(260)
    def csvdata(t):
        rows=list(csv.DictReader(io.StringIO(t)))
        assert len(rows)>1 and len(rows[0])==59
        assert all(r['J2_rated_pct']=='' and float(r['J2_peak_ref_Nm']) in (31.7,34.4) for r in rows)
        assert all(r['mode']!='1' or r['J0_motion_Nm']!='' for r in rows)
        assert all(r['mode']=='1' or r['J0_motion_Nm']=='' for r in rows)
        assert all(abs(float(r['J%d_output_Nm'%j])-float(r['J%d_gravity_Nm'%j])-float(r['J%d_motion_Nm'%j] or 0))<1.6e-6 for r in rows for j in range(6))
        return rows
    page.wait_for_selector('.joint output')
    page.evaluate('document.fonts.ready')
    wait(800)
    click('电机模型')
    el('.drive-list button').nth(2).click()
    assert all(t in el('dialog.drives').inner_text() for t in ['535 g','31.7','34.4','N6014B','54.2'])
    capture('im6014')
    click('关闭')
    click('电机负载')
    expect(el('.tab .load-value')).to_have_count(6)
    wait(500)
    assert el('.tab .load-value').nth(0).get_attribute('data-mode')=='1'
    assert abs(number(0))>.000001
    expect(el('.plot canvas')).to_have_attribute('aria-label','六轴输出扭矩估算，单位牛米')
    capture('main')
    step('原装 J2 型号、运动项和六轴曲线')
    for j in range(6):mark(j,0)
    wait(420)
    v0=[number(i) for i in range(6)]
    near(v0[0],0)
    openpane('姿态对比')
    click('记下当前姿态')
    click('完成')
    mark(1,50)
    wait(400)
    assert abs(v0[1]-number(1))>.5
    openpane('姿态对比')
    assert '50.0°' in el('.compare-table').inner_text()
    assert '已记录姿态' in el('.load-dialog').inner_text()
    capture('poses')
    click('改用零位')
    click('末端载荷')
    click('试算 250 g 偏心件')
    capture('offset')
    click('应用参数')
    expect(el('.tab .payload-mark')).to_be_visible()
    wait(260)
    step('角度编辑、静态对比和随动的外载重心')
    click('分析 J2 电机负载')
    expect(el('.load-table button[data-axis="2"]')).to_have_attribute('aria-pressed','true')
    assert '未列出' in el('.load-dialog').inner_text()
    capture('detail')
    click('零件质量')
    assert '275 g' in el('.mass-totals').inner_text()
    capture('materials')
    value('玻纤板厚',2)
    assert '138 g' in el('.mass-totals').inner_text()
    value('玻纤板厚',4)
    click('随 J1')
    el('.mass-list button').filter(has_text='肘部电机').click()
    assert '535' in el('.mass-list').inner_text()
    expect(page.get_by_label('估算材质',exact=True)).to_be_disabled()
    value('整组质量',571)
    assert '指定质量' in el('.mass-list').inner_text()
    click('恢复此组')
    click('随 J4')
    assert 'M2006' in el('.mass-list').inner_text() and '90.0 g' in el('.mass-list').inner_text()
    click('随 J3')
    el('.mass-list button').filter(has_text='前臂垫柱').click()
    page.get_by_label('估算材质',exact=True).select_option('al')
    value('整组质量',31)
    click('末端载荷')
    value('J5 外部传动比',2)
    exported=save('profile.json','导出参数')
    profile=json.loads(exported)['settings']
    assert profile['ratio']==2 and 31 in profile['grams'].values() and 'al' in profile['kind'].values()
    click('重置参数')
    click('确认重置全部参数')
    el('.profile-actions input').set_input_files({'name':'bad.json','mimeType':'application/json','buffer':b'{}'})
    expect(el('.profile-actions [role=status]')).to_contain_text('不匹配')
    el('.profile-actions input').set_input_files(out/'profile.json')
    expect(el('.profile-actions [role=status]')).to_contain_text('已读入')
    click('应用参数')
    openpane('动作峰值')
    click('查看 J1 峰值时刻')
    assert '扭矩分解' in el('.load-dialog').inner_text()
    x=csvdata(save('live.csv','导出负载 CSV'))
    assert all(r['payload_g']=='250.000000' and r['j5_external_ratio']=='2.000000' for r in x)
    assert any(r['mode']=='4' for r in x)
    assert max(abs(float(r['J1_motion_Nm'] or 0)) for r in x)<.5
    click('完成')
    step('分组改重、模板导入导出、跳变与六轴 CSV')
    page.reload()
    page.wait_for_selector('.joint output')
    click('电机负载')
    expect(b('设置末端载荷')).to_contain_text('250')
    click('切换主题');wait(350)
    size(1440,900)
    capture('night')
    click('数据回放');wait(360)
    click('电机负载')
    click('负载分析')
    click('重置参数');click('确认重置全部参数');click('应用参数')
    openpane('动作峰值')
    capture('peaks')
    rows=csvdata(save('clip.csv','导出负载 CSV'))
    assert len(rows)==1201
    assert len([r for r in rows if r['mode']=='1'])==1195
    assert set(float(r['J2_peak_ref_Nm']) for r in rows)=={31.7,34.4}
    assert abs(float(rows[150]['J1_output_Nm'])+5.696963638)<1e-6
    click('查看 J1 峰值时刻')
    wait(230)
    near(float(el('.transport input').input_value()),1.5)
    near(number(1),float(rows[150]['J1_output_Nm']))
    capture('replay')
    click('播放片段')
    wait(310)
    click('负载分析')
    expect(b('播放片段')).to_have_count(1)
    click('末端载荷');click('只看重力')
    click('应用参数')
    assert el('.tab .load-value').nth(0).get_attribute('data-mode')=='0'
    near(number(0),0)
    step('刷新持久化、回放定位、两种方向峰值、只看重力')
    for width,height in [(1536,864),(1280,720),(1100,640),(1024,768),(800,600),(390,844)]:
        size(width,height)
        el('.tab .joints').scroll_into_view_if_needed()
        bad=el('.tab .joints').evaluate("""e=>[...e.querySelectorAll('.joint-label,.load-foot,.panel-head,.load-value,.load-pct')].filter(x=>x.scrollWidth>x.clientWidth+2).map(x=>[x.className,x.scrollWidth,x.clientWidth])""")
        if bad:print('bounds',width,height,bad[:3],flush=True)
        assert not bad
    openpane('零件质量')
    capture('small')
    click('完成')
    step('六种窗口尺寸和两套配色')
    assert not trace['errors'] and not trace['network']
    trace.update(ok=True,demo_frames=len(rows),live_frames=len(x),j1_peak_nm=float(rows[150]['J1_output_Nm']),modeled_kg=float(rows[0]['modeled_mass_kg']))
with sync_playwright() as pw:
    browser=pw.webkit.launch() if engine=='webkit' else pw.chromium.launch(channel='msedge',args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-first-run'])
    page=browser.new_page(viewport={'width':1440,'height':900},locale='zh-CN',accept_downloads=True)
    page.context.set_offline(True);page.set_default_timeout(12000)
    page.on('pageerror',lambda e:trace['errors'].append(str(e)[:200]))
    page.on('request',lambda r:trace['network'].append(r.url[:120]) if r.url.startswith(('http:','https:','ws:','wss:')) else None)
    try:test()
    finally:
        if not trace['ok']:page.screenshot(path=out/'problem.png')
        (out/'loads.json').write_text(json.dumps(trace,indent=2,ensure_ascii=False),encoding='utf8')
        browser.close()
