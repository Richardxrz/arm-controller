import assert from 'node:assert/strict'
import test from 'node:test'
import {choices, formatReading, summarize} from '../src/extensions/readings.ts'
import type {Quantity} from '../src/extensions/manifest.ts'
import type {SourceSnapshot, SourceChannel, SourcePoint} from '../src/io/sourceData.ts'
import {decodeSourceFile} from '../src/io/sourceFile.ts'

const points = (values: readonly number[], times?: readonly number[]): SourcePoint[] =>
  values.map((value, i) => ({value, time: times?.[i] ?? i, line: 3*i + 1}))

const channel = (unit: string, rows: readonly SourcePoint[] = points([20, 21])): SourceChannel =>
  ({id: 'same', name: '同名观察', unit, current: null, points: rows})

const source = (channels: readonly SourceChannel[], kind: SourceSnapshot['kind'] = 'log',
  origin: SourceSnapshot['origin'] = 'snapshot'): SourceSnapshot => ({
  kind, origin, channels, events: [], name: '', identity: '', status: '', clock: '', note: ''
})

function read(rows: readonly SourcePoint[]) {
  const result = summarize(source([channel('C', rows)]), 0, 'temperature')
  assert.ok(result)
  return result
}

// 完整覆盖每个字符，拒绝其他 SVG 指令、指数、非有限数以及超出边距的坐标。
function commands(path: string) {
  assert.ok(path.length > 0 && path.length <= 235 * 4 * 11)
  const parts = [...path.matchAll(/([ML])(\d{1,3}(?:\.\d)?) (\d{1,2}(?:\.\d)?)/g)]
  assert.equal(parts.map(p => p[0]).join(''), path)
  assert.equal(parts[0][1], 'M')
  return parts.map(([, op, a, b]) => {
    const x = Number(a), y = Number(b)
    assert.ok(x >= 2 && x <= 238 && y >= 2 && y <= 62)
    return {op, x, y}
  })
}

test('单位精确匹配，保留原始索引、单位和数值，不推断多候选', () => {
  const units = ['%','°C','C','K','°F','lx','%','lx','F','℃','RH','Lux',' °C','lx ','K\u200b','ratio','']
  for (const kind of ['serial','log','text'] as const) {
    for (const origin of ['demo','snapshot'] as const) {
      const sample = source(units.map(unit => channel(unit)), kind, origin)
      assert.deepEqual(choices(sample, 'temperature'), [1,2,3,4])
      assert.deepEqual(choices(sample, 'humidity'), [0,6])
      assert.deepEqual(choices(sample, 'illuminance'), [5,7])
      for (const i of [1,2,3,4]) {
        const result = summarize(sample, i, 'temperature')!
        assert.deepEqual([result.unit, result.last, result.mean], [units[i], 21, 20.5])
      }
      assert.equal(summarize(sample, 1, 'humidity'), null)
      assert.equal(summarize(sample, 5, 'temperature'), null)
      assert.equal(summarize(sample, 6, 'illuminance'), null)
    }
  }
})

test('实时来源、缺记录、错误下标、未知物理量和非环境快照不可读取', () => {
  const good = channel('°C')
  const sample = source([channel('°C', []), good])
  assert.deepEqual(choices(sample, 'temperature'), [1])
  for (const i of [-1,0,0.5,2,NaN,Infinity,'1' as unknown as number]) {
    assert.equal(summarize(sample, i, 'temperature'), null)
  }
  for (const bad of [
    null, {}, {channels:[]}, source([]), source([good], 'text', 'live'),
    source([good], 'pad'), source([good], 'simulation'), source([good], 'window'),
    source([good], 'serial', 'file' as SourceSnapshot['origin']),
    source([{...good, current: 0}]), source([good, {...channel('V'), current: 1}]),
    source(new Array(1)), source([channel('C', new Array(5))]),
    source([{...good, points: null as unknown as SourcePoint[]}])
  ]) {
    const invalid = bad as SourceSnapshot
    assert.deepEqual(choices(invalid, 'temperature'), [])
    assert.equal(summarize(invalid, 0, 'temperature'), null)
  }
  for (const bad of [null, undefined, 'other', '__proto__'] as unknown as Quantity[]) {
    const untyped = source([channel('')])
    assert.deepEqual(choices(untyped, bad), [])
    assert.equal(summarize(untyped, 0, bad), null)
  }
})

test('读取原快照的指定通道，禁用名称、事件、原文访问，来源与输出均保持只读', () => {
  function hidden(): never { throw Error('访问了无关字段') }
  const row = Object.freeze({
    time: -1, value: 17, line: 8,
    get rawTime(): string { return hidden() }, get rawValue(): string { return hidden() }
  })
  const active: SourceChannel = Object.freeze({
    ...channel('%', Object.freeze([row])),
    get name(): string { return hidden() }, get id(): string { return hidden() }
  })
  const sample: SourceSnapshot = Object.freeze({
    ...source(Object.freeze([channel('°C'), active])),
    get name(): string { return hidden() }, get identity(): string { return hidden() },
    get events(): never { return hidden() }, get clock(): string { return hidden() }
  })
  assert.deepEqual(choices(sample, 'humidity'), [1])
  const result = summarize(sample, 1, 'humidity')!
  assert.ok(Object.isFrozen(result))
  assert.deepEqual(Object.keys(result).sort(), ['count','last','max','mean','min','path','segments','unit'])
  assert.equal(result.unit, '%')
  assert.equal(result.count, 1)
  assert.equal(result.mean, 17)
  assert.deepEqual(summarize(sample, 1, 'humidity'), result)
})

test('拒绝非法读数、时刻、行号、切点、序号及到达时钟，避免只展示一部分记录', () => {
  const valid: SourcePoint = {value:21, line:2, time:1}
  const invalid = [
    {value: NaN}, {value: Infinity}, {value: -Infinity}, {value: '21'}, {time: NaN},
    {time: Infinity}, {time: 2**53}, {time: -(2**53)}, {time: '1'}, {line: -1},
    {line: 0}, {line: 1}, {line: 1.5}, {line: 0x80000000}, {cut: 1}, {cut: null},
    {sequence: 2**32}, {sequence: 1.5}, {sequence: -1}, {sequence: null},
    {receivedMs: 2**53}, {receivedMs: Infinity}, {receivedMs: null}
  ]
  for (const field of invalid) {
    const rows = [points([19])[0], {...valid, ...field} as SourcePoint]
    const sample = source([channel('K', rows)], 'serial')
    assert.deepEqual(choices(sample, 'temperature'), [])
    assert.equal(summarize(sample, 0, 'temperature'), null)
  }
  assert.equal(summarize(source([channel('K', [{...valid, sequence:1}])]), 0, 'temperature'), null)
  assert.equal(summarize(source([channel('K', [{...valid, receivedMs:1}])], 'text'), 0, 'temperature'), null)
  const limits = [{...valid, line:0x7fffffff, time:-Number.MAX_SAFE_INTEGER, sequence:0xffffffff}]
  assert.ok(summarize(source([channel('K', limits)], 'text'), 0, 'temperature'))
})

test('单点和孤立段可见，等量读数居中，横轴沿记录顺序均匀分布', () => {
  const single = read(points([22]))
  const dots = commands(single.path)
  assert.deepEqual(dots.map(d => d.op), ['M','L'])
  assert.ok(dots[1].x > dots[0].x && dots[0].y === dots[1].y)
  assert.equal((dots[1].x + dots[0].x) / 2, 120)
  const flat = read(points([1,1,1], [0,1,100]))
  assert.deepEqual(commands(flat.path).map(d => [d.x,d.y]), [[3,32],[120,32],[237,32]])
  const separate = read(points([2,8,4], [15,0,0]))
  assert.deepEqual([separate.count,separate.min,separate.max,separate.last,separate.segments], [3,2,8,4,3])
  assert.deepEqual(commands(separate.path).map(d => d.op), ['M','L','M','L','M','L'])
})

test('段数遵循质量分析，三倍边界、切点、非相邻重复和末行倒序不伪造连接', () => {
  for (const [times, expected] of [
    [[0,1,2,3,100],1], [[0,1,2,3,4,7],1], [[0,1,2,3,4,7.01],2],
    [[0,.1,.2,.3,.4,.5,.8],1], [[0,10,20,5,10,15],3], [[0,1,2,2,-1],3]
  ] as const) {
    const summary = read(points(times.map((_, i) => i), times))
    assert.equal(summary.segments, expected)
    assert.equal(commands(summary.path).filter(p => p.op === 'M').length, expected)
    assert.equal(summary.last, times.length - 1)
  }
  const sample = decodeSourceFile(JSON.stringify({
    format:'relayio', version:1, kind:'serial', origin:'demo', channels:[{unit:'lx', points:[
      [0,10,1,1,0xffffffff,0], [1,30,2,0,0,3], [2,80,5,1,1,2],
      [3,50,8,0,3,8], [4,40,9,0,4,10], [2.5,0,12,0,5,11]
    ]}]
  }))
  const summary = summarize(sample, 0, 'illuminance')!
  assert.deepEqual([summary.segments,summary.count,summary.last,summary.mean], [4,6,0,35])
  assert.deepEqual(commands(summary.path).map(p => p.op), ['M','L','M','L','M','L','M','L'])
})

test('补偿求和抵抗抵消误差、同号溢出、极小跨度和异号极大跨度', () => {
  const hi = Number.MAX_VALUE, tiny = Number.MIN_VALUE
  for (const [values, mean] of [
    [[1e16,1,-1e16],1/3], [[hi,hi,-hi,-hi,5],1], [[hi,-hi,1],1/3],
    [[hi,hi,hi],hi], [[hi,hi,0,0],hi/2], [[tiny,tiny,tiny],tiny],
    [[-tiny,tiny],0], [[tiny,tiny*3],tiny*2], [[-hi,0,hi],0],
    [[1,1+Number.EPSILON],1], [[hi,-hi,tiny*3],tiny], [[hi,hi,tiny*5,-hi,-hi],tiny],
    [[1e280,1,1e80,-1e280,-1e80],.2], [[hi,1,1e80,-hi,-1e80],.2]
  ] as const) {
    const summary = read(points(values))
    assert.equal(summary.mean, mean)
    assert.equal(summary.min, Math.min(...values))
    assert.equal(summary.max, Math.max(...values))
    assert.equal(summary.last, values[values.length - 1])
    const trace = commands(summary.path)
    if (summary.min !== summary.max) {
      assert.equal(Math.min(...trace.map(p => p.y)), 3)
      assert.equal(Math.max(...trace.map(p => p.y)), 61)
    }
  }
})

test('密集数据保留极值，列间独立，列内不同段只保留分离标记', () => {
  const rows = points(Array.from({length:470}, (_, i) => i % 2 ? 9 : 1))
  rows[1] = {...rows[1], cut:true}
  const summary = read(rows)
  assert.deepEqual([summary.count,summary.min,summary.max,summary.mean,summary.segments], [470,1,9,5,2])
  const trace = commands(summary.path)
  assert.equal(trace.length, 236 * 2)
  assert.deepEqual(trace.slice(0,6).map(p => [p.op,p.x,p.y]), [
    ['M',2.6,3],['L',3.4,3],['M',2.6,61],['L',3.4,61],['M',4,3],['L',4,61]
  ])
  const isolated = read(rows.map(p => ({...p, cut:true})))
  assert.equal(isolated.segments, rows.length)
  const marks = commands(isolated.path)
  assert.equal(marks.length, 235 * 4)
  for (let i = 1; i < marks.length; i += 2) {
    assert.equal(marks[i-1].y, marks[i].y)
    assert.ok(marks[i-1].x < marks[i].x)
  }
})

test('六位有效数字，单位分开展示，极值和无效数字可读', () => {
  assert.equal(formatReading(-0), '0')
  assert.equal(formatReading(.1 + .2), '0.3')
  assert.equal(formatReading(23.456789), '23.4568')
  assert.equal(formatReading(100), '100')
  assert.equal(formatReading(1e6), '1e+6')
  assert.equal(formatReading(-.000012), '-1.2e-5')
  assert.equal(formatReading(Number.MIN_VALUE), '5e-324')
  assert.equal(formatReading(Number.MAX_VALUE), '1.79769e+308')
  for (const n of [Infinity,-Infinity,NaN,null,'1']) assert.equal(formatReading(n as number), '—')
})

test('256 通道和 30 万点均为整份快照的上限，超限拒绝，最大输入仍统计所有点', () => {
  const channels = Array.from({length:256}, () => channel('C'))
  assert.equal(choices(source(channels), 'temperature').length, 256)
  assert.deepEqual(choices(source([...channels, channel('V')]), 'temperature'), [])
  const count = 300_000
  const rows = Array.from({length:count}, (_, i): SourcePoint =>
    ({line:i+1, time:i, value:i % 2 ? 30 : 10}))
  const sample = source([channel('°C', rows)])
  assert.deepEqual(choices(sample, 'temperature'), [0])
  const result = summarize(sample, 0, 'temperature')!
  assert.deepEqual([result.count,result.last,result.mean,result.min,result.max,result.segments],
    [count,30,20,10,30,1])
  assert.equal(commands(result.path).length, 235 * 2)
  const exceeded = source([channel('V', points([0])), ...sample.channels])
  assert.deepEqual(choices(exceeded, 'temperature'), [])
  assert.equal(summarize(exceeded, 1, 'temperature'), null)
  assert.equal(summarize(source([channel('K', new Array(count+1))]), 0, 'temperature'), null)
})
