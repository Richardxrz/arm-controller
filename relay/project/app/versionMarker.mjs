import {readFileSync} from 'node:fs'
const read = name => readFileSync(new URL(name,import.meta.url),'utf8')

// Both desktop and Pages carry a small explicit version. Do not guess from bundled dependencies.
export function checkedVersion(manifest,lock,client){
  const value=manifest.version
  if(typeof value!=='string'||!/^(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}$/.test(value)
    ||value.split('.').some(x=>Number(x)>65535))throw Error('不支持这个应用版本号')
  if(lock.version!==value||lock.packages?.['']?.version!==value)throw Error('请同步 package-lock.json 中的版本号')
  if(client.trim()!=="export const version='"+value+"'")throw Error('请同步 src/version.ts 中的版本号')
  return value
}

export function versionMarker(){
  const version=checkedVersion(JSON.parse(read('package.json')),JSON.parse(read('package-lock.json')),read('src/version.ts'))
  const manifest=JSON.parse(read('relay-versions.json'))
  if(manifest.web!==version)throw Error('网页版本与版本清单不一致')
  return {
    name:'relay-version',
    transformIndexHtml:{
      order:'pre',
      handler(html){
        const charset='<meta charset="utf-8" />'
        if(html.split(charset).length!==2||html.includes('name="relay-version"'))throw Error('入口中的版本标记重复或位置异常')
        return html.replace(charset,charset+'\n  <meta name="relay-version" content="'+version+'"/>')
      }
    }
  }
}
