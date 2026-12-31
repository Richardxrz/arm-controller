import type {LogPoint} from './logCsv.ts'

export type QualityFlag = '重复时刻' | '时间倒序' | '长间隔' | '来源切点'
export const formatLogNumber = (n: number) => String(Number(n.toPrecision(6)))

// All decisions about order and continuity use one channel in file order.
// The time index is only for locating the nearest sample with the pointer.
export function inspectSeries(points: readonly (LogPoint & {cut?:boolean})[]) {
  if (!points.length) throw new Error('通道中没有记录。')
  const seen = new Set<number>()
  const positive: number[] = []
  const flags = new Map<number, QualityFlag[]>()
  let duplicates = 0, reversals = 0, longGaps = 0
  let low = Infinity, high = -Infinity, start = Infinity, end = -Infinity
  function mark(i: number, flag: QualityFlag) {
    const list = flags.get(i)
    if (list) list.push(flag)
    else flags.set(i, [flag])
  }
  points.forEach(({time, value}, i) => {
    start = Math.min(start, time)
    end = Math.max(end, time)
    low = Math.min(low, value)
    high = Math.max(high, value)
    if (seen.has(time)) { duplicates++; mark(i, '重复时刻') }
    seen.add(time)
    if (points[i].cut) mark(i, '来源切点')
    if (!i) return
    const delta = time - points[i-1].time
    if (delta < 0) { reversals++; mark(i, '时间倒序') }
    if (delta > 0 && !points[i].cut) positive.push(delta)
  })
  positive.sort((a, b) => a - b)
  const middle = positive.length >> 1
  const median = !positive.length ? null : positive.length % 2 ? positive[middle] :
    (positive[middle-1] + positive[middle]) / 2
  const threshold = median !== null && positive.length >= 5 ? median * 3 : null
  if (threshold !== null) {
    for (let i = 1; i < points.length; i++) {
      const now = points[i].time, before = points[i-1].time
      // Decimal timestamps can differ by a few ulps at the exact boundary.
      const rounding = Number.isInteger(now) && Number.isInteger(before) && Number.isInteger(threshold)
        ? 0 : 4 * Number.EPSILON * Math.max(Math.abs(now), Math.abs(before), threshold)
      if (now - before > threshold + rounding) {
        longGaps++
        mark(i, '长间隔')
      }
    }
  }
  const warnings = [...flags.keys()].sort((a, b) => a - b)
  const byTime = points.map((_, i) => i)
  if (reversals) byTime.sort((a,b) => points[a].time - points[b].time)
  function nearest(fraction: number) {
    const target = start + Math.min(1, Math.max(0, fraction)) * (end - start)
    let a = 0, b = byTime.length - 1
    while (a < b) {
      const mid = (a+b) >> 1
      if (points[byTime[mid]].time < target) a = mid + 1
      else b = mid
    }
    if (a && target - points[byTime[a-1]].time <= points[byTime[a]].time - target) a--
    return byTime[a]
  }
  const x = (time: number) => end === start ? .5 : (time - start) / (end - start)
  const y = (v: number) => {
    if (low === high) return .5
    // Keep even opposite-signed finite extremes in range.
    if (!Number.isFinite(high - low)) return (high/2 - v/2) / (high/2 - low/2)
    return (high - v) / (high - low)
  }
  return {
    low, high, start, end, duplicates, reversals, longGaps, median, threshold,
    warnings, flags, nearest, x, y, ...makePlot(points, x, y, flags)
  }
}

// Bound SVG complexity independently of input length. For dense series draw
// each occupied time column's min/max, with no interpolation across columns.
function makePlot(points: readonly (LogPoint & {cut?:boolean})[], x: (v: number) => number, y: (v: number) => number,
  flags: ReadonlyMap<number, QualityFlag[]>) {
  const width = 720, height = 150
  const dense = points.length > width * 2
  const path: string[] = []
  if (dense) {
    const min = new Float64Array(width+1).fill(Infinity)
    const max = new Float64Array(width+1).fill(-Infinity)
    for (const p of points) {
      const i = Math.round(x(p.time) * width)
      const v = y(p.value) * height
      if (v < min[i]) min[i] = v
      if (v > max[i]) max[i] = v
    }
    for (let i = 0; i <= width; i++) {
      if (min[i] !== Infinity) path.push('M' + i + ' ' + min[i].toFixed(2) + 'V' + max[i].toFixed(2))
    }
  } else {
    points.forEach((p, i) => {
      const xy = (x(p.time) * width).toFixed(2) + ' ' + (y(p.value) * height).toFixed(2)
      // Round line caps make single observations visible even at a discontinuity.
      path.push(!i || p.cut || flags.has(i) ? 'M' + xy + 'h0' : 'L' + xy)
    })
  }
  return {path: path.join(''), dense}
}
