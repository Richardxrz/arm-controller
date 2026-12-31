"""个人布局的本地浏览器回归，覆盖并发写入、存储失败与应用边界。仅生成合成工程。
python -B -X utf8 relay/lab/layouts29.py docs 新报告目录 --engine edge webkit
"""
from contextlib import nullcontext
from hashlib import sha256
from pathlib import Path
import argparse
import json
import re

from playwright.sync_api import expect,sync_playwright
from media26 import browser_temp,browser_for,drained,server,session


# 只访问当前临时浏览器中的个人布局演示记录。原始字节不写入报告。
STORE="""arg=>new Promise((resolve,reject)=>{
  const op=indexedDB.open('relay.personal-layouts.v1',1)
  op.onerror=()=>reject(op.error)
  op.onsuccess=()=>{
    const db=op.result
    try{
      const tx=db.transaction('collections',arg?'readwrite':'readonly')
      const store=tx.objectStore('collections')
      let read
      tx.oncomplete=()=>resolve(arg?true:read.result)
      tx.onabort=()=>reject(tx.error)
      if(arg)store.put(arg.data,'layouts')
      else read=store.get('layouts')
    }catch(e){reject(e)}finally{db.close()}
  }
})"""
DENY="""(()=>{
  const open=IDBFactory.prototype.open
  IDBFactory.prototype.open=function(name,...args){
    if(name==='relay.personal-layouts.v1')throw new DOMException('测试','SecurityError')
    return open.call(this,name,...args)
  }
})()"""
QUOTA="""()=>{
  const put=IDBObjectStore.prototype.put
  window.restorePut=()=>{IDBObjectStore.prototype.put=put;delete window.restorePut}
  IDBObjectStore.prototype.put=function(...args){
    if(this.transaction.db.name==='relay.personal-layouts.v1')
      throw new DOMException('测试','QuotaExceededError')
    return put.apply(this,args)
  }
}"""

class Layout:
    def __init__(self,ctx,url,errors):
        p=self.p=ctx.new_page()
        p.on('pageerror',lambda _:errors.append('页面异常'))
        p.set_default_timeout(10000)
        self.ui=p.locator('dialog.layout-editor[open]')
        self.main=p.locator('.work-layout')
        self.lib=self.ui.locator('.personal-layouts')
        self.rows=self.lib.locator('.personal-row')
        self.add=self.lib.locator('[data-cmd="personal-add"]')
        self.refresh=self.lib.locator('[data-cmd="personal-refresh"]')
        self.enter=self.ui.locator('.personal-form input')
        self.ok=self.ui.locator('[data-cmd="personal-save"]')
        self.alert=self.ui.locator('[role="alert"]')
        p.goto(url,wait_until='domcontentloaded',timeout=45000)
        expect(self.ui).to_be_visible(timeout=30000)
        self.ready()

    def ready(self):
        expect(self.lib).to_have_attribute('data-mode',re.compile('^(saved|protected|temporary)$'))
        expect(self.refresh).to_be_enabled()
        return self.lib.get_attribute('data-mode')

    def name(self,label):
        return self.ui.get_by_role('button',name=label,exact=True)

    def esc(self):
        self.p.keyboard.press('Escape')

    def begin(self,title):
        self.add.click()
        expect(self.enter).to_be_focused()
        self.enter.fill(title)

    def save(self,title,index):
        self.begin(title)
        self.ok.click()
        expect(self.rows).to_have_count(index+1)
        expect(self.name('预览个人布局 '+title)).to_be_focused()

    def open(self):
        self.p.get_by_label('展开状态岛',exact=True).click()
        self.p.get_by_label('控制中心 · 工作台布局',exact=True).click()
        return self.ready()

    def stored(self):
        return self.p.evaluate("()=>JSON.parse(localStorage.getItem('relay.workspace.layout.v1'))")

    def size(self,w,h):
        self.p.set_viewport_size(dict(width=w,height=h))
        expect(self.main).to_have_attribute('data-size','mobile' if w<=740 else
                                            'desktop' if w>=1001 and h>=641 else 'compact')
        self.p.wait_for_timeout(180)

    def check(self):
        violations=self.ui.evaluate("""el=>{
          const result=[]
          if(document.documentElement.scrollWidth>innerWidth+2)result.push('document')
          for(const obj of [el,...el.querySelectorAll('section,.sheet-scroll,.sheet-head,.sheet-tools,.personal-list,.personal-row,.personal-form,.personal-sample,.personal-submit')]){
            if(obj.scrollWidth>obj.clientWidth+2)result.push((obj.className||obj.tagName)+' '+obj.scrollWidth+'/'+obj.clientWidth)
          }
          for(const b of el.querySelectorAll('button,input')){
            if(!b.offsetWidth)continue
            const r=b.getBoundingClientRect()
            if(r.left<-1||r.right>innerWidth+1)result.push('horizontal')
          }
          return result
        }""")
        assert not violations,(self.p.viewport_size,violations)

    def shot(self,folder,label):
        self.p.wait_for_timeout(180)
        self.p.screenshot(path=str(folder/(label+'.jpg')),type='jpeg',quality=90,animations='disabled')


def run(browser,url,offline,folder):
    report=dict(browser=browser.version,offline=offline)
    errors=[]
    ctx=session(browser,url,offline,errors)
    try:
        a=Layout(ctx,url,errors)
        p=a.p
        report.update(version=p.locator('.status .version').inner_text(),mode=a.ready())
        assert report['mode'] in ('saved','temporary')
        expect(a.rows).to_have_count(0)
        baseline=a.stored()
        a.name('输入调试').click()
        a.name('左侧').click()
        a.name('上方').click()
        widths=[]
        for key in ['inputWidth','sideWidth','secondaryHeight']:
            control=a.ui.locator('#layout-'+key)
            old=control.input_value()
            control.press('ArrowRight')
            widths.append(control.input_value())
            assert old!=widths[-1]
        a.save('个人工作台 A',0)
        assert a.stored()==baseline
        a.name('数据分析').click()
        a.save('个人工作台 B',1)
        a.begin('  个人工作台　ｂ  ')
        a.ok.click()
        expect(a.alert).to_contain_text('同名')
        a.esc()
        expect(a.add).to_be_focused()
        expect(a.rows).to_have_count(2)
        a.name('预览个人布局 个人工作台 A').click()
        expect(a.main).to_have_attribute('data-side','left')
        expect(a.main).to_have_attribute('data-secondary','top')
        assert a.stored()==baseline
        a.shot(folder,'two')
        a.name('取消').click()
        expect(a.ui).to_have_count(0)
        expect(a.main).to_have_attribute('data-layout','daily')
        assert a.stored()==baseline
        a.open()
        a.name('预览个人布局 个人工作台 A').click()
        a.name('应用布局').click()
        expect(a.ui).to_have_count(0)
        applied=a.stored()
        assert applied and applied['side']=='left' and applied['secondary']=='top' and applied['inputs']=='docked'
        assert all(applied[k] is not None for k in ['inputWidth','sideWidth','secondaryHeight'])
        p.keyboard.press('Control+s')
        with p.expect_download(timeout=15000) as dl:
            p.get_by_label('导出项目文件',exact=True).click()
        dest=folder/'layout.relay'
        dl.value.save_as(str(dest))
        data=json.loads(dest.read_bytes())
        assert data['workspace']['layout']==applied and '个人工作台' not in json.dumps(data,ensure_ascii=False)
        report.update(ratios=[applied[k] for k in ['inputWidth','sideWidth','secondaryHeight']],
                      projectOmitsNames=True,previewNotApplied=True)
        a.esc()
        a.open()
        a.name('重命名布局 个人工作台 A').click()
        expect(a.enter).to_have_value('个人工作台 A')
        a.enter.fill('私有布局 ' + '云'*27)
        a.enter.press('Enter')
        long_name='私有布局 ' + '云'*27
        expect(a.name('预览个人布局 '+long_name)).to_be_focused()
        a.name('用当前预览更新 个人工作台 B').click()
        expect(a.name('返回')).to_be_focused()
        a.esc()
        expect(a.name('预览个人布局 个人工作台 B')).to_be_focused()
        a.name('演示').click()
        a.name('用当前预览更新 个人工作台 B').click()
        a.ok.click()
        expect(a.name('预览个人布局 个人工作台 B')).to_have_attribute('aria-pressed','true')
        a.name('预览个人布局 '+long_name).click()
        report['sizes']=[]
        for w,h in [(320,568),(390,844),(568,320),(740,640),(741,640),(1024,768),(1440,900)]:
            a.size(w,h)
            a.check()
            expect(a.name('预览个人布局 '+long_name)).to_have_attribute('aria-pressed','true')
            a.name('移除布局 '+long_name).click()
            expect(a.name('返回')).to_be_focused()
            a.check()
            if w in [320,568]:a.shot(folder,'confirm-'+str(w))
            a.esc()
            expect(a.rows).to_have_count(2)
            a.check()
            if w in [320,1024]:a.shot(folder,'list-'+str(w))
            assert a.stored()==applied
            report['sizes'].append([w,h])
        a.size(1366,820)
        assert widths==[a.ui.locator('#layout-'+k).input_value() for k in ['inputWidth','sideWidth','secondaryHeight']]
        if report['mode']=='saved':
            b=Layout(ctx,url,errors)
            expect(b.rows).to_have_count(2)
            b.begin('旧窗口')
            p.bring_to_front()
            a.save('另一个窗口',2)
            b.p.bring_to_front()
            b.ok.click()
            expect(b.alert).to_contain_text('另一个窗口已更新')
            b.esc()
            b.refresh.click()
            expect(b.rows).to_have_count(3)
            expect(b.name('预览个人布局 另一个窗口')).to_be_visible()
            expect(b.name('预览个人布局 旧窗口')).to_have_count(0)
            b.p.close()
            p.bring_to_front()
            report.update(conflictProtected=True)
        else:
            a.save('另一个窗口',2)
        for i in range(3,8):
            a.save('测试面板 '+str(i),i)
        expect(a.add).to_be_disabled()
        a.name('移除布局 测试面板 7').click()
        a.ok.click()
        expect(a.rows).to_have_count(7)
        expect(a.add).to_be_enabled()
        assert a.stored()==applied
        a.name('预览个人布局 个人工作台 B').click()
        expect(a.main).to_have_attribute('data-layout','demo')
        a.esc()
        expect(a.ui).to_have_count(0)
        assert a.stored()==applied
        report.update(maximum=8,retainedAfterRemoval=7)
        if report['mode']=='saved':
            a.open()
            expect(a.rows).to_have_count(7)
            original=p.evaluate(STORE,None)
            p.evaluate(QUOTA)
            a.begin('空间不足')
            a.ok.click()
            expect(a.alert).to_contain_text('未能保存')
            p.evaluate("()=>window.restorePut()")
            assert p.evaluate(STORE,None)==original
            a.esc()
            corrupt={'revision':'测试损坏的记录','items':[]}
            p.evaluate(STORE,{'data':corrupt})
            assert p.evaluate(STORE,None)==corrupt
            a.refresh.click()
            expect(a.lib).to_have_attribute('data-mode','protected')
            expect(a.add).to_be_disabled()
            a.name('模型检查').click()
            a.name('取消').click()
            assert a.stored()==applied and p.evaluate(STORE,None)==corrupt
            report.update(failedWritePreserved=True,brokenProtected=True)
        stats=drained(p)
        assert not errors and not stats['calls'] and not stats['otherDevices'],errors
    finally:ctx.close()
    ctx=session(browser,url,offline,errors)
    try:
        ctx.add_init_script(script=DENY)
        c=Layout(ctx,url,errors)
        assert c.ready()=='temporary'
        c.save('暂存',0)
        expect(c.lib).to_contain_text('仅本页')
        c.esc()
        assert c.open()=='temporary'
        expect(c.rows).to_have_count(1)
        c.p.close()
        d=Layout(ctx,url,errors)
        assert d.ready()=='temporary'
        expect(d.rows).to_have_count(0)
        stats=drained(d.p)
        assert not errors and not stats['calls'] and not stats['otherDevices'],errors
        report.update(deniedIsTemporary=True,passed=True)
    finally:ctx.close()
    return report


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('source',type=Path)
    p.add_argument('out',type=Path)
    p.add_argument('--engine',nargs='+',choices=('edge','webkit'),default=['edge','webkit'])
    args=p.parse_args()
    if not __debug__:p.error('请开启 Python 断言。')
    source=args.source.resolve()
    offline=source.is_file()
    if offline and source.suffix.lower()!='.html':p.error('请提供本地网页入口。')
    if not offline and not (source/'relay/index.html').is_file():p.error('请提供包含 relay/index.html 的构建目录。')
    out=args.out.resolve()
    if out.is_relative_to(source):p.error('请把报告放在本机构建目录外。')
    out.mkdir(parents=True,exist_ok=False)
    report={'engines':{},'passed':False}
    with browser_temp(out), (nullcontext(source.as_uri()) if offline else server(source)) as base, sync_playwright() as pw:
        url=base+('#layout' if offline else 'relay/#layout')
        for engine in dict.fromkeys(args.engine):
            folder=out/engine
            folder.mkdir()
            browser=browser_for(pw,engine)
            try:
                report['engines'][engine]=run(browser,url,offline,folder)
                print(engine,'个人布局验证通过',flush=True)
            finally:browser.close()
    report['passed']=True
    (out/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')


if __name__=='__main__':
    main()
