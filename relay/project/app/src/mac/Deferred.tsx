import {useEffect,useState,type ComponentType} from 'react'
import {Sheet} from './Sheet.tsx'

// 把按需模块的网络错误留在当前窗口。加载失败仍能关闭、重试及保存未导出的录制。
export function deferred<P extends {close:()=>void}>(title:string,load:()=>Promise<ComponentType<P>>){
  let current:ComponentType<P>|undefined
  let request:Promise<ComponentType<P>>|undefined
  function fetchPanel(){
    return request??=load().then(panel=>current=panel).catch(error=>{
      request=undefined
      throw error
    })
  }
  function Deferred(props:P){
    const [Panel,setPanel]=useState(()=>current)
    const [failed,fail]=useState(false)
    const [attempt,retry]=useState(0)
    useEffect(()=>{
      if(Panel)return
      let open=true
      fetchPanel().then(panel=>{if(open)setPanel(()=>panel)},()=>{if(open)fail(true)})
      return ()=>{open=false}
    },[Panel,attempt])
    if(Panel)return <Panel {...props}/>
    return <Sheet title={title} close={props.close} kind="panel-loading">
      <header className="sheet-head"><h2>{title}</h2></header>
      <div className="sheet-scroll"><p className="sheet-caption" role="status">
        {failed?'面板加载失败，请检查网络后重试。你可以关闭窗口，先保存当前工作。':'正在加载…'}
      </p></div>
      <div className="sheet-tools">
        <button className="mac-plain" onClick={props.close}>关闭</button>
        {failed&&<button className="mac-primary" onClick={()=>{fail(false);retry(n=>n+1)}}>重试</button>}
      </div>
    </Sheet>
  }
  return Deferred
}
