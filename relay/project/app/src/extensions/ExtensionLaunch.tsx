import {useCallback,useState} from 'react'
import {createPortal} from 'react-dom'
import {Blocks} from 'lucide-react'
import {deferred} from '../mac/Deferred.tsx'

export const ExtensionSheet=deferred<{close:()=>void}>('扩展中心',
  ()=>import('./ExtensionCenter.tsx').then(m=>m.ExtensionCenter))

export function ExtensionLaunch({className=''}:{className?:string}){
  const [open,show]=useState(false)
  const close=useCallback(()=>show(false),[])
  return <>
    <button type="button" className={'extension-launch '+className} aria-haspopup="dialog"
      data-cmd="extensions" onClick={event=>{event.currentTarget.focus({preventScroll:true});show(true)}}>
      <Blocks size={15}/>扩展中心
    </button>
    {open&&createPortal(<ExtensionSheet close={close}/>,document.querySelector('.application')??document.body)}
  </>
}
