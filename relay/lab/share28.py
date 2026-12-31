"""检查 .relay 分享副本。输入来自内置合成记录与现场生成的虚构标记。
python -B -X utf8 relay/lab/share28.py docs ../project-sharing --engine edge webkit
也可把 docs 换为本地 Relay.html 或独立的 Relay-Offline.html。
"""
from contextlib import nullcontext
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import argparse
import json

from playwright.sync_api import expect,sync_playwright
from media26 import browser_temp,browser_for,drained,server,session


def synthetic(source):
    data=deepcopy(source)
    assert len(data['clips'])==1 and data['version']==2
    clip=data['clips'][0]
    # 内置演示的三角函数在不同引擎可相差末位。跨端字节比较使用完全相同的二进制有理数。
    # 原始演示仍由每个引擎独立做逐帧全精度深比。
    for i,row in enumerate(clip['frames']):
        row[1:7]=[((i+j*3)%17-8)/32 for j in range(6)]
    clip.update(name='TEST_PRIVATE 甲',date='TEST_PRIVATE 显示日期')
    data['created']='2001-02-03T04:05:06.000Z'
    clip['trace']['started']='2001-02-03T04:05:04.800Z'
    data['devices'].append(dict(id='node33',active=False,name='TEST_PRIVATE 乙'))
    for i,row in enumerate(clip['trace']['revisions']):
        row['devices'].append(dict(id='node'+str(7+i),active=True,name='TEST_PRIVATE '+str(i)))
        row['evidence']={'body':dict(grade='measured' if i else 'estimate',note='TEST_PRIVATE 修订'+str(i))}
    data['workspace']['evidence']={'geometry':dict(grade='document',note='TEST_PRIVATE 说明甲'),
                                   'body':dict(grade='estimate',note='TEST_PRIVATE 说明乙')}
    return data


def expected_share(project):
    copy=deepcopy(project)
    def clean(row,evidence):
        for d in row['devices']:
            if 'name' in d:d['name']='N'+d['id'][4:]
        for value in evidence.values():
            value['note']=''
            if value['grade'] in ['document','measured']:value['grade']='pending'
    clean(copy,copy.get('workspace',{}).get('evidence',{}))
    for i,clip in enumerate(copy['clips']):
        clip.update(name=f'片段 {i+1:02}',date='已隐藏')
        for row in clip.get('trace',{}).get('revisions',[]):clean(row,row['evidence'])
    return copy


# 上下文独立且只装合成数据。比较本地目录和各条正文，不把内容写进验证报告。
def storage(page):
    snapshot=page.evaluate("""async()=>{
      const open=name=>new Promise(resolve=>{
        const r=indexedDB.open(name)
        r.onupgradeneeded=()=>r.transaction.abort()
        r.onerror=()=>resolve(null)
        r.onsuccess=async()=>{
          const db=r.result, names=Array.from(db.objectStoreNames)
          try{
            const tx=db.transaction(names,'readonly')
            const rows=names.map(store=>new Promise((ok,fail)=>{
              const req=tx.objectStore(store).getAll()
              req.onsuccess=()=>ok([store,req.result])
              req.onerror=fail
            }))
            resolve(await Promise.all(rows))
          }catch{resolve(null)}finally{db.close()}
        }
      })
      return JSON.stringify(await Promise.all(['relay.keep.v1','relay.workspace.v1','relay.recovery.v1'].map(open)))
    }""")
    return sha256(snapshot.encode()).hexdigest(),json.loads(snapshot)[0] is not None


def check(browser,url,offline,folder):
    errors=[]
    ctx=session(browser,url,offline,errors)
    page=ctx.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror',lambda _:errors.append('页面错误'))
    panel=page.locator('dialog.project-sheet[open]')
    cmd=lambda name:panel.locator('[data-cmd="share-'+name+'"]')
    receipt=panel.locator('[data-share-result]')
    opening=panel.locator('.open-confirm')
    origin=lambda name:expect(panel.locator('[data-share-review]')).to_have_attribute('data-origin',name)
    label=lambda value:panel.get_by_role('button',name=value,exact=True)
    report={'browser':browser.version,'offline':offline}
    def file(label_name,locator,share=True):
        with page.expect_download(timeout=14000) as download:locator.click()
        item=download.value
        assert item.suggested_filename.startswith('Relay-Share-' if share else 'Relay-Project-')
        assert item.suggested_filename.endswith('.relay') and 'PRIVATE' not in item.suggested_filename
        path=folder/(label_name+'.relay')
        item.save_as(str(path))
        data=path.read_bytes()
        obj=json.loads(data)
        if share:
            expect(receipt).to_have_attribute('data-share-result','requested')
            assert b'TEST_PRIVATE' not in data and 'TEST_PRIVATE' not in json.dumps(obj,ensure_ascii=False)
        return obj
    def choose(obj):
        panel.get_by_label('选择项目文件',exact=True).set_input_files(
            dict(name='TEST_PRIVATE 文件名.relay',mimeType='application/json',buffer=json.dumps(obj).encode()))
        expect(opening).to_be_visible()
    def cancel():
        cmd('cancel').click()
        expect(cmd('check')).to_be_focused()
        expect(panel.locator('[data-share-review]')).to_have_count(0)
    def inspect(where):
        cmd('check').click()
        origin(where)
        expect(cmd('cancel')).to_be_focused()
        expect(receipt).to_have_text('')
        assert 'TEST_PRIVATE' not in panel.text_content()
    try:
        page.goto(url,wait_until='domcontentloaded',timeout=35000)
        expect(panel).to_be_visible(timeout=30000)
        origin('sample')
        sample=file('example-share',cmd('export'))
        cancel()
        demo=file('example',label('导出预览副本'),False)
        assert sample==expected_share(demo)
        report['frames']=len(demo['clips'][0]['frames'])
        assert report['frames']==121 and demo['clips'][0]['frames'][60][-1]==1
        report['revisions']=len(demo['clips'][0]['trace']['revisions'])
        source=synthetic(demo)
        report['inputHash']=sha256(json.dumps(source).encode()).hexdigest()
        label('返回').click()
        expect(opening).to_have_count(0)
        before=file('current',label('导出项目文件'),False)
        choose(source)
        expect(panel.locator('[data-evidence-current] [data-evidence-group]')).to_have_count(2)
        inspect('preview')
        expect(panel.locator('[data-share-downgraded="2"]')).to_be_visible()
        expect(panel.locator('.share-peek')).to_contain_text('9 处')
        panel.locator('.share-peek summary').click()
        expect(panel.locator('.share-originals li')).to_have_count(6)
        expect(panel.locator('.share-originals')).to_contain_text('TEST_PRIVATE')
        label('下一页').click()
        expect(panel.locator('.share-originals li')).to_have_count(3)
        panel.locator('.share-peek summary').click()
        expect(panel.locator('.share-originals')).to_have_count(0)
        assert 'TEST_PRIVATE' not in panel.text_content()
        page.keyboard.press('Escape')
        expect(opening).to_be_visible()
        expect(cmd('check')).to_be_focused()
        assert file('original-after-cancel',label('导出预览副本'),False)==source
        report['cancelled']=True
        inspect('preview')
        # 浏览器拒绝触发下载时，错误不携带用户文字，原文仍隐藏，且允许再次尝试。
        page.evaluate("""()=>{
          const base=HTMLAnchorElement.prototype.click
          HTMLAnchorElement.prototype.click=function(){
            if(this.download?.startsWith('Relay-Share-')){
              HTMLAnchorElement.prototype.click=base
              throw Error('TEST_PRIVATE 拒绝')
            }
            return base.call(this)
          }
        }""")
        cmd('export').click()
        expect(panel.get_by_role('alert')).to_contain_text('无法请求下载')
        assert 'TEST_PRIVATE' not in panel.text_content()
        result=file('shared',cmd('export'))
        assert result==expected_share(source)
        report.update(downgraded=2,fields=9,retry=True,deepMatch=True,
                      shareHash=sha256((folder/'shared.relay').read_bytes()).hexdigest())
        cancel()
        assert file('original-after-share',label('导出预览副本'),False)==source
        label('返回').click()
        after=file('current-after',label('导出项目文件'),False)
        for obj in [before,after]:obj.pop('created')
        assert before==after
        report['unchanged']=True
        choose(result)
        inspect('preview')
        assert file('second',cmd('export'))==result
        report['idempotent']=True
        cancel()
        label('返回').click()
        v1=deepcopy(source)
        v1.pop('workspace')
        v1['version']=1
        v1['clips'][0].pop('trace')
        choose(v1)
        inspect('preview')
        assert file('old',cmd('export'))==expected_share(v1)
        report['legacy']=True
        cancel()
        label('返回').click()
        choose(source)
        if panel.get_by_role('button',name='保留为保存点').count():
            label('保留为保存点').click()
            panel.locator('#savepoint-name').fill('TEST_PRIVATE 留存')
            label('保存副本').click()
            expect(opening).to_be_visible()
            label('返回').click()
            row=panel.locator('.project-row[data-kept=true]')
            expect(row).to_have_count(1)
            row.locator('.project-load').click()
            expect(opening).to_be_visible()
            page.wait_for_timeout(1000)
            saved,present=storage(page)
            assert present
            inspect('preview')
            assert file('kept',cmd('export'))==result
            cancel()
            assert file('kept-after',label('导出预览副本'),False)==source
            assert storage(page)[0]==saved
            report['stored']=True
        else:report['stored']=False
        label('确认切换').click()
        expect(panel).to_have_count(0)
        page.keyboard.press('Control+s')
        expect(panel).to_be_visible()
        expect(label('撤回上次项目切换')).to_be_visible()
        inspect('current')
        applied=file('applied',cmd('export'))
        cancel()
        regular=file('ordinary',label('导出项目文件'),False)
        applied.pop('created')
        ordinary=expected_share(regular)
        ordinary.pop('created')
        assert applied==ordinary
        assert regular['clips']==source['clips']
        expect(label('撤回上次项目切换')).to_be_visible()
        edited=deepcopy(regular)
        edited['workspace']['evidence']['body']['note']='TEST_PRIVATE 另一条'
        edited['clips'][0]['trace']['revisions'][1]['evidence']['body']['note']='TEST_PRIVATE 修订替换'
        choose(edited)
        current=opening.locator('[data-evidence-current]')
        expect(current.locator('[data-evidence-group]')).to_have_count(1)
        expect(current).to_contain_text('说明变更')
        panel.locator('.share-histories>summary').click()
        paired=panel.locator('[data-history-reason=paired]')
        paired.locator(':scope>summary').click()
        expect(paired.locator('[data-revision="60"]')).to_contain_text('第 61 帧')
        expect(paired.locator('[data-evidence-group]')).to_have_count(1)
        assert 'TEST_PRIVATE 另一条' not in current.text_content()
        current.locator('summary').click()
        expect(current).to_contain_text('TEST_PRIVATE 另一条')
        label('返回').click()
        assert file('after-review',label('导出项目文件'),False)['clips']==regular['clips']
        report['compared']=True
        label('关闭项目面板').click()
        page.locator('button[data-cmd="versions"]').click()
        versions=page.locator('dialog[data-panel="versions"]')
        expect(versions).to_be_visible()
        actual=versions.locator('[data-current-version]').inner_text().strip()
        backup=versions.locator('[data-cmd="backup-project"]')
        expect(backup).to_have_count(0)
        def version_file(number):
            value=dict(format='relay-versions',schema=1,web=number,stable='0.21.0')
            versions.locator('input[type=file]').set_input_files(
                dict(name='version.json',mimeType='application/json',buffer=json.dumps(value).encode()))
            expect(versions.locator('[data-peer]')).to_contain_text(number)
        version_file(actual)
        expect(backup).to_have_count(0)
        version_file('1.2.3')
        expect(backup).to_be_visible()
        expect(versions.locator('[data-backup-version]')).to_contain_text(actual)
        expect(versions.locator('[data-backup-version]')).to_contain_text('1.2.3')
        restored=file('version-backup',backup,False)
        assert restored['clips']==regular['clips'] and restored['devices']==regular['devices']
        assert restored['workspace']['evidence']==regular['workspace']['evidence']
        expect(versions.locator('[data-current-version]')).to_have_text(actual)
        versions.get_by_role('button',name='清除文件比对').click()
        expect(backup).to_have_count(0)
        versions.locator('[data-cmd="close-versions"]').click()
        report['backup']=True
        page.locator('nav').get_by_text('数据回放',exact=True).click()
        replay=page.locator('.replay')
        expect(replay).to_be_visible()
        replay.locator('.clip:not([data-clip="0"])').first.click()
        direct=replay.locator('[data-cmd="download-clip"]')
        exchange=replay.locator('[data-cmd="download-csv"]')
        expect(direct).to_be_visible()
        expect(exchange).to_be_visible()
        def complete(name):
            with page.expect_download(timeout=14000) as dl:direct.click()
            output=dl.value
            assert output.suggested_filename.startswith('Relay-Clip-') and output.suggested_filename.endswith('.relayclip')
            path=folder/(name+'.relayclip')
            output.save_as(str(path))
            return path,json.loads(path.read_bytes())
        clip_path,full=complete('full')
        assert full['clip']==regular['clips'][0]
        with page.expect_download(timeout=14000) as dl:exchange.click()
        data=dl.value
        assert data.suggested_filename.endswith('.csv')
        data.save_as(str(folder/'exchange.csv'))
        lines=(folder/'exchange.csv').read_text(encoding='utf-8-sig').strip().splitlines()
        assert len(lines)==122 and all(len(row.split(','))==7 for row in lines)
        replay.locator('input[aria-label="选择录制文件"]').set_input_files(str(clip_path))
        expect(replay.locator('.clip:not([data-clip="0"])')).to_have_count(2)
        assert complete('again')[1]==full
        report.update(clipExport=True,clipFrames=len(full['clip']['frames']),clipCut=full['clip']['frames'][60][-1],
                      clipVersions=len(full['clip']['trace']['revisions']),csvColumns=7,csvRows=len(lines)-1)
        widths={}
        for width,height in [(1366,820),(1181,690),(1024,650),(900,600),(770,550),(660,490),(568,320),(390,844),(320,568)]:
            page.set_viewport_size({'width':width,'height':height})
            page.wait_for_timeout(130)
            direct.scroll_into_view_if_needed()
            widths[width]=replay.evaluate("""el=>{
              const buttons=Array.from(el.querySelectorAll('.clip-exports button'))
              const container=el.querySelector('.library').getBoundingClientRect()
              const overflow=buttons.some(button=>{
                const b=button.getBoundingClientRect()
                return button.scrollWidth>button.clientWidth+1||b.height<22||
                  b.x<container.x-1||b.right>container.right+1||b.bottom>container.bottom+1
              })
              return {overflow,clips:el.querySelector('.clips').clientHeight}
            }""")
            if width in [1366,320]:page.screenshot(path=str(folder/f'export-{width}.jpg'),quality=83)
        report['replayWidths']=widths
        print('回放布局',widths,flush=True)
        assert all(not row['overflow'] and row['clips']>=38 for row in widths.values())
        info=drained(page)
        assert not errors and not info['calls'] and not info['otherDevices']
        report.update(passed=True,devices=info['calls'],remainingUrls=info['liveUrls'])
        return report
    finally:ctx.close()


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
        url=base+('#share' if offline else 'relay/#share')
        for engine in dict.fromkeys(args.engine):
            folder=out/engine
            folder.mkdir()
            browser=browser_for(pw,engine)
            try:
                report['engines'][engine]=check(browser,url,offline,folder)
                print(engine,'工程分享检查与回读通过',flush=True)
            finally:browser.close()
    assert len({e['inputHash'] for e in report['engines'].values()})==1
    assert len({e['shareHash'] for e in report['engines'].values()})==1
    report['passed']=True
    (out/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')


if __name__=='__main__':
    main()
