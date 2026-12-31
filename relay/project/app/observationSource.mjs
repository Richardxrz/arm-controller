import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

const root=fileURLToPath(new URL('.',import.meta.url))
const worker='src/io/observation.worker.ts'
const moduleId='virtual:relay-observation-source'

// 将产品内的固定快照解析器与其静态依赖编入字符串。桌面、离线、在线使用同一份代码。
// 创建与释放临时脚本地址由调用页面负责。启动前取消时，Worker 可能连第一行都不会执行。
export function observationSource(){
  return {
    name:'relay-observation-source',
    resolveId(id){if(id===moduleId)return '\0'+moduleId},
    async load(id){
      if(id!=='\0'+moduleId)return
      const output=await build({
        absWorkingDir:root,entryPoints:[worker],bundle:true,write:false,metafile:true,
        platform:'browser',format:'iife',target:'es2022',minify:true,charset:'utf8',legalComments:'none'
      })
      if(output.outputFiles.length!==1)throw Error('快照解析器需生成一个独立脚本')
      for(const input of Object.keys(output.metafile.inputs))this.addWatchFile(resolve(root,input))
      return 'export default '+JSON.stringify(output.outputFiles[0].text)
    }
  }
}
