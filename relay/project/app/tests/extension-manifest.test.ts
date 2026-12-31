import test from 'node:test'
import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {decodeExtension,encodeExtension,extensionError,extensionLimits,readExtension,
  type CardSpec,type ExtensionSpec} from '../src/extensions/manifest.ts'

const card:CardSpec={title:'当前温度 (°C)',quantity:'temperature',display:'summary',stat:'last',tint:'teal'}
const spec:ExtensionSpec={format:'relay-extension',schema:1,name:'温室 A',cards:[card]}
const canonical=[
  '{','  "format": "relay-extension",','  "schema": 1,','  "name": "温室 A",','  "cards": [',
  '    {','      "title": "当前温度 (°C)",','      "quantity": "temperature",',
  '      "display": "summary",','      "stat": "last",','      "tint": "teal"',
  '    }','  ]','}',''
].join('\n')
const encoded=new TextEncoder().encode(canonical)
const file=(read:()=>Promise<ArrayBuffer>,size=encoded.length,name='离线.relayext')=>({
  name,size,slice:(start:number,end:number)=>{
    assert.equal(start,0)
    assert.equal(end,size)
    return {arrayBuffer:read}
  }
}) as File
const signal=()=>new AbortController().signal
function rejectValue(value:unknown){
  assert.throws(()=>decodeExtension(JSON.stringify(value)))
  assert.throws(()=>encodeExtension(value as ExtensionSpec))
}

test('字段顺序和空格可调整，导出只有一种格式，保留卡片次序和末尾 LF',()=>{
  assert.deepEqual(extensionLimits,{bytes:16384,cards:6,name:32,title:24})
  assert.ok(Object.isFrozen(extensionLimits))
  const input={cards:[{tint:'teal',stat:'last',title:'　当前温度  (°C)　',display:'summary',quantity:'temperature'}],
    name:'  温室　 A ',schema:1,format:'relay-extension'}
  const text='\ufeff'+JSON.stringify(input,null,'\t').replaceAll('\n','\r\n').replace('温室','\\u6e29室')
  const clean=decodeExtension(text)
  assert.deepEqual(clean,spec)
  assert.equal(encodeExtension(clean),canonical)
  assert.equal(encodeExtension(input as ExtensionSpec),canonical)
  assert.equal(encodeExtension(decodeExtension(canonical)),canonical)
  for(const x of [clean,clean.cards,...clean.cards])assert.ok(Object.isFrozen(x))
  assert.notEqual(clean.cards,decodeExtension(text).cards)
  assert.notEqual(clean.cards[0],decodeExtension(text).cards[0])
  assert.throws(()=>Object.assign(clean.cards[0],{title:'改写'}),TypeError)
  assert.equal(input.name,'  温室　 A ')
})

test('物理量、视图、统计量和颜色的全部组合独立有效，最多六张',()=>{
  for(const quantity of ['temperature','humidity','illuminance'])
    for(const display of ['summary','line','range'])
      for(const stat of ['last','min','max','mean'])
        for(const tint of ['teal','blue','rose','amber','slate']){
          const item={...spec,cards:[{...card,quantity,display,stat,tint}]}
          assert.deepEqual(decodeExtension(JSON.stringify(item)),item)
        }
  const cards=Array.from({length:6},(_,i)=>({...card,title:'读数 '+(6-i)}))
  assert.deepEqual(decodeExtension(encodeExtension({...spec,cards})).cards,cards)
  for(const invalid of [[],[...cards,card],{},null,'',[[card]],['A']])rejectValue({...spec,cards:invalid})
})

test('NFC 后按码点计算 32 和 24 的边界，兼容常见中英标点与全角空格',()=>{
  const name='𠮷'.repeat(32),title='e\u0301'.repeat(24)
  const clean=decodeExtension(encodeExtension({...spec,name,cards:[{...card,title}]}))
  assert.equal(clean.name,name)
  assert.equal(clean.cards[0].title,'é'.repeat(24))
  rejectValue({...spec,name:name+'一'})
  rejectValue({...spec,cards:[{...card,title:title+'a'}]})
  for(const title of ['室内 · 温度（℃）','光照 — 范围 [lx]','湿度 0–100％','Room A: 23.5 °C','第１区，日间！',
    '读数「测试」#2','北侧：当前值','A、B 与 C','Min + Max','Café 1.0','温度…']){
    assert.equal(decodeExtension(encodeExtension({...spec,cards:[{...card,title}]})).cards[0].title,title)
  }
})

test('同扩展内按规范空格、宽度、大小写和 Unicode 兼容形式判重',()=>{
  for(const [a,b] of [['Ａ　B','a   b'],['测温 ℃','测温 °c'],['Cafe\u0301','CAFÉ'],['室内','　室内 ']]){
    const cards=[{...card,title:a},{...card,title:b,tint:'blue' as const}]
    assert.throws(()=>encodeExtension({...spec,cards}),/重复/)
    assert.throws(()=>decodeExtension(JSON.stringify({...spec,cards})),/重复/)
  }
})

test('拒绝所有多余字段、缺失字段、非精确枚举、错误版本和多文件描述',()=>{
  for(const key of ['url','script','permissions','files','data','__proto__','constructor','html','device']){
    rejectValue({...spec,[key]:'禁止'})
    rejectValue({...spec,cards:[{...card,[key]:'禁止'}]})
  }
  for(const row of [spec,card]){
    for(const key of Object.keys(row)){
      const rest={...row} as Record<string,unknown>
      delete rest[key]
      rejectValue(row===spec?rest:{...spec,cards:[rest]})
    }
  }
  for(const [key,value] of [['quantity','pressure'],['display','Line'],['stat','last '],['tint','__proto__'],
    ['title',null],['quantity',1],['stat',true],['tint',['teal']]]){
    rejectValue({...spec,cards:[{...card,[String(key)]:value}]})
  }
  rejectValue({...spec,format:'relay-extension '})
  for(const schema of ['1',2,null,true])rejectValue({...spec,schema})
  for(const spelling of ['1.0','01','1e0','1.0000000000000000001','1e400'])
    assert.throws(()=>decodeExtension(canonical.replace('"schema": 1','"schema": '+spelling)))
})

test('原始令牌检查拒绝重复键、键名转义、畸形结构和第四层容器',()=>{
  for(const text of [
    canonical.replace('"name":','"name": "旧值", "name" \r\n :'),
    canonical.replace('"cards":','"cards": [], "cards":'),
    canonical.replace('"title":','"title": "旧值", "title":'),
    canonical.replace('"tint":','"\\u0074int":'),
    canonical.replace('"name":','"na\\u006de" :'),
    canonical.replace('"name":','"name": "旧值", "na\\u006de":'),
    canonical.replace('"title":','"t\\u0069tle"\t: "旧值", "title":'),
    canonical.replace('"teal"','["teal"]'),canonical.replace('"teal"','{"tint":"teal"}'),
    '','{}','[]','null','\ufeff\ufeff'+canonical,'\n\ufeff'+canonical,'\u00a0'+canonical,
    canonical+'{}',canonical+'// comment',canonical.slice(0,-3),canonical.replace('°C','\\q'),
    '['.repeat(8100)+'1'+']'.repeat(8100),'"'+'\\'.repeat(15000)
  ])assert.throws(()=>decodeExtension(text))
  const escaped=canonical.replace('当前温度','\\u5f53前温度')
  assert.deepEqual(decodeExtension(escaped),spec)
})

test('名称和标题拒绝空白、不可见文字、方向控制、链接和可执行标记',()=>{
  const hidden=['\0','\n','\r','\t','\u007f','\u0085','\u00a0','\u00ad','\u034f','\u061c','\u115f','\u200b',
    '\u200c','\u200d','\u200f','\u2028','\u2029','\u202e','\u2060','\u2066','\u2069','\u2800','\u3164',
    '\ud800','\udfff','\ue000','\ufe0f','\ufeff','\u{16ff0}','\u{e007f}','\u{e0100}']
  for(const value of ['', ' 　', '---', '…', 'https://example.invalid','www.example','例子.中国','127.0.0.1',
    'mailto:private','file:local','user@example.com','javascript:alert(1)','ＪＡＶＡＳＣＲＩＰＴ：Ａ',
    '<script>', '＜img＞', 'onload=1','[链接](abc)','alert(1)','import(foo)','url(test)','{{title}}',
    'data:text/html','../local','C:\\private','<b>测试</b>','%3Cscript%3E',...hidden.map(c=>'前'+c+'后')]){
    rejectValue({...spec,name:value})
    rejectValue({...spec,cards:[{...card,title:value}]})
  }
})

test('导出不调用 getter、toJSON 或原型字段，不接受稀疏数组或隐含附加属性',()=>{
  let calls=0
  function run(){calls++;return '私人信息'}
  for(const invalid of [
    Object.defineProperty({...spec},'name',{get:run}),
    Object.defineProperty({...spec},'toJSON',{value:run}),
    {...spec,cards:[{...card,toJSON:run}]},
    {...spec,cards:Object.defineProperty([card],'0',{get:run})},
    {...spec,cards:new Array(1)}, {...spec,cards:Object.assign([card],{extra:true})},
    {...spec,[Symbol('extra')]:true},Object.create(spec)
  ])assert.throws(()=>encodeExtension(invalid))
  assert.equal(calls,0)
})

test('16 KiB 是 UTF-8 原始字节边界，包含 BOM，预检错误不发起读取',async()=>{
  const text='\ufeff'+canonical+' '.repeat(16384-encoded.length-3)
  assert.deepEqual(decodeExtension(text),spec)
  assert.deepEqual(await readExtension(new File([text],'本地.RELAYEXT'),signal()),spec)
  assert.throws(()=>decodeExtension(text+' '),/16 KiB/)
  assert.throws(()=>decodeExtension(canonical.replace('温室','温室'+'　'.repeat(5500))),/16 KiB/)
  let calls=0
  const read=async()=>{calls++;return encoded.buffer}
  for(const size of [-1,NaN,0,1.5,Infinity,16385])await assert.rejects(readExtension(file(read,size),signal()))
  for(const name of ['file.json','示例.relayext.html','A.relayext ','A.relayext\n','B'])
    await assert.rejects(readExtension(file(read,encoded.length,name),signal()))
  assert.equal(calls,0)
  assert.deepEqual(await readExtension(file(read),signal()),spec)
  assert.equal(calls,1)
})

test('异常读入、截断、无效 UTF-8 与外部错误都只提供固定提示',async()=>{
  const secret='私人名字和路径'
  const damaged=new Uint8Array(encoded)
  damaged[canonical.indexOf('温')]=0xff
  const failed=[
    file(async()=>encoded.buffer.slice(0,-1)),file(async()=>new ArrayBuffer(encoded.length+1)),
    file(async()=>damaged.buffer),file(async()=>{throw Error(secret)}),
    {name:'文件.relayext',size:20,slice(){throw Error(secret)}} as File,
    {get name(){throw Error(secret)}} as File,
    new File(['{"'+secret+'":'],'本机.relayext'),new File([secret],secret+'.txt')
  ]
  for(const item of failed){
    const cancel=signal()
    await assert.rejects(readExtension(item,cancel),error=>{
      assert.ok(error instanceof Error)
      assert.equal(extensionError(error),error.message)
      assert.ok(!error.message.includes(secret))
      return true
    })
    assert.equal(getEventListeners(cancel,'abort').length,0)
  }
  await assert.rejects(readExtension(file(async()=>damaged.buffer),signal()),/UTF-8/)
  for(const error of [null,undefined,secret,Error(secret),{get message(){throw Error(secret)}},
    new Proxy({},{get(){throw Error(secret)}})]){
    assert.match(extensionError(error),/读取扩展文件失败/)
  }
})

test('取消不转述原因，迟到的成功和失败都不能恢复导入，清理所有监听', {timeout:2000},async()=>{
  const canceled=(error:unknown)=>error instanceof Error&&error.name==='AbortError'&&
    error.message===extensionError(error)&&error.message==='已取消读取扩展文件。'
  let calls=0
  const pre=new AbortController()
  pre.abort(Error('私人原因'))
  await assert.rejects(readExtension(file(async()=>{calls++;return encoded.buffer}),pre.signal),canceled)
  assert.equal(calls,0)
  for(const success of [true,false]){
    const controller=new AbortController()
    let finish!:()=>void
    const pending=readExtension(file(()=>new Promise((resolve,reject)=>{
      finish=()=>success?resolve(encoded.buffer):reject(Error('迟到的文件错误'))
    })),controller.signal)
    controller.abort('私人原因')
    await assert.rejects(pending,canceled)
    assert.equal(getEventListeners(controller.signal,'abort').length,0)
    finish()
  }
  const late=new AbortController()
  const pending=readExtension(file(async()=>encoded.buffer),late.signal)
  queueMicrotask(()=>late.abort('私人原因'))
  await assert.rejects(pending,canceled)
})
