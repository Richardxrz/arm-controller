import {useLayoutEffect,useRef,useState,type PointerEvent as PadPointer} from 'react'
import {ArrowLeft,Gamepad2,RotateCcw} from 'lucide-react'
import {axisView} from './pad.ts'
import {centered,nudge,stickAt} from './example.ts'
import './example.css'

const valueText=(n:number)=>Math.abs(n)<.005?'0.00':n.toFixed(2)

// 独立的本地交互。外部只提供已暂停的帧数和退出回调。
export function ExamplePad({cached,leave}:{cached:number;leave:()=>void}){
  const [stick,move]=useState(centered)
  const [keys,toggle]=useState(0)
  const [level,setLevel]=useState(0)
  const [zone,setZone]=useState(8)
  const control=useRef<HTMLButtonElement>(null)
  const pointer=useRef<number|null>(null)
  function release(){
    pointer.current=null
    move(centered)
  }
  function reset(){
    release()
    toggle(0)
    setLevel(0)
    setZone(8)
  }
  useLayoutEffect(()=>{
    control.current?.focus({preventScroll:true})
    function hide(){if(document.hidden)reset()}
    window.addEventListener('blur',reset)
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      window.removeEventListener('blur',reset)
      document.removeEventListener('visibilitychange',hide)
    }
  },[])
  function drag(e:PadPointer<HTMLButtonElement>){
    if(pointer.current!==e.pointerId)return
    const {left,top,width,height}=e.currentTarget.getBoundingClientRect()
    move(stickAt((e.clientX-left-width/2)/(width*.29),(e.clientY-top-height/2)/(height*.29)))
  }
  function end(e:PadPointer<HTMLButtonElement>){
    if(pointer.current===e.pointerId)release()
  }
  return <section className="pad-demo" aria-label="手柄交互示例">
    <div className="demo-head">
      <div><h3><Gamepad2 size={19}/>模拟手柄</h3>
        <p className="sheet-caption">仅供体验。示例不读取设备，也不会缓存或导出。</p>
      </div>
      <button className="mac-plain" onClick={leave}><ArrowLeft size={15}/>退出示例</button>
    </div>
    <div className="demo-content">
      <div className="demo-stage">
        <div className="demo-pad">
          <svg aria-hidden="true" viewBox="0 0 360 194">
            <defs>
              <linearGradient id="pad-tint" x1="0" y1="0" x2=".1" y2="1">
                <stop offset="0" stopColor="var(--panel)"/>
                <stop offset=".61" stopColor="var(--panel)"/>
                <stop offset="1" stopColor="var(--demo-fill)"/>
              </linearGradient>
            </defs>
            <path d="M77 9C43 9 27 29 21 58L7 144C1 182 34 197 61 171L90 154C103 147 112 146 129 146H231C248 146 257 147 270 154L299 171C326 197 359 182 353 144L339 58C333 29 317 9 283 9Z"
              fill="url(#pad-tint)" stroke="var(--line)" strokeWidth="1.5"/>
          </svg>
          <span className="demo-lamp" aria-hidden="true" style={{opacity:.24+.76*level/100}}/>
          <b aria-hidden="true">示例</b>
          <button className="demo-stick" ref={control} aria-label="示例摇杆" aria-describedby="demo-operation"
            aria-keyshortcuts="ArrowUp ArrowRight ArrowDown ArrowLeft Home"
            onPointerDown={e=>{
              if(pointer.current!==null||e.button!==0)return
              e.currentTarget.setPointerCapture(e.pointerId)
              pointer.current=e.pointerId
              drag(e)
            }}
            onPointerMove={drag} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
            onKeyDown={e=>{
              if(e.altKey||e.metaKey||e.ctrlKey||pointer.current!==null)return
              const next=nudge(stick,e.key)
              if(next){e.preventDefault();move(next)}
            }}
            onClick={e=>{if(e.detail===0)release()}}>
            <i style={{width:(zone*.58)+'%'}}/>
            <span style={{left:(50+stick.x*29)+'%',top:(50+stick.y*29)+'%'}}/>
          </button>
          <div className="demo-buttons" role="group" aria-label="模拟按键">
            {[0,1,2,3].map(i=><button key={i} aria-label={'示例按键 B'+i}
              aria-pressed={!!(keys&(1<<i))} onClick={()=>toggle(prev=>prev^(1<<i))}>B{i}</button>)}
          </div>
        </div>
        <p className="sheet-caption" id="demo-operation">拖动后松手回中。方向键微调，Home 复位。<br/>点按 B0 至 B3 切换按下和松开。</p>
      </div>
      <div className="demo-values">
        <div className="demo-readings" aria-live="off">
          <div><strong>模拟轴</strong><span>原值</span><span>预览</span></div>
          {[stick.x,stick.y].map((v,i)=>{
            const filtered=axisView(v,zone/100)
            return <div key={i}>
              <strong>A{i}</strong>
              <output>{valueText(v)}</output><output>{valueText(filtered)}</output>
              <i aria-hidden="true"><b style={{left:(50+Math.min(0,filtered)*50)+'%',width:Math.abs(filtered)*50+'%'}}/></i>
            </div>
          })}
        </div>
        <label>预览死区<input type="range" aria-label="示例死区" min={0} max={40} value={zone}
          onChange={e=>setZone(e.target.valueAsNumber)}/><output>{zone}%</output></label>
        <div className="demo-bits" aria-label="模拟按键值">
          {[0,1,2,3].map(i=><div key={i} data-down={!!(keys&(1<<i))}>B{i}<output>{(keys>>i)&1}</output></div>)}
        </div>
        <label>压力 B4<input type="range" aria-label="示例按键 B4" min={0} max={100} value={level}
          onChange={e=>setLevel(e.target.valueAsNumber)}/><output>{valueText(level/100)}</output></label>
      </div>
    </div>
    <div className="demo-foot">
      <span className="sheet-caption">{cached?'原观察缓存保留 '+cached+' 帧，退出示例后可查看。':'切换页面或退出示例时重置。'}</span>
      <button className="link-action" onClick={reset}><RotateCcw size={13}/>重置示例</button>
    </div>
  </section>
}
