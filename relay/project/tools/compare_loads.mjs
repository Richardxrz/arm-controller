// 在本地打包离线对照页，不需要服务器或远程脚本。
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {parseCSV} from '../app/src/signal.ts'
const require=createRequire(new URL('../app/package.json',import.meta.url))
const {buildSync}=require('esbuild')
if(!process.argv[2])throw Error('请指定已有示例的目录')
const root=resolve(process.argv[2]),input=readFileSync(join(root,'01-姿态与转速.csv'),'utf8')
const rows=parseCSV(input)
if(rows.length!==2351||rows[500].v[1]!==60||rows[1900].v[5]!==80)throw Error('需先生成配套的负载示例')
const bundle=buildSync({
  entryPoints:[fileURLToPath(new URL('compare/app.js',import.meta.url))],
  bundle:true,write:false,format:'iife',target:['es2022'],charset:'utf8',minify:true,legalComments:'none',
  define:{DEMO_CSV:JSON.stringify(input)}
}).outputFiles[0].text
const html=readFileSync(new URL('compare/index.html',import.meta.url),'utf8')
if(!html.includes('/*APP*/')||/<\/script/i.test(bundle))throw Error('脚本无法嵌入')
writeFileSync(join(root,'六轴负载对照.html'),html.replace('/*APP*/',()=>bundle))
console.log('已生成离线六轴负载对照页',rows.length,'帧')
