"""Relay 0.20 本地验收。使用隔离浏览器和合成手柄，不访问设备。"""
from pathlib import Path
import argparse, hashlib, io, json, csv
from playwright.sync_api import expect, sync_playwright

expect.set_options(timeout=16000)
inject = r"""
(()=>{
  const mock=window.observation={calls:0,pads:[],denied:false};
  mock.pad=(index=0,axis=-.75)=>({index,connected:true,axes:[axis,.045,.822,-.56],
    buttons:Array.from({length:17},(_,i)=>({pressed:i%4===0,value:i%4===0?1:(i===6?.46:0)})),
    timestamp:42,mapping:'standard',get id(){throw new Error('device metadata accessed')}})
  Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>{
    mock.calls++;if(mock.denied)throw new DOMException('blocked','SecurityError');return mock.pads
  }})
})()
"""
def check(page, context, source, dest, engine, feature):
    p=page
    errors=[];done=[]
    p.on("pageerror",lambda e:errors.append(str(e)[:180]))
    p.on("request",lambda r:errors.append(r.url[:80]) if r.url.startswith(("http:","https:","ws:","wss:")) else None)
    p.set_default_timeout(16000)
    def btn(label,root=None):return (root or p).get_by_role("button",name=label,exact=True)
    def click(label,root=None):btn(label,root).click()
    def ok(text):done.append(text);print(engine,text,flush=True)
    def shot(key):p.screenshot(path=dest/(engine+"-"+key+".jpg"),type="jpeg",quality=94,timeout=22000)
    def go(name):
        p.keyboard.press("Control+k")
        field=p.get_by_role("combobox",name="搜索命令")
        field.fill(name);p.keyboard.press("Enter")
    def layout(width,height,sheet):
        p.set_viewport_size(dict(width=width,height=height))
        p.wait_for_timeout(110)
        issues=sheet.evaluate("""el=>{
          const targets=[el,...el.querySelectorAll('.lab-scroll,.pad-head,.pad-keys,.pad-files,.pad-axis,.project-content,.project-row,.project-files,.project-actions,.project-compare,.project-saved,.project-footer,.project-content form')]
          return targets.filter(q=>q.clientWidth&&q.scrollWidth>q.clientWidth+2).map(q=>[q.className,q.clientWidth,q.scrollWidth])
        }""")
        assert not issues,(width,issues)
    def no_calls():
        count=p.evaluate("observation.calls")
        p.wait_for_timeout(330)
        assert p.evaluate("observation.calls")==count
    try:
        p.goto(source.as_uri())
        expect(p.locator(".version")).to_have_text("v0.21.0")
        click('设备中心')
        if feature=='input':
            assert p.evaluate("observation.calls")==0
            click("输入观察")
            lab=p.locator(".input-lab[open]")
            expect(lab).to_be_visible()
            no_calls();shot("inputs")
            click("开始观察",lab)
            expect(lab.locator(".pad-head")).to_contain_text("等待手柄输入")
            p.evaluate("observation.pads=[observation.pad(),observation.pad(1,.62)]")
            expect(lab.locator(".pad-axis:not(.labels)")).to_have_count(4)
            expect(lab.locator(".pad-keys div")).to_have_count(17)
            expect(lab.locator(".pad-keys [data-down=true]")).to_have_count(5)
            p.evaluate("observation.pads[0].buttons[2]={pressed:true,value:1}")
            expect(lab.locator(".pad-keys>div").nth(2)).to_have_attribute("data-down","true")
            p.evaluate("observation.pads[0].buttons[2]={pressed:false,value:0}")
            expect(lab.locator(".pad-keys>div").nth(2).locator("small")).to_have_text("1")
            axis=lab.locator(".pad-axis:not(.labels)").nth(1)
            expect(axis.locator('output').first).to_have_text('0.045')
            expect(axis.locator('output').last).to_have_text('0.000')
            lab.get_by_label("摇杆死区",exact=True).press("Home")
            expect(axis.locator('output').last).to_have_text('0.045')
            ok("主动开始、两台合成手柄、模拟量、按键计数与死区预览")
            p.evaluate("document.activeElement.blur()")
            p.wait_for_function("Number(document.querySelector('.pad-stats dd').textContent)>=5")
            shot("pad")
            for w,h in ((320,660),(375,740),(625,630),(786,540),(1160,700),(1440,900)):
                layout(w,h,lab)
                if w==375:shot("pad-phone")
            ok("观察面板宽度 320 至 1440 px")
            click("手柄 2",lab);click("确认切换",lab)
            expect(lab.locator(".pad-axis output").first).to_have_text("0.620")
            p.wait_for_function("Number(document.querySelector('.pad-stats dd').textContent)>=6")
            with p.expect_download(timeout=18000) as info:click("导出 CSV",lab)
            f=dest/(engine+"-input.csv")
            info.value.save_as(f)
            assert not info.value.failure()
            rows=list(csv.reader(io.StringIO(f.read_text('utf8'))))
            assert rows[0]==['time_ms','source','channel','value','unit']
            assert rows[1]==['0.000','gamepad-2','axis-0','0.620000','ratio']
            assert rows[2][3]=='0.045000'
            assert (len(rows)-1)%21==0 and len(rows)>42
            assert all(len(r)==5 and r[1]=='gamepad-2' and r[4]=='ratio' for r in rows[1:])
            expect(lab.locator(".pad-keys")).to_have_count(0)
            no_calls()
            ok("切换来源、仅导出原值、长表 CSV 和停止清屏")
            click('在日志中查看',lab)
            select=lab.get_by_label("日志来源",exact=True)
            expect(select).to_contain_text("gamepad-2")
            expect(lab.locator(".log-toolbar")).to_contain_text("21 个通道")
            expect(lab.locator(".log-error")).to_have_count(0)
            shot("log-pad")
            lab.get_by_label("选择日志 CSV",exact=True).set_input_files(f)
            expect(lab.locator(".log-domain")).to_contain_text(engine+"-input.csv")
            expect(lab.locator(".log-error")).to_have_count(0)
            ok("手柄缓存送入日志与导出文件再导入两条路径一致")
            click("手柄观察",lab);click("重新观察",lab);click("确认重新观察",lab)
            expect(lab.locator(".pad-keys")).to_be_visible()
            p.evaluate("observation.pads[0]=null")
            expect(lab.locator(".pad-head")).to_contain_text("已断开")
            expect(lab.locator(".pad-axis")).to_have_count(0);no_calls()
            click("重新观察",lab);click("确认重新观察",lab)
            expect(lab.locator(".pad-keys")).to_be_visible()
            p.evaluate("window.dispatchEvent(new Event('blur'))")
            expect(lab.locator(".pad-head")).to_contain_text('失去焦点')
            no_calls()
            click("重新观察",lab);click("确认重新观察",lab)
            expect(lab.locator(".pad-keys")).to_be_visible()
            click("数据日志",lab);no_calls();expect(select).to_be_visible()
            click("手柄观察",lab)
            click("清空",lab);click("确认清空",lab)
            expect(lab.locator(".pad-stats")).to_have_count(0)
            p.evaluate("observation.denied=true")
            click("开始观察",lab)
            expect(lab.locator(".pad-head")).to_contain_text('不允许访问')
            no_calls()
            p.evaluate("observation.denied=false")
            click("开始观察",lab)
            expect(lab.locator(".pad-keys")).to_be_visible()
            p.keyboard.press("Escape")
            expect(lab).to_have_count(0);no_calls()
            ok("断连、失焦、切页、清空、权限拒绝、关闭停止轮询")
            go("数据日志")
            expect(lab.locator(".log-toolbar")).to_contain_text("内置示例")
            expect(lab.locator(".log-domain")).not_to_contain_text("gamepad-2")
            click("清空",lab)
            expect(lab.locator(".log-empty")).to_be_visible()
            click("查看内置示例",lab)
            expect(select).to_be_visible()
            shot('log')
            p.keyboard.press("Escape")
            go("输入观察")
            expect(lab.locator(".pad-empty")).to_be_visible()
            no_calls()
            ok("全局搜索双入口、清空过期会话与内置示例")
        if feature=='projects':
            p.on('dialog',lambda d:d.accept())
            sheet=p.locator(".project-sheet[open]")
            kept=sheet.locator('.project-row[data-kept=true]')
            latest=sheet.locator('.project-row[data-kept=false]')
            def open_panel():
                p.keyboard.press("Control+s")
                expect(sheet).to_be_visible()
            def keep(name,button='新建保存点'):
                click(button,sheet)
                field=sheet.get_by_label('保存点名称')
                field.fill(name)
                click('保存副本',sheet)
            def export(name,button='导出项目文件'):
                with p.expect_download(timeout=20000) as fh:click(button,sheet)
                dst=dest/(engine+'-'+name+'.relay')
                fh.value.save_as(dst)
                return json.loads(dst.read_text('utf-8-sig'))
            def stage(data):
                sheet.get_by_label('选择项目文件').set_input_files({
                    'name':'项目差异.relay','mimeType':'application/json',
                    'buffer':json.dumps(data,ensure_ascii=False).encode('utf8')})
                expect(btn('确认切换',sheet)).to_be_visible()
            open_panel()
            expect(latest).to_have_count(0)
            expect(kept).to_have_count(0)
            original=export('original')
            keep("第一份 · 浅色")
            expect(kept).to_have_count(1)
            keep("第一份    · 浅色")
            expect(sheet.get_by_role('alert')).to_contain_text('同名')
            p.keyboard.press('Escape')
            expect(kept).to_have_count(1)
            click('完成',sheet)
            click("切换主题")
            open_panel()
            expect(latest).to_have_count(1)
            expect(kept).to_have_count(1)
            ok("独立保存点、拒绝重名、外观应用触发自动存档")
            for i in range(4):
                click('立即存档',sheet)
                expect(sheet.locator('.project-status')).to_contain_text('已在本机存档')
                expect(latest).to_have_count(min(i+2,3))
            expect(kept).to_have_count(1)
            shot('points')
            p.reload()
            expect(p.locator(".version")).to_have_text("v0.21.0")
            open_panel()
            expect(latest).to_have_count(3)
            expect(kept).to_have_count(1)
            click('预览保存点 第一份 · 浅色',sheet)
            expect(sheet.locator('.project-compare')).to_contain_text('工作台外观')
            copy=export('copy','导出预览副本')
            for k in ('devices','routes','clips','look','profile'):assert original[k]==copy[k],k
            click('返回',sheet)
            assert export('now')['look']['scheme']!=copy['look']['scheme']
            ok("仅最近 3 份轮换、重启后保存点仍可预览导出、当前项目未替换")
            data=json.loads(json.dumps(original))
            data['devices'][1]['active']=False
            data['routes'][2].update(flip=True,gain=1.25)
            data['clips']=[dict(name="离线样本",date="已导入",frames=[[0,0,0,0,0,0,0,0],[.04,5,4,3,2,1,0,1]])]
            data['profile']['settings']['plate']=3.9
            stage(data)
            for text in ('录制片段','输入来源','J2','工作台外观','负载参数'):
                expect(sheet.locator('.project-compare')).to_contain_text(text)
            sheet.locator('.project-compare summary').click()
            shot("diff")
            for w,h in ((320,625),(390,655),(830,540),(1440,900)):layout(w,h,sheet)
            keep('联调 B','保留为保存点')
            expect(btn('确认切换',sheet)).to_be_visible()
            click('返回',sheet);expect(kept).to_have_count(2)
            click('预览保存点 联调 B',sheet)
            click('确认切换',sheet)
            expect(sheet).to_have_count(0)
            expect(p.locator('.replay .clip.chosen')).to_contain_text('离线样本')
            open_panel()
            assert export('restored')['clips']==data['clips']
            click('预览保存点 联调 B',sheet)
            expect(sheet.locator('.project-compare')).to_contain_text('一致')
            click('返回',sheet)
            ok("变更字段和单轴对比、保留预览、恢复、连续性标记保留、等价对比")
            p.evaluate("""()=>{
              const base=IDBObjectStore.prototype.add
              window.restoreTest=()=>{IDBObjectStore.prototype.add=base}
              IDBObjectStore.prototype.add=function(...args){
                if(this.name==='bodies'&&this.transaction.db.name==='relay.keep.v1'){
                    this.transaction.abort();return
                }
                return base.apply(this,args)
              }
            }""")
            keep("失败模拟")
            expect(sheet.get_by_role('alert')).to_contain_text('本地存档不可用')
            p.evaluate("restoreTest()")
            p.keyboard.press("Escape")
            for i in range(3):
                keep('样本 '+str(i))
                expect(kept).to_have_count(i+3)
            assert "失败模拟" not in " ".join(kept.all_text_contents())
            expect(btn('新建保存点',sheet)).to_be_disabled()
            click("删除保存点 样本 2",sheet)
            click("取消",sheet)
            expect(kept).to_have_count(5)
            click("删除保存点 样本 2",sheet);click("确认删除",sheet)
            expect(kept).to_have_count(4)
            expect(latest).to_have_count(3)
            ok("模拟写入中断回滚、容量上限和取消删除、单独删除")
            for w,h in ((320,640),(390,725),(1024,650),(1440,900)):layout(w,h,sheet)
            click("完成",sheet)
            p.evaluate("""()=>{const open=IDBFactory.prototype.open;window.cleanBlock=()=>{IDBFactory.prototype.open=open};
                IDBFactory.prototype.open=()=>{throw new DOMException('blocked','SecurityError')}}""")
            open_panel()
            expect(sheet.locator('.project-content')).to_contain_text('无法读取保存点')
            assert export("fallback")['clips']==data['clips']
            p.evaluate("cleanBlock()")
            ok("本机存储不可用时仍能导出 .relay，320 至 1440 px 无横向溢出")
        assert not errors,errors
    except Exception:
        print('failed',engine,errors,flush=True)
        try:shot(feature+'-failed')
        except Exception:pass
        raise
    finally:
        (dest/(engine+'-'+feature+'.json')).write_text(json.dumps(dict(sha256=hashlib.sha256(source.read_bytes()).hexdigest(),
            engine=engine,feature=feature,tests=done,errors=errors),ensure_ascii=False,indent=2),encoding='utf8')
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--page',required=True,type=Path)
    parser.add_argument('--out',required=True,type=Path)
    parser.add_argument('--engine',choices=['edge','webkit'],default='edge')
    parser.add_argument('--feature',choices=['input','projects'],default='input')
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    with sync_playwright() as pw:
        b=pw.webkit.launch() if args.engine=='webkit' else pw.chromium.launch(channel='msedge',
            args=['--no-first-run','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        ctx=b.new_context(offline=True,locale='zh-CN',reduced_motion='reduce',accept_downloads=True,
            viewport={'width':1440,'height':900},color_scheme='light')
        ctx.add_init_script(inject)
        try:check(ctx.new_page(),ctx,args.page.resolve(),args.out,args.engine,args.feature)
        finally:b.close()
