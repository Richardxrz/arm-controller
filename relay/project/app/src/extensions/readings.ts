import {quantityForUnit} from '../coop/clock.ts'
import {analyzeQuality} from '../io/quality.ts'
import type {SourceChannel, SourcePoint, SourceSnapshot} from '../io/sourceData.ts'
import {sourceFileLimits} from '../io/sourceFile.ts'
import type {Quantity, Statistic} from './manifest.ts'

export type Reading = Readonly<Record<Statistic, number> & {
  unit: string
  count: number
  segments: number
  path: string
}>

// 对整份快照先核对离线状态和容量。只访问数值字段，不读取来源、通道名或原始文本。
function offline(source: SourceSnapshot, quantity: Quantity) {
  if (!source || (source.origin !== 'snapshot' && source.origin !== 'demo') ||
      (source.kind !== 'text' && source.kind !== 'log' && source.kind !== 'serial') ||
      (quantity !== 'temperature' && quantity !== 'humidity' && quantity !== 'illuminance') ||
      !Array.isArray(source.channels) || !source.channels.length ||
      source.channels.length > sourceFileLimits.channels) return false
  let count = 0
  for (const ch of source.channels) {
    if (!ch || ch.current !== null || !Array.isArray(ch.points) ||
        (count += ch.points.length) > sourceFileLimits.points) return false
  }
  return true
}

const clock = (v: number) => Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER

function eligible(ch: SourceChannel, kind: SourceSnapshot['kind'], quantity: Quantity) {
  if (!ch.points.length || quantityForUnit(ch.unit) !== quantity) return false
  let line = 0
  for (const p of ch.points) {
    if (!p || !Number.isInteger(p.line) || p.line <= line || p.line > 0x7fffffff ||
        !clock(p.time) || !Number.isFinite(p.value) ||
        (p.cut !== undefined && typeof p.cut !== 'boolean') ||
        (p.sequence !== undefined && (kind === 'log' || !Number.isInteger(p.sequence) ||
          p.sequence < 0 || p.sequence > 0xffffffff)) ||
        (p.receivedMs !== undefined && (kind !== 'serial' || !clock(p.receivedMs)))) return false
    line = p.line
  }
  return true
}

/** 仅列出原始下标。相同单位可能对应不同通道，交由使用者确认。 */
export function choices(source: SourceSnapshot, quantity: Quantity): readonly number[] {
  if (!offline(source, quantity)) return []
  const result: number[] = []
  for (let i = 0; i < source.channels.length; i++) {
    if (eligible(source.channels[i], source.kind, quantity)) result.push(i)
  }
  return Object.freeze(result)
}

// 可能溢出时先按二的幂缩小。每次相加把被舍去的低位单独保留，避免不同量级的
// 补偿量再次相互淹没。部分和按绝对值从小到大排列，通常只保留一两项。
function average(points: readonly SourcePoint[], low: number, high: number) {
  if (low === high) return low
  const count = points.length
  const scale = Math.max(Math.abs(low), Math.abs(high)) > Number.MAX_VALUE / (2 * count)
    ? 2 ** Math.ceil(Math.log2(2 * count)) : 1
  const parts: number[] = []
  let used = 0, tiny = 0
  for (const p of points) {
    let x = p.value / scale, kept = 0
    // 次正规数缩小后可能丢失末位，这些余量按原尺度保存。
    if (scale !== 1) tiny += p.value - x * scale
    for (let j = 0; j < used; j++) {
      let y = parts[j]
      if (Math.abs(x) < Math.abs(y)) {
        const swap = x
        x = y
        y = swap
      }
      const sum = x + y
      const lost = y - (sum - x)
      if (lost) parts[kept++] = lost
      x = sum
    }
    parts[kept] = x
    used = kept + 1
  }
  let total = 0
  for (let j = 0; j < used; j++) total += parts[j]
  const mean = tiny && Math.abs(total) <= Number.MAX_VALUE / scale
    ? (total * scale + tiny) / count : total / (count / scale)
  return Math.max(low, Math.min(high, mean))
}

// 坐标先按十分之一像素取整，保证短横线可见，且不生成指数或任意文本。
// 235 列，每列至多 4 个 M/L 指令，每条最长 11 字符。横坐标只取记录顺序。
const columns = 235
const mark = (x: number, y: number) => `M${(x-4)/10} ${y}L${(x+4)/10} ${y}`

function chart(points: readonly SourcePoint[], starts: Uint8Array, low: number, high: number) {
  const n = points.length
  // 异号极值相减可能溢出。先缩小两端，再计算比例。极小的跨度则保留原值。
  const scale = Number.isFinite(high - low) ? 1 : 2
  const bottom = low / scale
  const span = high / scale - bottom
  const y = (v: number) => span ? (610 - Math.round(580 * ((v / scale - bottom) / span))) / 10 : 32
  let path = ''
  if (n <= columns) {
    for (let i = 0; i < n; i++) {
      const x = n === 1 ? 1200 : 30 + Math.round(2340 * i / (n - 1))
      const row = y(points[i].value)
      const isolated = starts[i] && (i === n - 1 || starts[i+1])
      path += isolated ? mark(x, row) : `${starts[i] ? 'M' : 'L'}${x/10} ${row}`
    }
    return path
  }

  // 每列独立取极值。列内出现断点时只画两端的短标记，不制造跨段连线。
  for (let col = 0, i = 0; col < columns; col++) {
    const end = Math.floor((col + 1) * n / columns)
    const x = 30 + col * 10
    let min = points[i].value, max = min, split = false
    for (i++; i < end; i++) {
      min = Math.min(min, points[i].value)
      max = Math.max(max, points[i].value)
      if (starts[i]) split = true
    }
    const top = y(max), base = y(min)
    if (top === base) path += mark(x, top)
    else if (split) path += mark(x, top) + mark(x, base)
    else path += `M${x/10} ${top}L${x/10} ${base}`
  }
  return path
}

export function summarize(source: SourceSnapshot, index: number, quantity: Quantity): Reading | null {
  if (!Number.isInteger(index) || index < 0 || !offline(source, quantity) ||
      index >= source.channels.length) return null
  const channel = source.channels[index]
  if (!eligible(channel, source.kind, quantity)) return null
  const points = channel.points
  const starts = new Uint8Array(points.length)
  const {valid, low, high, segments} = analyzeQuality(points, i => { starts[i] = 1 })
  if (valid !== points.length || low === null || high === null) return null
  return Object.freeze({
    unit: channel.unit, count: valid, min: low, max: high, mean: average(points, low, high),
    last: points[valid - 1].value, segments, path: chart(points, starts, low, high)
  })
}

/** 只格式化数字。单位由调用方独立显示。 */
export function formatReading(n: number): string {
  if (!Number.isFinite(n)) return '—'
  if (!n) return '0'
  const value = Number(n.toPrecision(6))
  const magnitude = Math.abs(value)
  return magnitude >= 1e6 || magnitude < 1e-3 ? value.toExponential() : String(value)
}
