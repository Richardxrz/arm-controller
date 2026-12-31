"""用真实页面和合成输入做跨浏览器验收。测试写入指定的空输出目录，浏览器配置临时建立。"""
from __future__ import annotations
import argparse,json,sys,traceback
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from webperf22 import server,browser_for,PROBE

VERSION=json.loads((Path(__file__).resolve().parents[1]/'project/app/package.json').read_text(encoding='utf8'))['version']

class Suite:
    def __init__(self,browser,base,dest,engine):
        self.browser=browser
        self.base=base
        self.dest=dest
        self.engine=engine
        self.errors=[]
        self.contexts=[]
        self.current=None
    def tab(self,key='',ctx=None,width=1440,height=900):
        if not ctx:
            ctx=self.browser.new_context(viewport=dict(width=width,height=height),locale='zh-CN',accept_downloads=True)
            ctx.add_init_script(script=PROBE)
            self.contexts.append(ctx)
        p=self.current=ctx.new_page()
        p.on('pageerror',lambda e:self.errors.append(str(e)[:300]))
        p.on('response',lambda r:self.errors.append(str(r.status)+' '+r.url[-70:]) if r.status>=400 else None)
        p.on('request',lambda r:self.errors.append('外部请求') if r.url.startswith(('http:','https:')) and not r.url.startswith(self.base) else None)
        p.set_default_timeout(6500)
        p.goto(self.base+'relay/'+('#'+key if key else ''),wait_until='domcontentloaded')
        p.locator('nav[aria-label="主导航"]').wait_for(timeout=25000)
        expect(p.locator('.status .version')).to_have_text('v'+VERSION)
        return p
    def end(self):
        for ctx in self.contexts:ctx.close()
        self.contexts=[]
        assert not self.errors,self.errors
    def shot(self,p,name):
        p.wait_for_timeout(360)
        p.screenshot(path=str(self.dest/(name+'.jpg')),quality=92,scale='css')
    def down(self,p,selector,filename):
        with p.expect_download(timeout=9000) as handle:selector.click()
        dl=handle.value
        path=self.dest/filename
        assert dl.suggested_filename.endswith(path.suffix),dl.suggested_filename
        dl.save_as(str(path))
        return json.loads(path.read_text(encoding='utf-8-sig'))
    def project(self):
        p=self.tab('layout')
        layout=p.locator('.layout-editor[open]')
        layout.get_by_text('模型检查',exact=True).click()
        layout.get_by_text('应用布局',exact=True).click()
        expect(p.locator('.work-layout')).to_have_attribute('data-layout','model')
        a=p.get_by_label
        p.locator('.workspace select[aria-label="观察视角"]').select_option(label='正视')
        p.wait_for_timeout(750)
        p.locator('.workspace button[aria-label="放大"]').click()
        p.wait_for_timeout(520)
        p.keyboard.press('Control+s')
        p.locator('.project-evidence').click()
        a('材料与零件质量来源',exact=True).select_option('document')
        expect(p.get_by_text('保存标注',exact=True)).to_be_disabled()
        a('材料与零件质量依据',exact=True).fill('离线测试 · 表 4')
        p.get_by_text('保存标注',exact=True).click()
        expect(p.locator('.project-evidence')).to_contain_text('已标注 1 / 4')
        p.locator('.project-sheet[open]').wait_for()
        p.keyboard.press('Escape')
        p.locator('[aria-label="开始录制"]').click()
        p.wait_for_timeout(350)
        # 通过页面手动输入产生一次中断，然后通过映射方案再次产生中断。
        p.locator('.workspace input[type=range][aria-label^="J0"]').press('ArrowRight')
        p.wait_for_timeout(350)
        p.locator('nav[aria-label="主导航"] button').nth(2).click()
        p.get_by_text('六轴键盘',exact=True).first.click()
        p.get_by_text('应用映射',exact=True).first.click()
        p.get_by_text('确认应用',exact=True).click()
        p.wait_for_timeout(460)
        p.locator('[aria-label="停止录制"]').click()
        p.wait_for_timeout(1300)
        p.keyboard.press('Control+s')
        p.locator('.project-sheet[open]').wait_for()
        self.shot(p,'project')
        file=self.down(p,a('导出项目文件',exact=True),'roundtrip.relay')
        assert file['version']==2 and file['workspace']['viewpoint']['view']=='正视',file['workspace']
        assert file['workspace']['evidence']['body']==dict(grade='document',note='离线测试 · 表 4')
        assert len(file['clips'])==1
        clip=file['clips'][0]
        assert sum(row[7] for row in clip['frames'])>=2 and len(clip['trace']['revisions'])>=2
        assert any(e[1]&1 for e in clip['trace']['events']) and any(e[1]&4 for e in clip['trace']['events'])
        p.locator('.project-legacy summary').click()
        old=self.down(p,p.get_by_text('导出兼容版 .relay',exact=True),'legacy.relay')
        assert old['version']==1 and 'workspace' not in old and 'trace' not in old['clips'][0]
        assert old['clips'][0]['frames']==clip['frames']
        assert p.locator('.recovery-item').count()==0
        p.keyboard.press('Escape')
        p.locator('nav[aria-label="主导航"] button').nth(3).click()
        p.locator('.trace-launch').click()
        p.locator('.trace-list button').first.click()
        self.shot(p,'recording')
        data=self.down(p,p.get_by_text('导出完整片段',exact=True),'history.relayclip')
        assert data['clip']==clip
        p.get_by_text('定位到此帧',exact=True).click()
        p.locator('[aria-label="选择录制文件"]').set_input_files(str(self.dest/'history.relayclip'))
        expect(p.locator('.replay .clips .clip')).to_have_count(3)
        p.keyboard.press('Control+s')
        again=self.down(p,a('导出项目文件',exact=True),'with-import.relay')
        assert again['clips'][0]==again['clips'][1]
        for path in ['roundtrip.relay','legacy.relay']:
            q=self.tab('project')
            q.locator('[aria-label="选择项目文件"]').set_input_files(str(self.dest/path))
            q.get_by_text('确认切换',exact=True).click()
            q.locator('nav[aria-label="主导航"] button').nth(0).click()
            expect(q.locator('.work-layout')).to_have_attribute('data-layout','model' if path=='roundtrip.relay' else 'daily')
            q.wait_for_timeout(750)
            q.keyboard.press('Control+s')
            after=self.down(q,q.get_by_label('导出项目文件',exact=True),'again-'+path)
            expected=file if path=='roundtrip.relay' else old
            for key in ('clips','devices','look','routes','profile'):
                assert after[key]==expected[key],(key,path)
            if path=='roundtrip.relay':
                assert after['workspace']['layout']==file['workspace']['layout']
                assert after['workspace']['evidence']==file['workspace']['evidence']
                v=after['workspace']['viewpoint']
                orig=file['workspace']['viewpoint']
                for key in ('position','target','extent'):
                    assert max(abs(x-y) for x,y in zip(v[key],orig[key]))<1e-5,(v,orig)
                assert v['view']==orig['view'] and abs(v['zoom']-orig['zoom'])<1e-6
        return dict(frames=len(clip['frames']),cuts=sum(row[7] for row in clip['frames']),revisions=len(clip['trace']['revisions']),view=file['workspace']['viewpoint']['view'])

    def recovery(self):
        p=self.tab()
        ctx=p.context
        p.locator('button[aria-label="开始录制"]').click()
        p.wait_for_timeout(300)
        p.locator('.workspace input[type=range][aria-label^="J0"]').press('ArrowRight')
        # 等待一次持久化后关闭该标签，不调用停止录制。其余窗口和浏览器配置互不干扰。
        count="""() => new Promise((resolve,reject)=>{
          const r=indexedDB.open('relay.recovery.v1')
          r.onerror=()=>reject(r.error)
          r.onsuccess=()=>{const db=r.result;
            const q=db.transaction('catalog').objectStore('catalog').getAll()
            q.onsuccess=()=>{db.close();resolve(q.result)}
            q.onerror=()=>reject(q.error)
          }
        })"""
        for _ in range(36):
            items=p.evaluate(count)
            if items:break
            p.wait_for_timeout(160)
        assert len(items)==1,items
        before=items[0]
        assert before['count']>10
        p.close()
        p=self.tab('project',ctx)
        p.locator('.recovery-item').first.wait_for()
        self.shot(p,'recovery')
        draft=self.down(p,p.get_by_text('导出副本',exact=True),'recovered.relayclip')
        assert len(draft['clip']['frames'])>=before['count'] and draft['clip']['trace']['events']
        p.get_by_text('恢复到回放',exact=True).click()
        p.locator('.trace-launch').wait_for()
        expect(p.locator('.replay .clips .clip')).to_have_count(2)
        p.wait_for_timeout(1050)
        p.keyboard.press('Control+s')
        file=self.down(p,p.get_by_label('导出项目文件',exact=True),'recovered.relay')
        assert file['clips']==[draft['clip']]
        p.get_by_text('丢弃',exact=True).click()
        p.get_by_text('确认丢弃',exact=True).click()
        expect(p.locator('.recovery-item')).to_have_count(0)
        assert p.evaluate(count)==[]
        p.get_by_label('本机自动存档',exact=True).click()
        p.keyboard.press('Escape')
        p.locator('button[aria-label="开始录制"]').click()
        p.wait_for_timeout(2400)
        assert p.evaluate(count)==[]
        p.locator('button[aria-label="停止录制"]').click()
        p.wait_for_timeout(1000)
        assert p.evaluate(count)==[]
        return dict(frames=len(draft['clip']['frames']),events=len(draft['clip']['trace']['events']),keptUntilDiscard=True,disableRespected=True)

    def mapping(self):
        p=self.tab('mapping')
        a=lambda x:p.get_by_label(x,exact=True)
        b=lambda x:p.get_by_role('button',name=x,exact=True)
        a('节点编辑器').wait_for()
        status=p.locator('.patch-tools [role="status"]:not([data-route-layout])')
        def check_hint():
            # Immediate check: a retry could pass only because the old message timed out.
            text=status.inner_text()
            assert '已将' not in text and '已交换' not in text, text
        a('从 J0 输入连线').click()
        a('连接到 J1').click()
        expect(a('撤销上一步')).to_be_enabled()
        expect(status).to_contain_text('已将 J0 的输入同时连接到 J1')
        a('撤销上一步').click()
        expect(a('重做上一步')).to_be_enabled()
        check_hint()
        a('重做上一步').click()
        a('方案文件').click()
        first=self.down(p,b('导出草稿'),'mapping.json')
        assert first['format']=='relay.input-mapping' and len(first['routes'])==6
        assert first['routes'][0]['source']==first['routes'][1]['source']=='pad.0'
        a('关闭方案文件').click()
        a('撤销上一步').click()
        expect(a('重做上一步')).to_be_enabled()
        a('重做上一步').click()
        p.keyboard.press('Control+z')
        expect(a('重做上一步')).to_be_enabled()
        a('从 J0 输入连线').click()
        a('连接到 J1').click()
        expect(status).to_contain_text('已将 J0')
        p.keyboard.press('Control+z')
        expect(a('重做上一步')).to_be_enabled()
        check_hint()
        b('交换').click()
        def center(el):
            rect=el.bounding_box()
            return (rect['x']+rect['width']/2,rect['y']+rect['height']/2)
        x,y=center(a('从 J0 输入连线'))
        p.mouse.move(x,y)
        p.mouse.down()
        p.mouse.move(*center(a('J2 数值转换')),steps=17)
        p.mouse.up()
        expect(status).to_contain_text('已交换 J0 与 J2')
        a('方案文件').click()
        second=self.down(p,b('导出草稿'),'swapped.json')
        assert second['routes'][2]['source']=='pad.0' and second['routes'][0]['source']=='pad.2',second['routes']
        a('导入映射文件').set_input_files(str(self.dest/'mapping.json'))
        b('载入草稿').click()
        expect(a('方案文件')).to_be_visible()
        check_hint()
        self.shot(p,'mapping')
        a('方案文件').click()
        copies=self.down(p,b('导出草稿'),'reimported.json')
        assert first==copies
        a('关闭方案文件').click()
        p.keyboard.press('Control+s')
        stored=self.down(p,a('导出项目文件'),'draft-unapplied.relay')
        assert stored['routes'][1]['source']=='pad.1'
        p.keyboard.press('Escape')
        b('六轴键盘').first.click()
        b('应用映射').first.click()
        if p.locator('.route-review[open]').count():b('确认应用').click()
        p.locator('.workspace .joint-name').nth(2).click()
        inspector=p.locator('.joint-inspector')
        expect(inspector).to_have_attribute('data-joint','2')
        p.keyboard.down('j')
        expect(p.locator('.workspace .viewport')).to_have_attribute('data-input-joint','3')
        expect(p.locator('.workspace .legend button').nth(3)).to_have_attribute('data-focus','true')
        expect(inspector).to_have_attribute('data-joint','2')
        self.shot(p,'linkage')
        p.keyboard.up('j')
        expect(p.locator('.workspace .legend button').nth(2)).to_have_attribute('data-focus','true')
        b('固定关节').click()
        p.keyboard.down('j')
        p.wait_for_timeout(290)
        expect(p.locator('.workspace .legend button').nth(2)).to_have_attribute('data-focus','true')
        p.keyboard.up('j')
        return dict(dragSwap=True,paired=True,undo=True,reimport=True,focus='J3',pin='J2')
    def devices(self):
        p=self.tab('devices')
        panel=p.locator('.io-center')
        panel.locator('.io-example').click()
        source=panel.get_by_label('诊断来源',exact=True)
        expect(source).to_have_value('demo-0')
        expect(panel).to_contain_text('120')
        expect(panel).to_contain_text('10 Hz')
        self.shot(p,'source-history')
        matches=[]
        for name in ['demo-1','demo-2','demo-3','live-stm','live-esp','live-keys','live-mouse','live-pad']:
            source.select_option(name)
            expect(source).to_have_value(name)
            panel.get_by_label('诊断通道',exact=True).locator('button').first.wait_for()
            matches.append(name)
        panel.locator('.io-compare').click()
        dlg=p.locator('.io-comparison')
        expect(dlg).to_be_visible()
        delta=dlg.locator('.compare-deltas')
        expect(delta).to_have_attribute('data-matched','true')
        self.shot(p,'comparison')
        dlg.get_by_label('B 时间偏移（毫秒）',exact=True).fill('90000')
        expect(delta).to_have_attribute('data-matched','false')
        expect(dlg).to_contain_text('无相邻样本')
        dlg.get_by_label('B 时间偏移（毫秒）',exact=True).fill('0')
        dlg.get_by_label('B 来源',exact=True).select_option('demo-0')
        expect(dlg.get_by_label('B 来源',exact=True)).to_have_value('demo-0')
        expect(delta).to_contain_text('单位不同')
        units=delta.inner_text()
        dlg.get_by_label('关闭来源对照',exact=True).click()
        panel.locator('.io-example').click()
        h=panel.get_by_label('历史记录位置',exact=True)
        h.press('Home')
        assert h.input_value()=='0'
        return dict(sources=len(matches)+1,outOfRangeRejected=True,units=units)
    def workspaces(self):
        p=self.tab()
        p.wait_for_timeout(1600)
        self.shot(p,'workbench')
        width=p.locator('.layout-grip[aria-orientation=vertical]').first
        expect(width).to_be_visible()
        before=width.get_attribute('aria-valuenow')
        width.press('ArrowLeft')
        expect(width).not_to_have_attribute('aria-valuenow',before)
        rect=width.bounding_box()
        X=rect['x']+rect['width']/2
        Y=rect['y']+rect['height']/2
        p.mouse.move(X,Y);p.mouse.down();p.mouse.move(X-40,Y,steps=8);p.mouse.up()
        p.keyboard.press('Control+s')
        data=self.down(p,p.get_by_label('导出项目文件',exact=True),'layout.relay')
        assert data['workspace']['layout']['sideWidth'] is not None
        p.keyboard.press('Escape')
        for key in ['model','analysis','input','demo','daily']:
            p.get_by_label('展开状态岛',exact=True).click()
            p.get_by_label('控制中心 · 工作台布局',exact=True).click()
            ui=p.locator('.layout-editor')
            ui.locator('.layout-presets button').nth(['daily','model','analysis','input','demo'].index(key)).click()
            if key=='input':self.shot(p,'layout')
            ui.get_by_text('应用布局',exact=True).click()
            expect(p.locator('.work-layout')).to_have_attribute('data-layout',key)
            p.wait_for_timeout(250)
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        for width,height in [(820,704),(390,844),(320,568)]:
            p.set_viewport_size(dict(width=width,height=height))
            p.wait_for_timeout(230)
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1'),width
            p.keyboard.press('Control+s')
            p.locator('.project-evidence').click()
            p.locator('.evidence-sheet').wait_for()
            assert p.evaluate("[...document.querySelectorAll('.evidence-sheet,.evidence-block,.evidence-body,.sheet-tools')].every(el=>el.scrollWidth<=el.clientWidth+2)"),width
            p.keyboard.press('Escape')
            p.keyboard.press('Escape')
        return dict(presets=5,dragged=True,smallest=320)

    def windows(self):
        a=self.tab('project')
        b=self.tab('project',a.context)
        toggle=lambda p:p.get_by_role('switch',name='本机自动存档',exact=True)
        toggle(a).click()
        expect(toggle(b)).to_have_attribute('aria-checked','false')
        toggle(b).click()
        expect(toggle(a)).to_have_attribute('aria-checked','true')
        a.get_by_text('立即存档',exact=True).click()
        expect(a.locator('.project-row')).to_have_count(1)
        b.bring_to_front()
        expect(b.locator('.project-row')).to_have_count(1)
        b.locator('.project-row .ib').click()
        b.get_by_text('确认删除',exact=True).click()
        a.bring_to_front()
        expect(a.locator('.project-row')).to_have_count(0)
        expect(a.locator('.project-access')).not_to_contain_text('已在本机存档')
        a.keyboard.press('Escape')
        a.locator('button[aria-label="开始录制"]').click()
        a.wait_for_timeout(2550)
        b.bring_to_front()
        b.keyboard.press('Escape')
        b.keyboard.press('Control+s')
        b.locator('.recovery-item').wait_for()
        b.get_by_text('丢弃',exact=True).click()
        expect(b.get_by_text('确认丢弃',exact=True)).to_be_visible()
        before=b.locator('.recovery-item span').first.inner_text()
        a.wait_for_timeout(2400)
        b.get_by_text('确认丢弃',exact=True).click()
        expect(b.locator('.recovery-item')).to_have_count(1)
        expect(b.locator('.recovery-item span').first).not_to_have_text(before)
        expect(b.get_by_text('确认丢弃',exact=True)).to_have_count(0)
        a.bring_to_front()
        a.locator('button[aria-label="停止录制"]').click()
        a.wait_for_timeout(1400)
        b.bring_to_front()
        expect(b.locator('.recovery-item')).to_have_count(0)
        expect(b.locator('.project-row')).to_have_count(1)
        return dict(disabledSync=True,deletedSync=True,newerDraftProtected=True,archived=True)
    def crash(self):
        # 仅让本测试新建的本地临时页异常终止，禁用真实设备。没有后备窗口或调用停止录制。
        assert self.base.startswith('http://127.0.0.1:') and self.engine in ('cpu','edge')
        p=self.tab()
        ctx=p.context
        p.locator('button[aria-label="开始录制"]').click()
        p.wait_for_timeout(270)
        p.locator('.workspace input[type=range][aria-label^="J1"]').press('ArrowRight')
        p.wait_for_timeout(2360)
        content=p.evaluate("""() => new Promise((ok,no)=>{
          const r=indexedDB.open('relay.recovery.v1')
          r.onerror=()=>no(r.error)
          r.onsuccess=()=>{
            const db=r.result,q=db.transaction('clips').objectStore('clips').getAll()
            q.onsuccess=()=>{db.close();ok(q.result)}
          }
        })""")
        assert len(content)==1
        assert p.url.startswith(self.base)
        from playwright.sync_api import Error
        with p.expect_event('crash',timeout=7500):
            try:p.goto('chrome://crash',wait_until='commit',timeout=4500)
            except Error:pass
        p=self.tab('project',ctx)
        p.locator('.recovery-item').wait_for()
        draft=self.down(p,p.get_by_text('导出副本',exact=True),'after-crash.relayclip')
        assert json.loads(content[0])==draft
        p.get_by_text('恢复到回放',exact=True).click()
        p.locator('.trace-launch').click()
        expect(p.locator('.trace-list')).to_contain_text('手动调整')
        return dict(rendererCrash=True,exactCheckpoint=True,frames=len(draft['clip']['frames']))

    def visuals(self):
        p=self.tab()
        vp=p.locator('.workspace .viewport')
        zoom=p.locator('.workspace .zoom .visual-control')
        expect(zoom).to_be_enabled()
        p.wait_for_timeout(1100)
        original=p.locator('.workspace select[aria-label="表面材质"]').input_value()
        for key,name in [('engineering','工程模式'),('xray','透视模式'),('wireframe','线框模式'),('realistic','写实模式')]:
            zoom.click()
            ui=p.locator('dialog.visual-panel[open]')
            ui.get_by_label(name,exact=True).click()
            expect(vp).to_have_attribute('data-visual',key)
            assert p.locator('.workspace select[aria-label="表面材质"]').input_value()==original
            self.shot(p,'mode-'+key)
            if key=='wireframe':
                p.locator('nav[aria-label="主导航"] button').nth(3).click()
                expect(p.locator('.replay .viewport')).to_have_attribute('data-visual','realistic')
                p.locator('nav[aria-label="主导航"] button').nth(0).click()
                expect(vp).to_have_attribute('data-visual',key)
        zoom.click()
        p.locator('dialog.visual-panel .visual-demo').click()
        expect(p.locator('.work-layout')).to_have_attribute('data-layout','demo')
        return dict(modes=4,finishPreserved=True,independentPlayback=True,demo=True)

    def handoff(self):
        p=self.tab('handoff')
        expect(p.locator('.sample-note')).to_contain_text('121 帧')
        self.shot(p,'handoff')
        sample=self.down(p,p.get_by_text('导出预览副本',exact=True),'sample.relay')
        assert sum(row[7] for row in sample['clips'][0]['frames'])==1
        assert sample['clips'][0]['frames'][60][7]==1
        p.get_by_text('返回',exact=True).click()
        expect(p.locator('.project-intro')).to_contain_text('0 个片段')
        p.get_by_text('预览交接示例',exact=True).click()
        p.get_by_text('确认切换',exact=True).click()
        p.locator('.trace-launch').click()
        expect(p.locator('.trace-list')).to_contain_text('第 61 帧')
        p.locator('.trace-list button').first.click()
        expect(p.locator('#trace-version')).to_have_value('60')
        expect(p.locator('.trace-grades')).to_contain_text('交接示例')
        exported=self.down(p,p.get_by_text('导出完整片段',exact=True),'sample.relayclip')
        assert exported['clip']['frames']==sample['clips'][0]['frames']
        return dict(previewOnly=True,frame=61,revisions=2)

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('docs',type=Path)
    ap.add_argument('out',type=Path)
    ap.add_argument('--engine',choices=['edge','webkit','cpu'],default='edge')
    ap.add_argument('--cases',nargs='+',default=['project','recovery','mapping','devices','workspaces','windows','visuals','handoff'])
    args=ap.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    log={}
    with server(args.docs) as base,sync_playwright() as pw:
        browser=browser_for(pw,args.engine)
        for case in args.cases:
            t=Suite(browser,base,args.out,args.engine)
            try:
                result=getattr(t,case)()
                t.end()
                log[case]=dict(ok=True,result=result)
                print(case,'OK',result,flush=True)
            except Exception as e:
                print(case,'FAIL',str(e)[:350],t.errors,flush=True)
                log[case]=dict(ok=False,reason=traceback.format_exc()[-2100:],errors=t.errors)
                if t.current and not t.current.is_closed():
                    try:
                        t.shot(t.current,'failed-'+case)
                        (args.out/(case+'.txt')).write_text(t.current.locator('body').inner_text(timeout=2000),encoding='utf8')
                    except Exception:pass
                for ctx in t.contexts:ctx.close()
            (args.out/'results.json').write_text(json.dumps(log,ensure_ascii=False,indent=2),encoding='utf8')
        browser.close()
    if not all(x['ok'] for x in log.values()):sys.exit(1)
if __name__=='__main__':main()
