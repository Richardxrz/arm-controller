import {useLayoutEffect,useRef} from 'react'
import {Check, X} from 'lucide-react'
import {bus,useStateBus} from './engine.ts'
import {finishes,type Finish} from './finish.ts'
import {IconBtn} from './ui.tsx'

const captions:Record<Finish,string>={
  粉晶:'透粉与珍珠白',烟晶:'烟灰透光',冰晶:'浅蓝透光',钛银:'暖银金属',岩黑:'深色哑光',琥珀:'暖橙阳极色',
  原色:'银蓝配色',樱铠:'机甲外观'
}
const color=(n:number)=>'#'+n.toString(16).padStart(6,'0')
export function SkinLibrary({close}:{close:()=>void}){
  const {finish}=useStateBus()
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{const d=ref.current!;d.showModal();return()=>d.close()},[])
  return <dialog className="skins" aria-label="皮肤库" ref={ref} onCancel={e=>{e.preventDefault();close()}}
    onClick={e=>{if(e.target===ref.current)close()}}>
    <section><header><h2>皮肤库</h2><IconBtn label="关闭皮肤库" icon={X} onClick={close}/></header>
      <div className="finish-grid">
        {(Object.keys(finishes) as Finish[]).map(name=>{
          const colors=finishes[name].color
          return <button key={name} aria-pressed={name===finish} aria-label={'应用'+name}
            onClick={()=>{bus.setFinish(name);close()}}>
            <span className="sample" style={{background:'linear-gradient(145deg,#fff8,transparent 55%,#0002),'+color(colors[0])}}>
              {[1,2,0].map((k,i)=><i key={k} style={{backgroundColor:color(colors[k]),left:(i*19+13)+'%'}}/>)}
              {name===finish&&<Check size={16}/>}
            </span>
            <strong>{name}</strong><small>{captions[name]}</small>
          </button>
        })}
      </div>
      <p>七款材质保留原装配。「樱铠」是独立外观，沿用六个关节。查看电机时会自动切回原装配。</p>
    </section></dialog>
}
