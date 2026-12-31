// 仅使用内置模板和合成字段。单独存放时传 --app，放入 relay/lab 可使用默认位置。
import {spawnSync} from 'node:child_process'
import {existsSync,lstatSync,mkdirSync,writeFileSync} from 'node:fs'
import {basename,isAbsolute,join,relative,resolve,sep} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {isDeepStrictEqual,parseArgs} from 'node:util'

const usage='node --experimental-strip-types crosscheck27.mjs 新输出目录 [--app 应用目录] [--native extension_manifest_test.exe]'
class Issue extends Error{}
function check(ok,message){if(!ok)throw new Issue(message)}
function local(name){
  check(name&&!/^(?:[\\/]{2}|[a-z]+:\/\/)/iu.test(name),'只允许本地路径。')
  return resolve(name)
}
function inside(parent,path){
  const name=relative(parent,path)
  return name!=='..'&&!name.startsWith('..'+sep)&&!isAbsolute(name)
}
function options(){
  const {values,positionals}=parseArgs({
    options:{app:{type:'string'},native:{type:'string'},help:{type:'boolean'}},allowPositionals:true
  })
  if(values.help){console.log(usage);return}
  check(positionals.length===1,usage)
  const out=local(positionals[0])
  const app=local(values.app??fileURLToPath(new URL('../project/app/',import.meta.url)))
  const native=values.native===undefined?null:local(values.native)
  check(!inside(app,out),'请使用应用目录外的新结果目录。')
  check(!existsSync(out),'结果路径已存在，拒绝覆盖。')
  check(['manifest.ts','templates.ts'].every(n=>existsSync(join(app,'src/extensions',n))),'未找到清单与模板模块，请检查 --app。')
  if(native){
    check(/^extension_manifest_test(?:\.exe)?$/iu.test(basename(native))&&existsSync(native)&&lstatSync(native).isFile(),
          '请通过 --native 指定已编译的 extension_manifest_test。')
  }
  return {out,app,native}
}

const pretty=doc=>JSON.stringify(doc,null,2)+'\n'
const binary=value=>Buffer.isBuffer(value)?value:Buffer.from(value,'utf8')
function edit(text,from,to){
  check(text.includes(from),'生成的示例中找不到预定字段。')
  return text.replace(from,()=>to)
}
function damage(bytes,token,octets){
  const index=bytes.indexOf(token)
  check(index>=0,'生成的示例中找不到待替换字符。')
  return Buffer.concat([bytes.subarray(0,index),Buffer.from(octets),bytes.subarray(index+Buffer.byteLength(token))])
}

function examples(manifest,templates){
  const {encodeExtension,extensionLimits}=manifest
  const {presets,newTemplate,nextCard}=templates
  check(extensionLimits.cards===6&&extensionLimits.name===32&&extensionLimits.title===24&&
        extensionLimits.bytes===16384,'清单规则已变化，请先复核第 1 版测试边界。')
  const cases=[]
  function add(category,label,raw,ts,qt,canonical){
    const file=String(cases.length+1).padStart(4,'0')+'.relayext'
    const data=binary(raw)
    if(canonical)check(!data.equals(canonical.data),'未产生预期的非规范文本，样例 '+label)
    const row={file,category,label,data,ts,qt,normalizedTo:canonical?.file}
    cases.push(row)
    return row
  }
  function valid(label,spec){
    const count=spec.cards.length
    const text=encodeExtension(spec)
    const parsed=JSON.parse(text)
    check(count>=1&&count<=6&&text===pretty(parsed)&&isDeepStrictEqual(parsed,spec),
          'TS 导出内容或格式偏离预期，样例 '+label)
    return add('canonical',label,text,count,count)
  }
  function normalize(label,raw,target){
    add('normalize',label,raw,target.ts,0,target)
  }
  const reject=(label,raw)=>add('invalid',label,raw,0,0)
  const changed=(label,modify)=>{
    const value=structuredClone(base)
    modify(value,value.cards[0])
    reject(label,pretty(value))
  }

  const seed=newTemplate([])
  const card={...seed.cards[0],title:'温度 A'}
  const base={...seed,name:'温室 A',cards:[card]}
  const single=valid('single',base)
  const canonical=single.data.toString('utf8')
  check(pretty(base)===canonical,'基础样例不符合导出字节顺序。')
  presets.forEach((preset,i)=>valid('preset-'+(i+1),preset))
  const generated=newTemplate([seed.name])
  let cards=generated.cards
  for(let n=1;n<=6;n++){
    if(n>1)cards=[...cards,nextCard(cards)]
    valid('generated-'+n,{...generated,cards})
  }

  // 180 种合法选项组合，每 6 张卡构成一份手工生成的满容量清单。
  let group=[]
  for(const quantity of ['temperature','humidity','illuminance'])
    for(const display of ['summary','line','range'])
      for(const stat of ['last','min','max','mean']){
        for(const tint of ['teal','blue','rose','amber','slate']){
          group.push({title:'读数 '+(group.length+1),quantity,display,stat,tint})
          if(group.length===6){
            valid('options-'+quantity+'-'+display+'-'+stat+'-'+tint,{...base,cards:group})
            group=[]
          }
        }
      }
  check(!group.length,'选项组合覆盖不完整。')

  const unicode=valid('nfc',{...base,name:'Café A',cards:[{...card,title:'Ångström ℃'}]})
  valid('latin',{...base,name:'Météo München Łódź',cards:[{...card,title:"L'été (°C)"}]})
  valid('fullwidth',{...base,name:'ＡＢＣ １２３ 温度',cards:[{...card,title:'湿度（％）'}]})
  valid('max-codepoints',{...base,name:'𠮷'.repeat(32),cards:Array.from({length:6},(_,i)=>({
    ...card,title:'𠮷'.repeat(23)+i
  }))})
  valid('max-bmp',{...base,name:'温'.repeat(32),cards:[{...card,title:'度'.repeat(24)}]})
  valid('han-latin-mixed',{...base,name:'室内 CO2 与温湿度',cards:[
    {...card,title:'A 组（±0.2 ℃）'},{...card,title:'日照 10×20 lx'},{...card,title:'[B] Humidity 55%'}
  ]})
  const marks=" .,:;!?-_()[]'，。、：；！？（）【】《》「」“”‘’·…—–～％%°℃℉±＋+×＃#"
  for(const mark of marks){
    valid('mark-u'+mark.codePointAt(0).toString(16),{...base,name:'温室'+mark+'5',cards:[{...card,title:'读数'+mark+'7'}]})
  }

  // TS 可以导入以下文件，但只有重新导出的规范副本可直接提交给 Qt。
  normalize('compact',JSON.stringify(base),single)
  normalize('other-indent',JSON.stringify(base,null,4)+'\n',single)
  normalize('crlf',canonical.replaceAll('\n','\r\n'),single)
  normalize('missing-final-lf',canonical.slice(0,-1),single)
  normalize('extra-final-lf',canonical+'\n',single)
  normalize('leading-bom','\ufeff'+canonical,single)
  normalize('root-order',pretty({name:base.name,cards:base.cards,format:base.format,schema:1}),single)
  normalize('card-order',pretty({...base,cards:[Object.fromEntries(Object.entries(card).reverse())]}),single)
  normalize('fullwidth-space',pretty({...base,name:'　温室　　A　',cards:[{...card,title:'温度　A'}]}),single)
  normalize('ascii-spaces',pretty({...base,name:'  温室    A '}),single)
  normalize('escaped-value',edit(canonical,'温室','\\u6e29\\u5ba4'),single)
  normalize('escaped-choice',edit(canonical,card.quantity,'\\u0074emperature'),single)
  normalize('decomposed',unicode.data.toString().normalize('NFD'),unicode)
  const limit=Buffer.concat([single.data,Buffer.alloc(extensionLimits.bytes-single.data.length,32)])
  normalize('exact-byte-limit',limit,single)
  reject('byte-limit-plus-one',Buffer.concat([limit,Buffer.from(' ')]))
  reject('double-bom','\ufeff\ufeff'+canonical)
  reject('empty-file','')
  reject('truncated',canonical.slice(0,-2))
  reject('suffix',canonical+'{}')
  reject('unescaped-null',edit(canonical,'温室','温\0室'))

  for(const [role,value] of [['root',base],['card',card]]){
    for(const key of Object.keys(value)){
      const field=(doc,row)=>role==='root'?doc:row
      const label=role+'-'+key
      changed('missing-'+label,(doc,row)=>{delete field(doc,row)[key]})
      changed('case-'+label,(doc,row)=>{
        const target=field(doc,row)
        target[key.toUpperCase()]=target[key]
        delete target[key]
      })
      changed('wrong-type-'+label,(doc,row)=>{field(doc,row)[key]=key==='schema'?'1':1})
      const pair='"'+key+'": '
      const escaped='"\\u'+key.charCodeAt(0).toString(16).padStart(4,'0')+key.slice(1)+'": '
      const copy=key==='cards'?'[]':JSON.stringify(value[key])
      reject('duplicate-'+label,edit(canonical,pair,pair+copy+', '+pair))
      reject('escaped-key-'+label,edit(canonical,pair,escaped))
      reject('alias-duplicate-'+label,edit(canonical,pair,escaped+copy+', '+pair))
    }
    for(const key of ['extra','url','script','source','snapshot','onLoad','__proto__','constructor']){
      changed('extra-'+role+'-'+key,(doc,row)=>{
        Object.defineProperty(role==='root'?doc:row,key,{value:'sample',enumerable:true})
      })
    }
  }
  changed('wrong-format',doc=>{doc.format='RELAY-EXTENSION'})
  for(const key of ['quantity','display','stat','tint']){
    changed('upper-'+key,(_,row)=>{row[key]=row[key].toUpperCase()})
    changed('space-'+key,(_,row)=>{row[key]+=' '})
    changed('unknown-'+key,(_,row)=>{row[key]='unknown'})
  }
  for(const [i,value] of ['2','1e0','1.0','1.00000000000000001','0','-1','true','null','[]','{}','+1'].entries())
    reject('schema-literal-'+i,edit(canonical,'"schema": 1','"schema": '+value))
  changed('empty-cards',doc=>{doc.cards=[]})
  changed('seven-cards',doc=>{doc.cards=[...cards,{...card,title:'额外第七张'}]})
  changed('null-card',doc=>{doc.cards=[null]})
  changed('name-33',doc=>{doc.name='𠮷'.repeat(33)})
  changed('title-25',(_,row)=>{row.title='𠮷'.repeat(25)})
  for(const [i,title] of ['温度 A','温度 a','温度 Ａ',' 温度　 a '].entries())
    changed('duplicate-title-'+i,doc=>{doc.cards.push({...card,title})})
  changed('duplicate-title-nfc',doc=>{
    doc.cards=[{...card,title:'Météo'},{...card,title:'Me\u0301te\u0301o'}]
  })
  const illegal=[
    '', '　 ', '··', '示例\n标题', '示例\t标题', '示例\u0000', '示例\u200b', '示例\u200d',
    '示例\u202e', '示例\u2066', '示例\ufeff', '示例\ud800', '示例\udfff', '示例\u0301',
    '温度🌡', '温度α', '温度"值"', 'A/B', 'A\\B', 'A=B', '<script>', '%3Cscript%3E',
    'alert(1)', 'eval (1)', 'function(1)', 'URL(1)', 'import(1)', 'require(1)', 'SetTimeout (1)',
    'setInterval(1)', '［标题］（示例）', '[A](B)', 'data:text', 'File: sample', 'ＨＴＴＰＳ：示例',
    'javascript:示例', 'qrc:sample', 'a.invalid', '192.0.2.1'
  ]
  for(const [i,text] of illegal.entries()){
    changed('name-invalid-'+i,doc=>{doc.name=text})
    changed('title-invalid-'+i,(_,row)=>{row.title=text})
  }
  for(const [label,raw] of Object.entries({
    continuation:[0x80],overlong:[0xc0,0xaf],surrogate:[0xed,0xa0,0x80],
    incomplete:[0xf0,0x9f],outside:[0xf4,0x90,0x80,0x80],invalid:[0xff]
  }))reject('utf8-'+label,damage(single.data,'温室',raw))
  return cases
}

async function runTS(cases,manifest,folder){
  const {readExtension,decodeExtension,encodeExtension,extensionError}=manifest
  const normalized=new Map(cases.filter(c=>c.category==='canonical').map(c=>[c.file,c.data]))
  for(const row of cases){
    const file=new File([row.data],row.file,{type:'application/json'})
    row.tsActual=0
    let spec
    try{spec=await readExtension(file,new AbortController().signal)}
    catch(error){
      check(error instanceof Error&&error.message===extensionError(error),'非清单校验异常，样例 '+row.label)
      row.tsError=extensionError(error)
    }
    if(spec){
      row.tsActual=spec.cards.length
      const encoded=encodeExtension(spec)
      const expected=normalized.get(row.normalizedTo??row.file)
      row.stable=!!expected&&expected.equals(binary(encoded))&&encodeExtension(decodeExtension(encoded))===encoded
    }
    row.tsPass=row.tsActual===row.ts&&(row.ts===0?spec===undefined:row.stable===true)
    row.qtActual=null
    writeFileSync(join(folder,row.file),row.data,{flag:'wx'})
  }
}

// 只向明确指定的本地测试程序传递新生成的相对短文件名，不经过 shell。
function runQt(cases,program,folder){
  const batch=48
  for(let i=0;i<cases.length;i+=batch){
    const group=cases.slice(i,i+batch)
    const child=spawnSync(program,group.map(row=>row.file),{
      cwd:folder,shell:false,windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:65536
    })
    check(!child.error&&child.status===0,'Qt 测试程序未正常完成，请检查程序及 Qt 运行库。')
    const lines=child.stdout.trim().split(/\r?\n/)
    check(lines.length===group.length&&lines.every(line=>/^[0-6]$/.test(line)),
          'Qt 输出须按文件顺序每行返回一个 0 到 6 的数字。')
    group.forEach((row,k)=>{row.qtActual=Number(lines[k])})
  }
}

async function main(){
  const args=options()
  if(!args)return
  const {app,out,native}=args
  const load=name=>import(pathToFileURL(join(app,'src/extensions',name+'.ts')).href)
  const manifest=await load('manifest')
  const cases=examples(manifest,await load('templates'))
  const folder=join(out,'cases')
  mkdirSync(out,{recursive:false})
  mkdirSync(folder)
  await runTS(cases,manifest,folder)
  let issue=''
  if(native){
    try{runQt(cases,native,folder)}
    catch(error){issue=error instanceof Issue?error.message:'Qt 测试程序执行失败。'}
  }
  const rows=cases.map(({data,...rest})=>({
    ...rest,bytes:data.length,qtPass:native?rest.qtActual===rest.qt:null
  }))
  const failed=rows.filter(row=>!row.tsPass||row.qtPass===false)
  const total=category=>rows.filter(row=>row.category===category).length
  const report={
    mode:native?'ts-and-qt':'ts-only',passed:!issue&&!failed.length,
    tsPassed:rows.every(row=>row.tsPass),qtPassed:native?!issue&&rows.every(row=>row.qtPass):null,
    total:rows.length,canonical:total('canonical'),normalize:total('normalize'),invalid:total('invalid'),
    failed:failed.map(row=>row.file),issue,rows
  }
  writeFileSync(join(out,'results.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log('规范导出',report.canonical,'导入后规范化',report.normalize,'拒绝',report.invalid)
  console.log('TypeScript',report.tsPassed?'通过':'失败','Qt',native?(report.qtPassed?'通过':'失败'):'未运行')
  if(issue)console.error(issue)
  if(failed.length&&!issue){
    for(const row of failed.slice(0,12))console.error(row.file,row.label,'TS',row.tsActual,'Qt',row.qtActual??'未运行')
    console.error('不一致样例共',failed.length,'份，请核对 results.json。')
  }
  if(!report.passed)process.exitCode=1
}

main().catch(error=>{
  console.error(error instanceof Issue?error.message:'无法生成或校验样例，请检查 Node 版本、模块位置和新目录权限。')
  process.exitCode=1
})
