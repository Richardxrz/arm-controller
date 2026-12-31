import {useLayoutEffect,useRef,type ReactNode} from 'react'
import {bus} from '../engine.ts'

// Native dialog provides focus containment, keyboard navigation and dismissal.
export function Sheet({title,close,children,kind='',panel}:{title:string;close:()=>void;children:ReactNode;kind?:string;panel?:string}){
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{
    const before=document.activeElement
    const el=ref.current!
    bus.clearInput()
    el.showModal()
    el.querySelector<HTMLElement>('[data-first]')?.focus({preventScroll:true})
    return ()=>{
      el.close()
      if(before instanceof HTMLElement&&before.isConnected)before.focus({preventScroll:true})
    }
  },[])
  return <dialog ref={ref} className={'mac-sheet '+kind} aria-label={title} data-panel={panel} data-capture-keys=""
    onCancel={e=>{e.preventDefault();close()}}
    onClick={e=>{if(e.target===ref.current)close()}}>
    <section>{children}</section>
  </dialog>
}
