import {useCallback,useState} from 'react'
import {createPortal} from 'react-dom'
import {ScanLine} from 'lucide-react'
import {deferred} from '../mac/Deferred.tsx'

export const DiagnosticSheet=deferred<{initial?:string;close:()=>void}>('采集诊断',
  ()=>import('./Diagnostics.tsx').then(m=>m.Diagnostics))

export function DiagnosticLaunch({initial,className=''}:{initial?:string;className?:string}){
  const [open,show]=useState(false)
  const close=useCallback(()=>show(false),[])
  return <>
    <button type="button" aria-label="采集诊断" aria-haspopup="dialog" className={'diagnose-launch '+className}
      onClick={e=>{e.currentTarget.focus({preventScroll:true});show(true)}}>
      <ScanLine size={15}/>采集诊断
    </button>
    {open&&createPortal(<DiagnosticSheet initial={initial} close={close}/>,document.querySelector('.application')??document.body)}
  </>
}
