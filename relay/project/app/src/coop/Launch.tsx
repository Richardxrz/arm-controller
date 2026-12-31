import {useCallback,useState} from 'react'
import {createPortal} from 'react-dom'
import {ChartNoAxesCombined} from 'lucide-react'
import {deferred} from '../mac/Deferred.tsx'

export const CooperationSheet=deferred<{close:()=>void}>('联合回放',
  ()=>import('./Cooperation.tsx').then(m=>m.Cooperation))

export function CooperationLaunch({pause}:{pause?:()=>void}){
  const [open,show]=useState(false)
  const close=useCallback(()=>show(false),[])
  return <>
    <button type="button" className="coop-launch" aria-label="联合回放" data-cmd="sync" aria-haspopup="dialog"
      onClick={e=>{pause?.();e.currentTarget.focus({preventScroll:true});show(true)}}>
      <ChartNoAxesCombined size={15}/>联合回放
    </button>
    {open&&createPortal(<CooperationSheet close={close}/>,document.querySelector('.application')??document.body)}
  </>
}
