"""Relay 0.21 数据日志独立验收。只使用本地页面与合成环境样本。"""
import argparse
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

HEADER = "time_ms,source,channel,value,unit"

def sample(name, text):
    return {"name": name, "mimeType": "text/tab-separated-values" if name.endswith(".tsv") else "text/csv",
            "buffer": text.encode("utf-8")}

def check(page, source, dest, engine):
    errors, tests, layouts = [], [], []
    def save(label):
        page.screenshot(path=dest/(engine+"-"+label+".jpg"),type="jpeg",quality=93)
    def ok(msg):
        tests.append(msg)
        print(engine,msg,flush=True)
    page.on("pageerror",lambda err:errors.append(str(err)[:240]))
    page.on("request",lambda req:errors.append("外部请求") if req.url.startswith(("http:","https:","ws:","wss:")) else None)
    page.set_default_timeout(12000)
    page.goto(source.as_uri())
    lab=page.locator(".log-review:visible")
    def layout(tag,width,height):
        page.set_viewport_size({"width":width,"height":height})
        page.wait_for_timeout(150)
        row=lab.evaluate("""root=>{
            const children=[...root.querySelectorAll('.log-toolbar,.log-match,.log-match-head,.log-file-select,.log-options,.log-columns,.log-columns>div,.log-match-actions,.log-filters,.log-quality,.log-trace,.log-start,.log-domain')];
            const overflow=[root,root.parentElement,...children].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.scrollWidth-e.clientWidth]);
            return {width:root.clientWidth,overflow}
        }""")
        layouts.append([tag,row])
        if row["overflow"]:errors.append([tag,row["overflow"]])
    def button(name):return lab.get_by_role("button",name=name,exact=True)
    def label(name):return lab.get_by_label(name,exact=True)
    def scroll_up():lab.evaluate("x=>x.closest('.sheet-scroll').scrollTo(0,0)")
    def choose(*files):label("选择日志 CSV").set_input_files(list(files))
    try:
        standalone=page.evaluate("typeof window.qaIncoming==='function'")
        if not standalone:
            expect(page.get_by_role("button",name="设备中心",exact=True)).to_be_visible()
            page.keyboard.press("Control+k")
            page.get_by_role("combobox",name="搜索命令").fill("数据日志")
            page.keyboard.press("Enter")
        expect(lab).to_be_visible()
        expect(label("日志来源")).to_be_visible()
        layout("日志",1280,940)
        header=HEADER+"\n0,room-A,temp,28.1,°C\n25,room-A,temp,28.6,°C\n"
        choose(sample("long.csv",header))
        expect(lab.locator(".log-domain")).to_contain_text("room-A")
        label("时间游标").press("End")
        expect(label("时间游标")).to_have_value("1")
        button("匹配列").click()
        expect(lab.locator(".log-match h3")).to_be_focused()
        page.keyboard.press("Escape")
        expect(label("时间游标")).to_have_value("1")
        expect(button("匹配列")).to_be_focused()
        button("匹配列").press("Enter")
        button("环境示例").click()
        expect(lab.locator(".log-raw tbody tr")).to_have_count(3)
        expect(label("时间单位")).to_have_value("us")
        expect(label("来源列")).to_have_value("1")
        expect(label("第 3 列单位")).to_have_value("°C")
        layout("自动匹配",1180,960)
        save("preview")
        label("时间单位").select_option("s")
        expect(lab.get_by_role("status")).to_contain_text("与表头不一致")
        label("时间单位").select_option("us")
        button("取消全选").click()
        expect(button("确认导入")).to_be_disabled()
        button("全部选中").click()
        lab.get_by_role("checkbox",name="导入第 4 列 相对湿度[%]",exact=True).press("Space")
        label("第 5 列通道名").fill("室内光照")
        label("第 5 列单位").fill("lux")
        button("确认导入").click()
        expect(label("日志通道").locator("option")).to_have_count(2)
        label("日志通道").select_option("1")
        expect(lab.locator(".log-trace figcaption small")).to_have_text("lux")
        expect(lab.locator(".log-domain")).to_contain_text("室内光照")
        ok("标准 CSV 直读、Esc 还原游标和焦点、预览、全选与空选、键盘操作、通道和单位编辑")
        before=lab.locator(".log-domain").inner_text()
        choose(sample("bad.csv","time_ms,温度[°C],湿度[%]\n0,20,30\n1,20,32\n2,20,31\n\n3,NaN,32"))
        button("确认导入").click()
        expect(lab.get_by_role("alert")).to_contain_text("第 6 行")
        expect(lab.get_by_role("alert")).to_contain_text("温度")
        save("error")
        lab.get_by_role("checkbox",name="导入第 2 列 温度[°C]",exact=True).uncheck()
        expect(lab.get_by_role("alert")).to_have_count(0)
        button("取消匹配").click()
        assert lab.locator(".log-domain").inner_text()==before
        expect(label("日志通道")).to_have_value("1")
        ok("预览之外的坏值按原始物理行与通道报错，取消后原日志与选择完整保留")
        raw="时点\t温度[°C]\t备注\n9007199254740992\t18.3\t首行\n\n9007199254740993\t18.4\t二行\n9007199254740991\t18.5\t倒序"
        choose(sample("外部记录.tsv",raw))
        expect(button("确认导入")).to_be_disabled()
        label("时间列").select_option("0")
        expect(button("确认导入")).to_be_disabled()
        label("时间单位").select_option("us")
        label("固定来源名称").fill("观测点 B")
        for w in (780,620,493,410,382,350,320):
            layout("匹配"+str(w),w,820)
            if w==382:
                scroll_up()
                save("small")
        layout("宽表",1200,900)
        button("确认导入").click()
        expect(lab.locator(".log-domain")).to_contain_text("观测点 B")
        expect(lab.locator(".log-quality dd").nth(1)).to_have_text("0")
        expect(lab.locator(".log-quality dd").nth(2)).to_have_text("1")
        label("时间游标").press("ArrowRight")
        expect(lab.locator(".log-trace figcaption b")).to_have_text("相对 0.001 ms")
        expect(lab.locator(".log-raw-time")).to_contain_text("9007199254740993")
        expect(lab.locator(".log-trace figcaption")).to_contain_text("第 4 行")
        save("precise")
        layout("结果窄屏",320,670)
        ok("TSV、自定义时间列、未选单位拦截、大时间戳微秒差、原始行号、倒序与窄屏")
        page.set_viewport_size({"width":1240,"height":940})
        mixed="source,clock_id,time_ms,照度[lx]\n窗边,A,10,200\n窗边,B,10,280\n窗边,A,11,240"
        wide="time_s,气压[hPa]\n1.245,1010\n1.248,1012"
        choose(sample("one.csv",mixed),sample("two.csv",wide),sample("three.csv",HEADER+",clock_id\n999,room-Q,temp,22,°C,A\n"))
        expect(label("预览文件").locator("option")).to_have_count(3)
        label("预览文件").select_option("1")
        expect(label("时间单位")).to_have_value("s")
        label("固定来源名称").fill("室外气压")
        label("预览文件").select_option("2")
        expect(lab.locator(".log-match")).to_contain_text("标准长表")
        label("预览文件").select_option("0")
        expect(label("时钟列")).to_have_value("1")
        if standalone:page.evaluate("document.documentElement.setAttribute('data-theme','dark')")
        layout("混合文件",1110,920)
        save("mixed")
        button("确认导入").click()
        expect(label("日志来源").locator("option")).to_have_count(4)
        label("日志来源").select_option("2")
        expect(lab.locator(".log-domain")).to_contain_text("室外气压")
        expect(lab.locator(".log-quality dd").first).to_have_text("3 ms")
        label("日志来源").select_option("3")
        expect(lab.locator(".log-trace figcaption b")).to_have_text("999 ms")
        ok("混合三个文件独立确认、同源时钟隔离、秒转毫秒、标准六列时间不平移")
        if standalone:
            page.evaluate("""text=>window.qaIncoming(new File([text],"standard.csv"))""",header.replace("room-A","room-B"))
            expect(lab.locator(".log-domain")).to_contain_text("room-B")
            ok("标准内存 File 可直接送入只读日志")
        assert not errors,errors
    except Exception:
        save("failure")
        import traceback
        errors.append(traceback.format_exc()[-700:])
        raise
    finally:
        (dest/(engine+"-logs21.json")).write_text(json.dumps(dict(engine=engine,tests=tests,layouts=layouts,errors=errors),ensure_ascii=False,indent=2),encoding="utf-8")

if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--page",required=True,type=Path)
    cli.add_argument("--out",required=True,type=Path)
    cli.add_argument("--engine",choices=["edge","webkit"],default="edge")
    args=cli.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    expect.set_options(timeout=12000)
    with sync_playwright() as pw:
        browser=pw.webkit.launch() if args.engine=="webkit" else pw.chromium.launch(channel="msedge",args=["--no-first-run","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        ctx=browser.new_context(offline=True,locale="zh-CN",reduced_motion="reduce",viewport={"width":1280,"height":940})
        try:check(ctx.new_page(),args.page.resolve(),args.out,args.engine)
        finally:browser.close()
