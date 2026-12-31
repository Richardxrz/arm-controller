"""以浏览器的真实计时器接收合成数字文本流。不会访问系统串口。"""
import json,sys,hashlib,csv,argparse
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from controller21 import mock
def run(engine,source,out):
    messages=[];errors=[]
    def mark(x):print(engine,x,flush=True);messages.append(x)
    with sync_playwright() as pw:
        b=pw.webkit.launch() if engine=='webkit' else pw.chromium.launch(channel='msedge')
        ctx=b.new_context(offline=True,locale='zh-CN',viewport={'width':1366,'height':840},reduced_motion='reduce',accept_downloads=True)
        ctx.add_init_script(mock)
        p=ctx.new_page()
        p.set_default_timeout(20000)
        p.on('pageerror',lambda e:errors.append(str(e)[:150]))
        p.on('request',lambda r:errors.append('external') if r.url.startswith(('http:','https:','ws:','wss:')) else None)
        lab=p.locator('.input-lab[open]')
        panel=p.locator('.wire-panel')
        def hit(t):panel.get_by_role('button',name=t,exact=True).click()
        def shot(suffix):
            p.wait_for_timeout(260)
            p.screenshot(path=out/(engine+'-'+suffix+'.jpg'),quality=91)
        try:
            p.goto(source.as_uri()+'#controller-demo')
            expect(panel.locator('.wire-metrics dd').first).to_have_text('120')
            assert p.evaluate('privatePort.choices===0&&privatePort.opens===0')
            mark('控制器示例直达，无请求端口')
            hit('串口接收');hit('选择串口')
            panel.get_by_label('波特率').select_option('460800')
            hit('开始接收')
            p.wait_for_function('privatePort.stream!==null')
            p.evaluate(r"""()=>{
              const f=privatePort, keys=Array.from({length:16},(_,i)=>'v'+i+'[uV]')
              f.n=0;f.started=performance.now()
              f.send('time_us,seq,'+keys.join(',')+'\r\n')
              const pump=()=>{
                if(!f.stream)throw Error('中途断开')
                const elapsed=performance.now()-f.started
                const end=Math.floor(elapsed*(INTERVAL))
                while(f.n<end){
                  const rows=[]
                  for(let j=0;j<32&&f.n<end;j++){
                    let n=f.n++
                    const vals=keys.map((_,i)=>((n*3+i*17)%1024-512))
                    rows.push([n*PERIOD,n,...vals].join(','))
                  }
                  const chunk=rows.join('\r\n')+'\r\n'
                  const where=1+f.n%(chunk.length-1)
                  f.send(chunk.slice(0,where));f.send(chunk.slice(where))
                }
                if(elapsed<35400)setTimeout(pump,55)
                else f.finished=elapsed
              }
              pump()
            }""".replace('INTERVAL','0.2' if engine=='edge' else '0.08').replace('PERIOD','5000' if engine=='edge' else '12500'))
            for threshold in [13000,31500,35400]:
                p.wait_for_function('n=>privatePort.finished!=null||performance.now()-privatePort.started>=n',arg=threshold,timeout=35500)
                if threshold==35400:p.wait_for_function('!!privatePort.finished')
                print(engine,threshold,'ms',panel.locator('.wire-metrics dd').all_inner_texts(),flush=True)
            p.wait_for_function("Number(document.querySelector('.wire-metrics dd').textContent.replaceAll(',',''))===privatePort.n")
            shot('continuous')
            hit('停止接收')
            p.wait_for_function('privatePort.closes===1')
            output=out/(engine+'-continuous.csv')
            with p.expect_download(timeout=25000) as info:hit('导出控制器 CSV')
            info.value.save_as(output)
            emitted=p.evaluate('privatePort.n')
            interval=5000 if engine=='edge' else 12500
            with output.open(encoding='utf-8') as stream:
                reader=csv.reader(stream);assert next(reader)==['time_ms','source','channel','value','unit']
                rows=0;start=None
                for i,row in enumerate(reader):
                    assert row[1]=='controller-port'
                    if start is None:start=int(row[3])
                    chan=i%17-1
                    n=start+i//17
                    assert row[0]==('%.3f'%(n*interval/1000))
                    if chan<0:assert row[2:]==['seq',str(n),'count']
                    else:assert row[2:]==['v'+str(chan),str((n*3+chan*17)%1024-512),'uV'],[i,row]
                    rows+=1
                assert rows%17==0 and start+rows//17==emitted
            kept=rows//17
            if engine=='edge':assert kept==4096
            else:assert 2250<=kept<=2550 and start>0,(kept,start)
            assert panel.locator('.wire-metrics dd').all_inner_texts()[2:]==['0','0','0']
            assert p.evaluate('privatePort.cancels===1')
            mark('连续 35 秒，逐项核对 %d 条时间、通道、单位和原始值'%rows)
            hit('在日志中查看')
            expect(lab.locator('.log-domain')).to_contain_text('controller-port',timeout=28000)
            expect(lab.locator('.log-error')).to_have_count(0)
            assert lab.get_by_label('日志通道',exact=True).locator('option').count()==17
            elapsed=p.evaluate('privatePort.finished')
            assert not errors,errors
            mark('全部 17 列可在数据日志查看')
            result=dict(pageSha256=hashlib.sha256(source.read_bytes()).hexdigest(),engine=engine,mode='synthetic bytes, real browser timers',durationMs=elapsed,emitted=emitted,retained=kept,firstSequence=start,verifiedRows=rows,sha256=hashlib.sha256(output.read_bytes()).hexdigest(),messages=messages,errors=errors)
            (out/(engine+'-continuous.json')).write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
            print(result,flush=True)
        except:
            shot('failed')
            raise
        finally:b.close()
if __name__=='__main__':
    cmd=argparse.ArgumentParser(description=__doc__)
    cmd.add_argument('--page',type=Path,required=True)
    cmd.add_argument('--out',type=Path,required=True)
    cmd.add_argument('--engine',choices=['edge','webkit'],default='edge')
    args=cmd.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    run(args.engine,args.page.resolve(),args.out.resolve())
