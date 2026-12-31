import assert from 'node:assert/strict'
import test from 'node:test'
import {analyzeQuality, sourceQuality} from '../src/io/quality.ts'
import type {SourcePoint, SourceSnapshot} from '../src/io/sourceData.ts'

const rows = (times: number[], extra: (i: number) => Partial<SourcePoint> = () => ({})) =>
  times.map((time, i): SourcePoint => ({time, value:i - 2, line:i * 3 + 11, ...extra(i)}))
const empty = {count:0, medianMs:null, p95Ms:null, jitterMs:null}

test('空通道、单点、只标首行切点的窗口均不会虚构间隔', () => {
  assert.deepEqual(analyzeQuality([]), {
    count:0, valid:0, low:null, high:null, duplicates:0, reversals:0, longGaps:0,
    cuts:0, thresholdMs:null, segments:0, longestMs:null, interval:empty,
    sequence:null, reception:null, issueCount:0, issues:[]
  })
  const one = analyzeQuality(rows([-10], () => ({cut:true, sequence:0, receivedMs:0})))
  assert.deepEqual([one.valid, one.low, one.high, one.segments, one.longestMs], [1,-2,-2,1,null])
  assert.equal(one.cuts, 1)
  assert.deepEqual(one.interval, empty)
  assert.equal(one.sequence?.coverage, 1)
  assert.equal(one.reception?.count, 0)
  assert.deepEqual(one.issues, [{index:0, line:11, time:-10, deltaMs:null, flags:['来源切点']}])
})

test('精确中位数、最近秩 P95、未缩放 MAD 和负时间原点', () => {
  const points = rows(Array.from({length:21}, (_, i) => -200 + i * (i + 1) / 2))
  const q = analyzeQuality(points)
  assert.deepEqual(q.interval, {count:20, medianMs:10.5, p95Ms:19, jitterMs:5})
  assert.deepEqual([q.valid, q.low, q.high, q.segments, q.longestMs], [21,-2,18,1,210])
  assert.equal(q.thresholdMs, 31.5)
  assert.equal(q.issueCount, 0)
  const odd = analyzeQuality(rows([0,1,3,13]))
  assert.deepEqual(odd.interval, {count:3, medianMs:2, p95Ms:10, jitterMs:1})
  assert.equal(odd.thresholdMs, null)
})

test('长间隔须有 5 个候选，严格超过三倍，排除小数舍入误差', () => {
  assert.equal(analyzeQuality(rows([0,1,2,3,100])).thresholdMs, null)
  assert.equal(analyzeQuality(rows([0,.1,.2,.3,.4,.5,.8])).longGaps, 0)
  assert.equal(analyzeQuality(rows([0,.1,.2,.3,.4,.5,.801])).longGaps, 1)
  const q = analyzeQuality(rows([0,10,20,30,40,71,81,111]))
  assert.deepEqual([q.thresholdMs, q.longGaps, q.segments, q.longestMs], [30,1,2,40])
  assert.deepEqual(q.interval, {count:6, medianMs:10, p95Ms:30, jitterMs:0})
  assert.deepEqual(q.issues, [{index:5, line:26, time:71, deltaMs:31, flags:['长间隔']}])
})

test('乱序间隔在有无长间隔时给出一致的段内分布，接收端独立排序', () => {
  const normal = [0,7,8,13,16,22,24,28]
  const received = [0,12,15,24,24,34,37,43]
  for (const extra of [false,true]) {
    const times = extra ? [...normal,200] : normal
    const q = analyzeQuality(rows(times, i => ({receivedMs:received[i] ?? 300})))
    assert.deepEqual(q.interval, {count:7, medianMs:4, p95Ms:7, jitterMs:2})
    assert.equal(q.reception?.medianMs, 6)
    assert.equal(q.reception?.p95Ms, 12)
    assert.equal(q.reception?.jitterMs, 3)
    assert.equal(q.longGaps, Number(extra))
    assert.equal(q.longestMs, 28)
  }
})

test('非相邻重复、倒序、长间隔保留物理行号且同一行只记一次', () => {
  const q = analyzeQuality(rows([10,20,30,40,50,80,20,120,120]))
  assert.deepEqual([q.duplicates, q.reversals, q.longGaps, q.issueCount], [2,1,1,3])
  assert.deepEqual(q.issues.map(e => [e.index,e.line,e.deltaMs,e.flags]), [
    [6,29,-60,['重复时刻','时间倒序']], [7,32,100,['长间隔']], [8,35,0,['重复时刻']]
  ])
  assert.deepEqual([q.segments, q.longestMs, q.interval.count], [4,70,5])
  const revisit = analyzeQuality(rows([0,10,20,5,10,15]))
  assert.equal(revisit.duplicates, 1)
  assert.deepEqual(revisit.issues[1].flags, ['重复时刻'])
  assert.deepEqual([revisit.segments, revisit.interval.count], [3,3])
})

test('显式切点、序号跳步和长间隔可同时出现，间隔、抖动及连续时长均不跨界', () => {
  const q = analyzeQuality(rows([0,10,20,30,40,50,550,560,580], i => ({
    cut:i === 6, sequence:i < 6 ? i : i + 3, receivedMs:i * 7 + (i < 6 ? 0 : 2000)
  })))
  assert.deepEqual([q.cuts, q.longGaps, q.sequence?.jumps, q.sequence?.skipped], [1,1,1,3])
  assert.deepEqual([q.segments, q.longestMs, q.thresholdMs], [2,50,30])
  assert.deepEqual(q.interval, {count:7, medianMs:10, p95Ms:20, jitterMs:0})
  assert.deepEqual(q.reception, {count:7, medianMs:7, p95Ms:7, jitterMs:0, present:9, simultaneous:0, reversals:0})
  assert.deepEqual(q.issues, [{index:6, line:29, time:550, deltaMs:500, flags:['长间隔','来源切点','序号跳过 3 个']}])
  const cut = analyzeQuality(rows([0,1,2,102,103,104], i => ({cut:i === 3})))
  assert.equal(cut.thresholdMs, null)
  assert.deepEqual([cut.segments, cut.longestMs, cut.interval.p95Ms], [2,2,1])
  assert.equal(cut.sequence, null)
})

test('序号按 uint32 模差检查，自然回绕、跨回绕跳步、重复、半环及时间倒退彼此区分', () => {
  const seq = [0xffffffff,0,1,1,7,1,0x80000001,0xfffffffe,2,100]
  const q = analyzeQuality(rows([0,1,2,3,4,5,6,7,8,0], i => ({sequence:seq[i]})))
  assert.deepEqual(q.sequence, {
    present:10, coverage:1, wraps:2, repeats:1, resets:3, jumps:3, skipped:5 + 0x7ffffffc + 3
  })
  assert.equal(q.cuts, 0)
  assert.equal(q.interval.count, 2)
  assert.equal(q.segments, 8)
  assert.equal(q.longestMs, 2)
  assert.equal(q.issues[0].index, 3)
  assert.ok(q.issues.at(-1)?.flags.includes('序号回退或重置'))
  const wrap = analyzeQuality(rows([1,2], i => ({sequence:i ? 0 : 0xffffffff})))
  assert.deepEqual([wrap.sequence?.wraps, wrap.segments, wrap.issueCount], [1,1,0])
})

test('不将缺失或非法序号按零转换，不越过缺值寻找配对', () => {
  const sequence = [1,undefined,30,-1,31,0x100000000,32,3.5,33,NaN,34]
  const q = analyzeQuality(rows(sequence.map((_, i) => i), i => ({sequence:sequence[i]})))
  assert.deepEqual(q.sequence, {present:6, coverage:6/11, wraps:0, repeats:0, resets:0, jumps:0, skipped:0})
  assert.deepEqual(q.interval, empty)
  assert.deepEqual(q.issues.map(e => e.flags[0]), ['序号缺失','序号无效','序号无效','序号无效','序号无效'])
})

test('接收时钟单独计算，批量到达保留零值，回退与缺失不补点', () => {
  const received = [0,0,4,12,11,undefined,31,43,NaN,50]
  const make = (origin: number) => analyzeQuality(rows(
    received.map((_, i) => origin + i * 5), i => ({receivedMs:received[i]})))
  const q = make(1700000000000)
  assert.deepEqual(q.reception, {present:8, simultaneous:1, reversals:1, count:4, medianMs:6, p95Ms:12, jitterMs:4})
  assert.deepEqual(q.reception, make(-230).reception)
  assert.equal(q.interval.count, 9)
  assert.equal(q.segments, 1)
  assert.deepEqual(q.issues.map(e => e.index), [4,5,8])
  assert.ok(!('latency' in q) && !('rate' in q))
})

test('非法时间、无效读数和极值不污染数值范围，也不向视图输出非有限数', () => {
  const max = Number.MAX_VALUE
  const points = rows([1,NaN,3,4,5,Infinity,7], i => ({value:[-2,999,1,NaN,3,-999,2][i]}))
  const q = analyzeQuality(points)
  assert.deepEqual([q.valid, q.low, q.high, q.segments, q.longestMs], [4,-2,3,4,null])
  assert.deepEqual(q.interval, empty)
  assert.equal(q.issues[0].time, null)
  assert.equal(q.issues[0].deltaMs, null)
  const extreme = analyzeQuality(rows([-max,max,0,max], i => ({receivedMs:i % 2 ? max : -max})))
  assert.equal(extreme.issues[0].deltaMs, null)
  assert.equal(extreme.reception?.count, 0)
  const huge = analyzeQuality(rows([-max,0,max]))
  assert.equal(huge.interval.medianMs, max)
  assert.equal(huge.longestMs, null)
  const tiny = Number.MIN_VALUE
  assert.equal(analyzeQuality(rows([0,tiny,3*tiny])).interval.medianMs, 2*tiny)
  for (const report of [q, extreme, huge]) assert.deepEqual(JSON.parse(JSON.stringify(report)), report)
})

test('快照按通道顺序独立诊断，不读取当前显示值，不暴露原值文本，不改写输入', () => {
  const channel = (id: string, times: number[]) => Object.freeze({
    id, name:'同名', unit:'V', current:500,
    points:Object.freeze(rows(times, () => ({rawTime:'private-time', rawValue:'private-value'})).map(p => Object.freeze(p)))
  })
  const source: SourceSnapshot = Object.freeze({
    kind:'log', origin:'snapshot', name:'合成记录', identity:'A', status:'静态', clock:'A', note:'',
    channels:Object.freeze([channel('1', [0,10,10]),channel('2', [0,20,40]),channel('3', [])]), events:[]
  })
  const reports = sourceQuality(source)
  assert.deepEqual(reports.map(q => [q.duplicates,q.interval.medianMs,q.high]), [[1,10,0],[0,20,0],[0,null,null]])
  assert.doesNotMatch(JSON.stringify(reports), /private/)
  assert.deepEqual(sourceQuality({...source, origin:'live'}), reports)
})

test('15 万条异常仍准确计数，仅保留最后 64 个原始位置，结果规模有界', () => {
  const n = 150_000
  const points = Array.from({length:n}, (_, i) => ({time:0, value:i, line:i * 2 + 1}))
  const q = analyzeQuality(points)
  assert.deepEqual([q.count, q.duplicates, q.issueCount, q.segments], [n,n-1,n-1,n])
  assert.equal(q.issues.length, 64)
  q.issues.forEach((item, i) => {
    assert.equal(item.index, n - 64 + i)
    assert.equal(item.line, points[item.index].line)
  })
  assert.ok(JSON.stringify(q).length < 10_000)
})
