"""Relay 0.21 手柄观察和交互示例验收。使用隔离浏览器和合成手柄，不访问设备。"""
from pathlib import Path
import argparse, hashlib, io, json, csv
from playwright.sync_api import expect, sync_playwright

expect.set_options(timeout=16000)
inject = r"""
(()=>{
  for(const key of ['serial','hid','usb','bluetooth'])Object.defineProperty(navigator,key,{configurable:true,value:undefined})
  const mock=window.observation={calls:0,pads:[],denied:false};
  mock.pad=(index=0)=>({index,connected:true,axes:[.02,0,.77],
    buttons:Array.from({length:3},()=>({pressed:false,value:0})),
    timestamp:0,mapping:'standard',get id(){throw new Error('device metadata accessed')}})
  Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>{
    mock.calls++;if(mock.denied)throw new DOMException('blocked','SecurityError');return mock.pads
  }})
})()
"""
def check(page, source, dest, engine):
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

    lab=p.locator(".input-lab[open]")
    def press(name):click(name,lab)
    def no_calls():
        count=p.evaluate("observation.calls")
        p.wait_for_timeout(290)
        assert p.evaluate("observation.calls")==count
    def layout(width,height):
        p.set_viewport_size(dict(width=width,height=height))
        p.wait_for_timeout(120)
        trouble=lab.evaluate("""el=>{
          const sel='.lab-scroll,.input-switch,.pad-head,.demo-stage,.demo-values,.demo-head,.demo-foot,.pad-checks,.pad-check-title,.pad-keys,.pad-zone,.pad-axis,.pad-files,.pad-empty'
          return [el,...el.querySelectorAll(sel)].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2)
                    .map(e=>[e.className,e.clientWidth,e.scrollWidth])
        }""")
        assert not trouble,(width,trouble)
    def open_example():
        press("体验示例")
        expect(lab.locator(".pad-demo")).to_be_visible()
        expect(lab.locator(".sheet-head")).to_contain_text("体验示例")
        expect(lab.locator(".pad-head,.pad-files,.pad-grid,.pad-stats,.wire-panel")).to_have_count(0)
        expect(btn("导出 CSV",lab)).to_have_count(0)
        expect(btn("在日志中查看",lab)).to_have_count(0)
        expect(btn("开始观察",lab)).to_have_count(0)
    def restart():
        press("重新观察");press("确认重新观察")
        expect(lab.locator(".pad-keys")).to_be_visible()
    def check_stopped(text):
        expect(lab.locator(".pad-head")).to_contain_text(text)
        expect(lab.locator(".pad-grid")).to_have_count(0)
        no_calls()
    stick=btn('示例摇杆',lab)
    axes=lab.locator(".demo-readings output")
    bits=lab.locator(".demo-bits output")
    level=lab.get_by_label("示例按键 B4",exact=True)
    source_choice=lab.get_by_label("日志来源",exact=True)
    seen=lab.locator(".pad-check-title small")
    widths=((320,610),(390,720),(620,650),(720,550),(786,650),(1080,740),(1440,900))
    success=False
    try:
        p.goto(source.as_uri())
        expect(p.locator(".version")).to_have_text("v0.21.0")
        click("设备中心")
        assert p.evaluate("observation.calls")==0
        click("输入观察")
        expect(lab).to_be_visible()
        expect(lab.locator(".input-switch button")).to_have_count(3)
        expect(seen).to_contain_text("尚未读取")
        press("兼容性检查")
        expect(lab.locator("#pad-check-list")).to_contain_text("按一下手柄键")
        assert p.evaluate("observation.calls")==0
        no_calls();shot("pad-start")
        ok("打开与兼容性检查只检测接口，未开始读取")
        open_example()
        expect(stick).to_be_focused()
        expect(lab.locator(".pad-demo")).to_contain_text("不会缓存或导出")
        stick.press("ArrowRight")
        expect(axes.nth(0)).to_have_text("0.10")
        expect(axes.nth(1)).to_have_text("0.02")
        lab.get_by_label("示例死区",exact=True).press("End")
        expect(axes.nth(1)).to_have_text("0.00")
        lab.get_by_label("示例死区",exact=True).press("Home")
        expect(axes.nth(1)).to_have_text("0.10")
        stick.press("Home")
        expect(axes.nth(0)).to_have_text("0.00")
        box=stick.bounding_box()
        x=box['x']+box['width']/2
        y=box['y']+box['height']/2
        p.mouse.move(x,y);p.mouse.down();p.mouse.move(x+box['width'],y,steps=3)
        expect(axes.first).to_have_text("1.00")
        p.mouse.up();expect(axes.first).to_have_text("0.00")
        for _ in range(4):stick.press("ArrowLeft")
        for _ in range(2):stick.press("ArrowUp")
        for i in (1,3):
            press('示例按键 B'+str(i))
            expect(bits.nth(i)).to_have_text("1")
        level.press("End")
        expect(level).to_have_value("100")
        shot("pad-demo")
        for w,h in widths:
            layout(w,h)
            if w==390:shot("pad-demo-phone")
        assert p.evaluate("observation.calls")==0
        ok("示例摇杆拖动回中、方向键、死区、开关按键与压力值，320 至 1440 px")
        press("重置示例")
        expect(level).to_have_value("0")
        expect(bits.nth(1)).to_have_text("0")
        press('示例按键 B0')
        p.evaluate("window.dispatchEvent(new Event('blur'))")
        expect(bits.first).to_have_text("0")
        p.keyboard.press("Escape")
        expect(lab.locator(".pad-demo")).to_have_count(0)
        expect(btn("体验示例",lab)).to_be_focused()
        open_example()
        press('示例按键 B0')
        press('数据日志')
        expect(lab.locator(".pad-demo")).to_have_count(0)
        expect(lab.locator(".log-toolbar")).to_contain_text("内置示例")
        press('手柄观察')
        expect(lab.locator(".pad-stats")).to_have_count(0)
        assert p.evaluate("observation.calls")==0
        ok("示例无记录和导出入口，失焦复位，Esc 退出与切页卸载均不写入日志")
        press("开始观察")
        expect(lab.locator(".pad-head")).to_contain_text("等待手柄输入")
        expect(btn("体验示例",lab)).to_have_count(0)
        p.evaluate("observation.pads=[observation.pad(1),observation.pad()]")
        expect(lab.locator(".pad-head")).to_contain_text("手柄 1")
        expect(seen).to_contain_text("0/3 轴 · 0/3 键")
        press("兼容性检查")
        expect(lab.locator("#pad-check-list")).to_contain_text("未提供有效时间戳")
        p.evaluate("observation.pads[1].axes[0]=.065")
        expect(lab.locator(".pad-axis output").first).to_have_text("0.065")
        expect(seen).to_contain_text("0/3 轴")
        p.evaluate("""()=>{
          const d=observation.pads[1]
          d.axes[0]=.075
          d.buttons[1]={value:1,pressed:true}
          d.buttons[2]={value:.055,pressed:false}
        }""")
        expect(seen).to_contain_text("1/3 轴 · 2/3 键")
        expect(lab.locator(".pad-axis[data-active=true]")).to_have_count(1)
        expect(lab.locator(".pad-axis output").nth(1)).to_have_text("0.000")
        expect(lab.locator(".pad-keys [data-active=true]")).to_have_count(2)
        p.evaluate("observation.pads[1].buttons[1]={value:0,pressed:false}")
        expect(lab.locator(".pad-keys small")).to_have_text("1")
        p.wait_for_function("Number(document.querySelector('.pad-stats dd').textContent)>=5")
        shot("pad-checks")
        for w,h in widths:
            layout(w,h)
            if w==390:shot("pad-checks-phone")
        ok("最小槽位、静止偏移、活动阈值、预览死区、压力与按键活动独立判断")
        p.evaluate("window.dispatchEvent(new Event('blur'))")
        check_stopped("失去焦点")
        expect(seen).to_contain_text("上次活动 1/3 轴")
        count=int(lab.locator(".pad-stats dd").first.inner_text())
        open_example()
        expect(lab.locator(".demo-foot")).to_contain_text(str(count)+" 帧")
        level.press("End");stick.press("ArrowLeft");press("示例按键 B3")
        no_calls()
        press("退出示例")
        expect(lab.locator(".pad-stats dd").first).to_have_text(str(count))
        with p.expect_download(timeout=18000) as info:press("导出 CSV")
        path=dest/(engine+"-pad21.csv")
        info.value.save_as(path)
        rows=list(csv.reader(io.StringIO(path.read_text("utf8"))))
        assert rows[0]==["time_ms","source","channel","value","unit"]
        assert len(rows)==1+count*6
        assert {r[1] for r in rows[1:]}=={"gamepad-1"}
        assert all(0<=float(r[3])<=1 and r[2] in {"axis-0","axis-1","axis-2","button-0","button-1","button-2"} for r in rows[1:])
        assert any(r[3]=="0.075000" for r in rows[1:])
        no_calls()
        ok("停止后示例独立，原观察帧数和六路原值不变，CSV 无模拟通道")
        press("在日志中查看")
        expect(source_choice).to_contain_text("gamepad-1")
        btn("数据日志",lab).press("ArrowLeft")
        expect(lab.locator(".wire-panel")).to_be_visible()
        press("查看示例")
        expect(lab.locator(".wire-graph")).to_be_visible()
        press("在日志中查看")
        expect(lab.locator(".wire-panel")).to_have_count(0)
        expect(source_choice).to_contain_text("controller-demo")
        press("自定义控制器")
        expect(lab.locator(".wire-graph")).to_be_visible()
        btn("自定义控制器",lab).press("Home")
        expect(lab.locator(".wire-panel")).to_have_count(0)
        expect(lab.locator(".pad-stats dd").first).to_have_text(str(count))
        open_example();press("数据日志")
        expect(source_choice).to_contain_text("controller-demo")
        press("手柄观察");no_calls()
        ok("三页键盘切换，控制器离页卸载，两份缓存与最新日志互相隔离")
        restart()
        p.evaluate("""()=>{
          const evt=new Event('gamepaddisconnected')
          Object.defineProperty(evt,'gamepad',{value:observation.pads[0]})
          window.dispatchEvent(evt)
        }""")
        expect(lab.locator(".pad-keys")).to_be_visible()
        p.evaluate("observation.pads[1]=null")
        check_stopped("已断开")
        restart()
        p.evaluate("window.dispatchEvent(new Event('pagehide'))")
        check_stopped("失去焦点")
        restart()
        p.evaluate("""()=>{
          Object.defineProperty(document,'hidden',{configurable:true,value:true})
          document.dispatchEvent(new Event('visibilitychange'))
          delete document.hidden
          document.dispatchEvent(new Event('visibilitychange'))
        }""")
        check_stopped("失去焦点")
        restart()
        p.evaluate("observation.pads[0].axes[0]=NaN")
        check_stopped("异常")
        press("清空");press("确认清空")
        p.evaluate("observation.denied=true")
        press("开始观察")
        check_stopped("不允许访问")
        expect(seen).to_contain_text("访问受限")
        p.evaluate("observation.denied=false;observation.pads=[observation.pad()]")
        press("开始观察")
        expect(lab.locator(".pad-keys")).to_be_visible()
        press("自定义控制器");no_calls()
        press("手柄观察")
        check_stopped("已切页")
        restart()
        p.keyboard.press("Escape")
        expect(lab).to_have_count(0);no_calls()
        ok("断开、隐藏、异常读数、权限拒绝、切页和关闭均停止，不自动重启")
        go("自定义控制器")
        expect(lab.locator(".wire-start")).to_be_visible()
        expect(btn("自定义控制器",lab)).to_have_attribute("aria-pressed","true")
        press("手柄观察")
        expect(lab.locator(".pad-stats")).to_have_count(0)
        press("关闭输入观察")
        go("切换至深色")
        expect(p.locator(".application")).to_have_attribute("data-theme","dark")
        p.evaluate("Object.defineProperty(navigator,'getGamepads',{value:undefined})")
        go("输入观察")
        expect(btn("开始观察",lab)).to_be_disabled()
        expect(seen).to_contain_text("未提供接口")
        press("兼容性检查")
        shot("pad-unsupported")
        open_example();stick.press("ArrowRight")
        expect(axes.first).to_have_text("0.10")
        press("示例按键 B1");shot("pad-demo-dark")
        layout(320,590);shot("pad-demo-dark-small")
        press("关闭输入观察")
        expect(lab).to_have_count(0);no_calls()
        ok("全局搜索直达控制器，重开时缓存清空，深色、无接口也可体验示例")
        assert not errors,errors
        success=True
    except Exception:
        print("failed",engine,errors,flush=True)
        try:shot("pad21-failed")
        except Exception:pass
        raise
    finally:
        result=dict(engine=engine,sha256=hashlib.sha256(source.read_bytes()).hexdigest(),
                    tests=done,errors=errors,success=success)
        (dest/(engine+"-pad21.json")).write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--page',required=True,type=Path)
    parser.add_argument('--out',required=True,type=Path)
    parser.add_argument('--engine',choices=['edge','webkit'],default='edge')
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    with sync_playwright() as pw:
        b=pw.webkit.launch() if args.engine=='webkit' else pw.chromium.launch(channel='msedge',
            args=['--no-first-run','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        ctx=b.new_context(offline=True,locale='zh-CN',reduced_motion='reduce',accept_downloads=True,
            viewport={'width':1440,'height':900},color_scheme='light')
        ctx.add_init_script(inject)
        try:check(ctx.new_page(),args.page.resolve(),args.out,args.engine)
        finally:b.close()
