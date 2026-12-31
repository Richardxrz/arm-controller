// Offline checks for the already built Pages tree: node --test web/check.mjs
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {unzlibSync} from 'fflate'
import {packRobot, restoreRobot} from './robotCodec.mjs'
import {runInNewContext} from 'node:vm'

const output = new URL('../dist-web/', import.meta.url)
const read = name => readFileSync(new URL(name,output))
const html = read('index.html').toString('utf8')
const assets = readdirSync(new URL('assets/',output))
const file = re => {
  const names = assets.filter(n=>re.test(n))
  assert.equal(names.length,1,String(re))
  return 'assets/'+names[0]
}

test('新旧安装包不会混用前端版本，版本面板按需加载',()=>{
  const {version}=JSON.parse(read('../package.json'))
  assert.ok(html.includes('<meta name="relay-version" content="'+version+'"'))
  assert.equal(html.split('name="relay-version"').length,2)
  assert.doesNotMatch(html,/assets\/Versions-/)
  file(/^Versions-.*\.js$/)
  file(/^Versions-.*\.css$/)
})

test('发布目录只含相对路径、哈希资源和按需读取的 CAD 组件',()=>{
  assert.deepEqual(readdirSync(output).sort(),['Relay-CAD.js','assets','index.html'])
  assert.ok(Buffer.byteLength(html) < 16*1024)
  assert.doesNotMatch(html,/Relay-CAD|(?:href|src)="(?:\/|https?:)/)
  for (const name of assets)
    assert.match(name,/^[\w.-]+-[a-f0-9]{12}\.(?:js|css|bin|webp|woff2)$/)
  for (const [,url] of html.matchAll(/(?:href|src)="(\.\/assets\/[^"]+)"/g))
    assert.ok(assets.includes(url.slice('./assets/'.length)),url)
  assert.ok(read('Relay-CAD.js').toString('utf8',0,160).includes('window.RelayCAD='))
  const js = assets.filter(n=>n.endsWith('.js')).map(n=>read('assets/'+n).toString('utf8')).join('\n')
  assert.match(js,/\.\/Relay-CAD\.js/)
  assert.doesNotMatch(js,/data:(?:application\/(?:octet-stream|zlib)|image\/webp|font\/woff2);base64,/)
  assert.deepEqual(read(file(/^han-.*\.css$/)),read('../src/han.css'))
  assert.deepEqual(read(file(/^plates-.*\.webp$/)),read('../src/plates.webp'))
  assert.deepEqual(read(file(/^sky-.*\.webp$/)),read('../src/sky.webp'))
})

test('启动入口预载主模块、样式和两个二进制文件，跳过后续面板',()=>{
  for (const re of [/^main-.*\.js$/, /^main-.*\.css$/, /^three-.*\.js$/, /^interface-.*\.js$/,
                    /^scene-.*\.bin$/, /^meshes-.*\.bin$/]) {
    const name = file(re)
    assert.equal(html.split('href="./'+name+'"').length,2,name)
  }
  assert.equal((html.match(/as="fetch"/g)||[]).length,2)
  for (const name of ['Cooperation','Diagnostics','Versions','VideoPanel','ExtensionCenter'])
    for (const ext of ['css','js']) file(new RegExp(`^${name}-.*\\.${ext}$`))
  assert.doesNotMatch(html, /assets\/(?:Library|Themes|InputLab|Projects|Spotlight|Cooperation|Diagnostics|Versions|VideoPanel|ExtensionCenter)-/i)
})

test('浏览器模块从本地替身还原四个字节流，拒绝缺失或截断文件',async()=>{
  const original = globalThis.fetch
  const requested = []
  const url = new URL(file(/^geometry-.*\.js$/), output)
  const local = name => fileURLToPath(new URL(name,output))
  const bins = [file(/^scene-.*\.bin$/),file(/^meshes-.*\.bin$/)]
  try {
    globalThis.fetch = async source => {
      assert.ok(bins.some(name=>local(name)===fileURLToPath(source)))
      requested.push(source)
      return new Response(readFileSync(fileURLToPath(source)))
    }
    const streams = Object.values(await import(url.href)).map(b=>Buffer.from(b))
    assert.equal(requested.length,2)
    assert.equal(streams.length,4)
    for (const name of ['studio','tool-view','tool-lite']) {
      const source = read('../src/'+name+'.bin')
      const i = streams.findIndex(b=>b.equals(source))
      assert.notEqual(i,-1,name)
      streams.splice(i,1)
    }
    assert.deepEqual(Buffer.from(restoreRobot(unzlibSync(streams[0]))),read('../src/robot.bin'))
    globalThis.fetch = async()=> new Response(null,{status:404})
    await assert.rejects(import(url.href+'?missing'),/读取失败/)
    globalThis.fetch = async()=> new Response(new Uint8Array(7))
    await assert.rejects(import(url.href+'?short'),/不完整/)
  } finally {
    globalThis.fetch = original
  }
})

test('加载失败和等待超时均能手动重试，工作台启动后移除监听',()=>{
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1])
  assert.equal(scripts.length,2)
  const listeners = new Map()
  const text = {textContent:''}
  const pulse = {hidden:false}
  const boot = {isConnected:true,querySelector:()=>pulse}
  const retry = {hidden:true,addEventListener(k,f){this[k]=f}}
  let timeout,observe,refresh=0
  const context = {
    navigator:{onLine:true},location:{reload(){refresh++}},
    window:{
      addEventListener(k,f){listeners.set(k,f)},removeEventListener(k){listeners.delete(k)},
      dispatchEvent(e){listeners.get(e.type)?.(e)}
    },
    document:{
      readyState:'interactive',
      getElementById(id){return ({pre:boot,'boot-text':text,'boot-retry':retry})[id]}
    },
    Event,HTMLScriptElement:class {type='module'},
    MutationObserver:class {constructor(f){observe=f}observe(){}disconnect(){}},
    setTimeout(f){timeout=f},clearTimeout(){timeout=undefined}
  }
  for(const script of scripts)runInNewContext(script,context)
  assert.ok(retry.hidden)
  timeout()
  assert.equal(retry.hidden,false)
  listeners.get('error')({target:new context.HTMLScriptElement()})
  assert.match(text.textContent,/重试/)
  assert.ok(pulse.hidden)
  retry.click()
  assert.equal(refresh,1)
  boot.isConnected=false
  observe()
  assert.equal(listeners.size,0)
})

test('模型的无损字节变换可逆，拒绝错误标识、异常段长、截断与多余字节',()=>{
  const original = read('../src/robot.bin')
  const encoded = packRobot(original)
  assert.equal(encoded.length,original.length)
  assert.deepEqual(Buffer.from(restoreRobot(encoded)),original)
  const embedded = Buffer.concat([Buffer.alloc(3), encoded, Buffer.alloc(9)])
  assert.deepEqual(Buffer.from(restoreRobot(embedded.subarray(3,-9))),original)
  assert.throws(()=>restoreRobot(encoded.subarray(0,3)),/编码不匹配/)
  assert.throws(()=>restoreRobot(encoded.subarray(0,-1)),/数据不完整/)
  assert.throws(()=>restoreRobot(embedded.subarray(3)),/长度不匹配/)
  const invalid = encoded.slice()
  invalid.fill(255,4,8)
  assert.throws(()=>restoreRobot(invalid),/数据不完整/)
  invalid[0] = 0
  assert.throws(()=>restoreRobot(invalid),/编码不匹配/)
})
