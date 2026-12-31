import assert from 'node:assert/strict'
import test from 'node:test'
import {compareEvidence, type EvidenceChange} from '../src/mac/evidenceChanges.ts'
import type {Project, Recording} from '../src/project.ts'
import type {Revision, Trace} from '../src/captureContext.ts'
import type {Attribution, Category, EvidenceMap, Grade} from '../src/workspaceState.ts'

// 合成片段仅提供时间线和版本元数据。若比较过程误读无关配置、样本值或事件，则立即报错。
const forbidden = (): never => { throw Error('访问了无关字段') }
const note = (grade: Grade, text = ''): Attribution => ({grade, note: text})
const body = (text: string): EvidenceMap => ({body: note('estimate', text)})
const groups: Category[] = ['body','payload','motors','geometry']
function revision(frame: number, evidence: EvidenceMap): Revision {
  return {
    frame, evidence,
    get devices(): never { return forbidden() },
    get routes(): never { return forbidden() },
    get profile(): never { return forbidden() }
  }
}
function clip(id: number, rows: Revision[] = [revision(0,{})],
  patch: Partial<Trace> = {}, name = '记录'): Recording {
  const trace: Trace = {
    started: new Date(Date.UTC(2026,0,1,0,0,id)).toISOString(),
    sourceStart: 0, sampleHz: 100, revisions: rows, incompleteFrom: null,
    get events(): never { return forbidden() }, ...patch
  }
  return {
    name, date: '示例',
    frames: Array.from({length:10}, (_,i) => ({t:i/100, get v(): never { return forbidden() }})),
    trace
  }
}
function project(evidence?: EvidenceMap, clips: Recording[] = []): Project {
  return {
    clips,
    ...(evidence ? {workspace:{
      evidence,
      get layout(): never { return forbidden() },
      get viewpoint(): never { return forbidden() }
    }} : {}),
    get created(): never { return forbidden() },
    get devices(): never { return forbidden() },
    get routes(): never { return forbidden() },
    get profile(): never { return forbidden() },
    get look(): never { return forbidden() }
  }
}
const history = (left: Recording[], right: Recording[]) =>
  compareEvidence(project({},left), project({},right)).history

function independent(changes: EvidenceChange[], side: 'before' | 'after') {
  assert.deepEqual(changes.map(c => c.key), groups)
  for (const c of changes) {
    assert.ok(c[side])
    assert.equal(c[side === 'before' ? 'after' : 'before'], null)
    assert.equal(c.noteChange, 'unpaired')
    assert.equal(c.gradeChanged, false)
    assert.equal(c.explicitChanged, false)
  }
}

test('工程缺省采用各组默认等级，显式同等级空说明仍是一处变化', () => {
  assert.deepEqual(compareEvidence(project(),project({})), {current:[], history:[]})
  const explicit: EvidenceMap = {geometry:note('estimate'), motors:note('pending'),
    body:note('estimate'), payload:note('estimate')}
  const {current} = compareEvidence(project(), project(explicit))
  assert.deepEqual(current.map(v=>v.key), groups)
  for (const {before,after,key,gradeChanged,explicitChanged,noteChange} of current) {
    const grade = key === 'motors' ? 'pending' : 'estimate'
    assert.deepEqual(before, {grade,note:'',explicit:false})
    assert.deepEqual(after, {grade,note:'',explicit:true})
    assert.deepEqual([gradeChanged,explicitChanged,noteChange], [false,true,'same'])
  }
  const reverse = compareEvidence(project(explicit), project()).current
  assert.ok(reverse.every(row => row.before?.explicit && row.after?.explicit === false))
})

test('比较逐组逐字段，忽略属性插入顺序、继承属性和无关配置', () => {
  const a: EvidenceMap = {geometry:note('estimate','表二'), body:note('document','表一')}
  const b: EvidenceMap = {body:{note:'表一',grade:'document'}, geometry:note('estimate','表二')}
  const c = clip(1,[revision(0,a)]), d = clip(1,[revision(0,b)])
  assert.deepEqual(compareEvidence(project(a,[c]), project(b,[d])), {current:[],history:[]})
  const inherited = Object.create({payload:note('measured','旧记录')}) as EvidenceMap
  assert.deepEqual(compareEvidence(project(inherited),project({})).current, [])
})

test('同级仅改说明、增加、移除、只改等级四种情况独立可见，并保留说明原文', () => {
  const before: EvidenceMap = {
    motors:note('estimate','旧说明'), body:note('document','资料 ①'),
    geometry:note('pending','同一说明')
  }
  const after: EvidenceMap = {
    geometry:note('estimate','同一说明'), payload:note('measured','记录 乙'),
    motors:note('estimate'), body:note('document','资料 ②')
  }
  const diff = compareEvidence(project(before),project(after)).current
  assert.deepEqual(diff.map(c => [c.key,c.gradeChanged,c.explicitChanged,c.noteChange]), [
    ['body',false,false,'changed'],['payload',true,true,'added'],
    ['motors',false,false,'removed'],['geometry',true,false,'same']
  ])
  assert.equal(diff[0].before?.note,'资料 ①')
  assert.equal(diff[0].after?.note,'资料 ②')
  assert.deepEqual(compareEvidence(project(after),project(before)).current.map(c=>c.noteChange),
    ['changed','removed','added','same'])
  before.body!.note = '事后修改'
  assert.equal(diff[0].before?.note, '资料 ①')
  diff[0].after!.note = '改结果'
  assert.equal(after.body!.note, '资料 ②')
})

test('同名片段按唯一来源核对，重排不误报，新增与删除只列本侧', () => {
  const a = clip(1,[revision(0, body('甲'))])
  const b = clip(2,[revision(0, body('乙'))])
  const c = clip(3,[revision(0, body('丙'))])
  const d = clip(4,[revision(0, body('丁'))])
  assert.deepEqual(history([a,b,c],[c,a,b]), [])
  const rows = history([a,b,c], [d,clip(1,[revision(0,body('甲二'))]),b])
  assert.deepEqual(rows.map(r => [r.reason,r.before?.index,r.after?.index]), [
    ['paired',0,1], ['unmatched',2,undefined], ['unmatched',undefined,0]
  ])
  assert.deepEqual(rows[0].before, {
    index:0,name:'记录',date:'示例',started:a.trace!.started,
    sourceStart:0,sampleHz:100,frames:10,incompleteFrom:null
  })
  assert.deepEqual(rows[0].revisions.map(r => [r.frame,r.side,r.changes.length]), [[0,'both',1]])
  assert.equal(rows[0].revisions[0].changes[0].after?.note,'甲二')
  independent(rows[1].revisions[0].changes,'before')
  independent(rows[2].revisions[0].changes,'after')
})

test('来源标记、片段信息、采样时间线或切点不符时，不凭名称和位置猜测', () => {
  const a = clip(1,[revision(0, body('甲'))])
  const cases = [clip(2), clip(1,undefined,{sourceStart:.01}), clip(1,undefined,{sampleHz:200}),
    clip(1,undefined,{},'改名'), {...clip(1),date:'另一日'},
    {...clip(1),frames:a.frames.slice(0,-1)}]
  const shifted = clip(1), cut = clip(1)
  shifted.frames[4].t += .001
  cut.frames[4].cut = true
  for (const candidate of [...cases,shifted,cut]) {
    const result = history([a],[candidate])
    assert.deepEqual(result.map(r=>r.reason), ['unmatched','unmatched'])
    independent(result[0].revisions[0].changes, 'before')
    independent(result[1].revisions[0].changes, 'after')
    assert.equal(result[0].revisions[0].changes[0].before?.note, '甲')
    assert.equal(result[1].revisions[0].changes[0].after?.note, '')
  }
})

test('同一来源存在副本时两侧都独立列出，无法靠顺序、名称或说明推断归属', () => {
  const a = clip(1,[revision(0,body('甲'))])
  const b = clip(1,[revision(0,body('乙'))],{},'同源副本')
  const c = clip(2)
  for (const [left,right] of [[[a,b,c],[c,a]], [[a,c],[a,b,c]], [[a,b],[b,a]]]) {
    const rows = history(left,right)
    assert.equal(rows.length,left.length + right.length - (left.includes(c) ? 2 : 0))
    for (const row of rows) {
      assert.equal(row.reason,'ambiguous')
      assert.notEqual(row.before === null,row.after === null)
      independent(row.revisions[0].changes,row.before ? 'before' : 'after')
    }
  }
  const shifted = clip(1,[revision(0,body('乙'))], {sourceStart:10})
  assert.deepEqual(history([a,shifted],[shifted,a]), [])
})

test('旧工程无片段历史时显示缺失，不把工作区依据套用到录制时', () => {
  const raw = clip(1)
  const old: Recording = {name:raw.name,date:raw.date,frames:raw.frames}
  const result = compareEvidence(project(body('当前工程'),[old]),project(body('外来工程'),[old]))
  assert.equal(result.current.length,1)
  assert.deepEqual(result.history.map(r=>r.reason),['no-trace','no-trace'])
  for (const row of result.history) {
    const ref = row.before ?? row.after!
    assert.equal(ref.started,null)
    assert.equal(ref.sourceStart,null)
    assert.equal(ref.sampleHz,null)
    assert.deepEqual(row.revisions,[])
  }
  const missing = history([old],[raw])
  assert.deepEqual(missing.map(r=>r.reason),['no-trace','unmatched'])
  assert.equal(missing[0].revisions.length,0)
  independent(missing[1].revisions[0].changes,'after')
})

test('历史版本以相同起始帧为准，插入、改帧和删除不影响后续匹配', () => {
  const left = clip(1,[revision(0,{}),revision(2,body('A')),revision(4,body('B')),revision(8,body('C'))])
  const right = clip(1,[revision(0,{}),revision(3,body('A')),revision(4,body('B2')),
    revision(7,body('仅右侧')),revision(8,body('C'))])
  const rows = history([left],[right])
  assert.equal(rows.length,1)
  const diff = rows[0].revisions
  assert.deepEqual(diff.map(r=>[r.frame,r.side]), [[2,'before'],[3,'after'],[4,'both'],[7,'after']])
  independent(diff[0].changes,'before')
  independent(diff[1].changes,'after')
  independent(diff[3].changes,'after')
  assert.equal(diff[2].changes.length,1)
  assert.deepEqual([diff[2].changes[0].before?.note,diff[2].changes[0].after?.note],['B','B2'])
  assert.equal(diff[2].changes[0].noteChange,'changed')
})

test('缺失边界从当前帧开始，保留提示且不向后延续、向前复制或从另一侧补全', () => {
  const partial = clip(3,[revision(0,body('起点')),revision(3,body('最后已知'))],{incompleteFrom:5})
  const complete = clip(3,[revision(0,body('起点')),revision(3,body('已改')),
    revision(5,body('边界')),revision(9,body('最后'))])
  const [match] = history([partial],[complete])
  assert.equal(match.before?.incompleteFrom,5)
  assert.equal(match.after?.incompleteFrom,null)
  assert.deepEqual(match.revisions.map(r=>[r.frame,r.side]), [[3,'both'],[5,'after'],[9,'after']])
  assert.equal(match.revisions[0].changes[0].before?.note,'最后已知')
  independent(match.revisions[1].changes,'after')
  independent(match.revisions[2].changes,'after')
  const [same] = history([partial],[partial])
  assert.equal(same.before?.incompleteFrom,5)
  assert.deepEqual(same.revisions,[])
  const later = clip(3,partial.trace!.revisions,{incompleteFrom:7})
  const [different] = history([partial],[later])
  assert.deepEqual([different.before?.incompleteFrom,different.after?.incompleteFrom],[5,7])
  assert.deepEqual(different.revisions,[])
  // 即使调用方意外提供缺失边界之后的缓存行，也不能将其作为依据。
  const beyond = clip(3,[...partial.trace!.revisions,revision(5,body('忽略')),revision(8,body('忽略'))],
    {incompleteFrom:5})
  assert.deepEqual(history([beyond],[complete]), [match])
})

test('只读比较在 12 个片段、每个 64 个版本的重排下保持稳定，结果与输入互不共享', () => {
  const timeline = Array.from({length:12001},(_,i)=>({t:i/100, get v(): never { return forbidden() }}))
  const many = (suffix:string) => Array.from({length:12},(_,i)=>{
    const revisions = Array.from({length:64},(_,j)=>revision(j*190,body('记录 '+j+suffix)))
    const item = clip(i,revisions)
    item.frames = timeline
    Object.freeze(item.trace!.revisions)
    return Object.freeze(item)
  })
  const a = many(''), b = many('修订').reverse()
  Object.freeze(timeline)
  Object.freeze(a)
  Object.freeze(b)
  const changes = history(a,b)
  assert.equal(changes.length,12)
  for (const [i,entry] of changes.entries()) {
    assert.equal(entry.before?.index,i)
    assert.equal(entry.after?.index,11-i)
    assert.equal(entry.revisions.length,64)
    assert.ok(entry.revisions.every((r,j)=>r.frame===j*190 && r.side==='both' &&
      r.changes.length===1 && r.changes[0].noteChange==='changed'))
  }
  assert.deepEqual(history(a,b),changes)
})

test('交换工程后，四个分组的同级、换级、增删说明和显式状态均对称', () => {
  const options = [undefined, note('estimate'), note('pending'), note('pending','甲'),
    note('estimate','乙'), note('document','记录'), note('measured','记录')]
  const flip = {same:'same', added:'removed', removed:'added', changed:'changed', unpaired:'unpaired'}
  for (const key of groups) for (const a of options) for (const b of options) {
    const x = a ? {[key]:a} : {}, y = b ? {[key]:b} : {}
    const left = project(x,[clip(1,[revision(0,x)])])
    const right = project(y,[clip(1,[revision(0,y)])])
    const forward = compareEvidence(left,right), reverse = compareEvidence(right,left)
    if (a === b) assert.deepEqual(forward,{current:[],history:[]})
    else {
      assert.equal(forward.current.length,1)
      assert.deepEqual(forward.history[0].revisions[0].changes,forward.current)
      const row = forward.current[0]
      assert.deepEqual(reverse.current,[{...row,before:row.after,after:row.before,noteChange:flip[row.noteChange]}])
      assert.deepEqual(reverse.history[0].revisions[0].changes,reverse.current)
    }
  }
})
