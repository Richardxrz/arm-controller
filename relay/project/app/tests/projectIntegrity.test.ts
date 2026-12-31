import test from 'node:test'
import assert from 'node:assert/strict'
import {original} from '../src/appearance.ts'
import {defaults,initialDevices} from '../src/signal.ts'
import {initialSetup} from '../src/loadRig.ts'
import {hasVisibleText,parseFileJson} from '../src/fileValidation.ts'
import {saveName} from '../src/mac/savePoints.ts'
import {parseEvidence} from '../src/workspaceState.ts'
import {
  decodeProject,encodeProject,decodeRecording,encodeRecording,freshWorkspace,
  projectLimit,recordingLimit,readProjectFile,readRecordingFile,type Project,type Recording
} from '../src/project.ts'

const stamp='2026-01-01T00:00:00.000Z'
function fixture():Project{
  const evidence={body:{grade:'measured' as const,note:'ProofABC'}}
  const settings={devices:initialDevices(),routes:defaults(),profile:initialSetup()}
  const clip:Recording={
    name:'样本 1',date:'01/01',
    frames:[{t:0,v:[1.25,0,0,0,0,0]},{t:.01,v:[2.5,0,0,0,0,0],cut:true}],
    trace:{started:stamp,sourceStart:1.25,sampleHz:100,events:[[1,1]],
      revisions:[{frame:0,...settings,evidence}],incompleteFrom:null}
  }
  return {created:stamp,look:original(),...settings,workspace:{...freshWorkspace(),evidence},clips:[clip]}
}
const sample=fixture()
const project=encodeProject(sample),clip=encodeRecording(sample.clips[0])
function alter(text:string,from:string,to:string){
  assert.ok(text.includes(from),'缺少测试字段 '+from)
  return text.replace(from,to)
}

test('工程和完整片段逐层拒绝同名字段，包括转义键、覆盖片段和改写依据等级',()=>{
  for(const key of ['"clips"','"cl\\u0069ps"']){
    assert.throws(()=>decodeProject(project.slice(0,-1)+','+key+':[]}'),/重复字段/)
  }
  for(const [file,decode] of [[project,decodeProject],[clip,decodeRecording]] as const){
    for(const [from,to] of [
      ['"version":','"version":99,"\\u0076ersion":'],
      ['"grade":"measured"','"grade":"estimate","grade":"measured"'],
      ['"grade":"measured"','"gr\\u0061de":"document","grade":"measured"'],
      ['"note":"ProofABC"','"note":"先前依据","not\\u0065":"ProofABC"'],
      ['"events":','"events":[],"events":'],
      ['"frames":','"frames":[],"frames":'],
      ['"profile":','"profile":{},"profile":']
    ])assert.throws(()=>decode(alter(file,from,to)),/重复字段/)
  }
  const prefix='{"a\\"b":0,"a\\u0022b":1}'
  assert.throws(()=>parseFileJson(prefix,'错误'),/重复字段/)
  assert.throws(()=>parseFileJson('{"__proto__":1,"__proto__":2}','错误'),/重复字段/)
})

test('拒绝被浮点舍入到整数的版本、嵌套版本、事件、配置帧号和切点',()=>{
  for(const value of ['2.0000000000000001','1.999999999999999999','200000000000000001e-17']){
    assert.throws(()=>decodeProject(alter(project,'"version":2','"version":'+value)),/整数/)
  }
  for(const [file,decode] of [[project,decodeProject],[clip,decodeRecording]] as const){
    for(const [from,to] of [
      ['"version":1','"version":1.00000000000000001'],
      ['"sampleHz":100','"sampleHz":100.000000000000001'],
      ['"frame":0','"frame":1e-999'],
      ['"events":[[1,1]]','"events":[[1.000000000000000001,1]]'],
      ['"events":[[1,1]]','"events":[[1,0.9999999999999999999]]'],
      ['2.5,0,0,0,0,0,1]','2.5,0,0,0,0,0,1.00000000000000001]'],
      ['1.25,0,0,0,0,0,0]','1.25,0,0,0,0,0,1e-999]']
    ])assert.throws(()=>decode(alter(file,from,to)),/整数|过小/)
  }
})

test('旧工程允许 BOM、换行、键顺序和合法转义，精确整数字段和普通小数接受科学计数',()=>{
  const legacy=encodeProject(sample,true)
  for(const [file,decode] of [[legacy,decodeProject],[project,decodeProject],[clip,decodeRecording]] as const){
    const raw=Object.fromEntries(Object.entries(JSON.parse(file)).reverse())
    const pretty='\ufeff \n'+JSON.stringify(raw,null,2)+'\r\n'
    assert.deepEqual(decode(pretty),decode(file))
    const scientific=file.replaceAll('"version":2','"\\u0076ersion":20e-1')
      .replaceAll('"version":1','"version":0.1E+1')
      .replace('"sampleHz":100','"sampleHz":100.000')
      .replace('"events":[[1,1]]','"events":[[1000.0e-3,1E0]]')
      .replace('[0,1.25,','[0e-999,125e-2,')
      .replace('0.01,2.5,0,0,0,0,0,1]','1e-2,0.025E2,0,0,0,0,0,10e-1]')
    assert.deepEqual(decode(scientific),decode(file))
  }
  const p=fixture()
  p.clips[0].name='引用 " },{ \\"grade\\": 1'
  p.workspace!.evidence.body!.note='记录 [3]，原文 "note": "X" 及 \\n'
  assert.deepEqual(decodeProject(encodeProject(p)).workspace!.evidence,p.workspace!.evidence)
})

test('本地文件只按严格 UTF-8 读取，大小超限先拒绝，损坏的依据字节不能改为替换字符',async()=>{
  for(const [text,read,cap] of [[project,readProjectFile,projectLimit],[clip,readRecordingFile,recordingLimit]] as const){
    const clean=await read(new Blob([text]))
    assert.deepEqual(await read(new Blob(['\ufeff',text])),clean)
    await assert.rejects(read(new Blob(['\ufeff\ufeff',text])))
    const at=text.indexOf('ProofABC')+5
    for(const bytes of [[0xff],[0xc0,0x80],[0xed,0xa0,0x80],[0xe4,0xb8]]){
      const file=new Blob([text.slice(0,at),new Uint8Array(bytes),text.slice(at+1)])
      assert.match(await file.text(),/\ufffd/)
      await assert.rejects(read(file),/UTF-8/)
    }
    let opened=false
    const huge={size:cap+1,arrayBuffer(){opened=true;throw Error()}} as unknown as Blob
    await assert.rejects(read(huge),/不能超过/)
    assert.equal(opened,false)
    await assert.rejects(read(new Blob([])),/为空/)
    const partial={size:5,arrayBuffer:async()=>new ArrayBuffer(4)} as Blob
    await assert.rejects(read(partial),/不完整/)
  }
})

test('依据、保存点与项目名称要求可见文字，可选说明的无形空白统一为空',()=>{
  for(const blank of ['','  ','\u200b','\u200c\u200d','\ufeff\u2060','\u0301','\ufe0f','\u2800',
                     '\u3164','\u00ad','\u200f','\u034f','\u200b \u200d','\u{e0100}']){
    assert.equal(hasVisibleText(blank),false)
    assert.throws(()=>saveName(blank),/可见字符/)
    for(const grade of ['measured','document']){
      assert.throws(()=>parseEvidence({body:{grade,note:blank}}),/依据/)
    }
    assert.equal(parseEvidence({body:{grade:'estimate',note:blank}}).body!.note,'')
    assert.throws(()=>decodeProject(alter(project,'样本 1',blank)),/名称/)
    assert.throws(()=>decodeRecording(alter(clip,'ProofABC',blank)),/依据/)
    assert.throws(()=>decodeProject(alter(project,'ProofABC',blank)),/依据/)
  }
  const projectWithNode=fixture()
  projectWithNode.devices.push({type:'node',id:'node6',name:'\u200b',info:'',active:false})
  assert.throws(()=>encodeProject(projectWithNode),/名称/)
  for(const note of ['e\u0301 记录','測定 \u200d A','印刷 صفحة ۲','例 🔬','👩‍🔬','क्‍ष','ع\u200cب']){
    assert.equal(hasVisibleText(note),true)
    assert.equal(saveName(note),note.normalize('NFC'))
    assert.equal(parseEvidence({body:{grade:'measured',note}}).body!.note,note)
  }
})

test('损坏的字符串、嵌套和异常宽度被有界拒绝，不将字符串内的标点当作容器',()=>{
  for(const text of ['{"a":"\\','{"a":[}', '{]', '{"x":1,}', '\ufeff\ufeff{}',
                     '['.repeat(33)+']'.repeat(33), '['+'0,'.repeat(16_384)+'0]',
                     '{"'+'k'.repeat(1024)+'":1}','1e999','1e-999'])
    assert.throws(()=>parseFileJson(text,'格式错误'))
  const literal='[]{}"\\'.repeat(128)
  assert.deepEqual(parseFileJson(JSON.stringify({literal}),'格式错误'),{literal})
})

test('12 份满长合成录制只解析一次完整工程正文',t=>{
  const p=fixture()
  const frames=Array.from({length:12001},(_,i)=>({t:i/100,v:[1.234567891234567,-2.5,0,3.75,0,4.125]}))
  p.clips=Array.from({length:12},(_,i)=>({date:'01/01',name:'合成片段 '+(i+1),frames}))
  const text=encodeProject(p)
  const parser=t.mock.method(JSON,'parse')
  const start=performance.now()
  const loaded=decodeProject(text)
  const elapsed=performance.now()-start
  const large=parser.mock.calls.filter(call=>call.arguments[0].length>1_000_000)
  assert.equal(large.length,1)
  assert.equal(large[0].arguments[0],text)
  parser.mock.restore()
  assert.equal(loaded.clips.length,12)
  assert.deepEqual(loaded.clips[11].frames[12000],frames[12000])
  t.diagnostic('144,012 帧，'+new TextEncoder().encode(text).length+' 字节，解码 '+elapsed.toFixed(1)+' ms')
})
