import {useCallback,useState} from 'react'
import {createPortal} from 'react-dom'
import {Video} from 'lucide-react'
import {deferred} from '../mac/Deferred.tsx'

export const VideoSheet=deferred<{close:()=>void}>('视频观察',
  ()=>import('./VideoPanel.tsx').then(m=>m.VideoPanel))

export function VideoLaunch({className=''}:{className?:string}){
  const [open,setOpen]=useState(false)
  const close=useCallback(()=>setOpen(false),[])
  return <>
    <button type="button" className={'video-launch '+className} aria-haspopup="dialog"
      data-cmd="video" onClick={e=>{e.currentTarget.focus({preventScroll:true});setOpen(true)}}>
      <Video size={15}/>视频观察
    </button>
    {open&&createPortal(<VideoSheet close={close}/>,document.querySelector('.application')??document.body)}
  </>
}
