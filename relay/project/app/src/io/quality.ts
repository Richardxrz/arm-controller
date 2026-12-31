import type {SourcePoint, SourceSnapshot} from './sourceData.ts'

export type IntervalQuality = Readonly<{
  count: number
  medianMs: number | null
  p95Ms: number | null
  jitterMs: number | null
}>

export type QualityIssue = Readonly<{
  index: number
  line: number
  time: number | null
  deltaMs: number | null
  flags: readonly string[]
}>

export type ChannelQuality = Readonly<{
  count: number
  valid: number
  low: number | null
  high: number | null
  duplicates: number
  reversals: number
  longGaps: number
  cuts: number
  thresholdMs: number | null
  segments: number
  longestMs: number | null
  interval: IntervalQuality
  sequence: Readonly<{
    present: number
    coverage: number
    jumps: number
    skipped: number
    wraps: number
    repeats: number
    resets: number
  }> | null
  reception: (IntervalQuality & Readonly<{
    present: number
    simultaneous: number
    reversals: number
  }>) | null
  issueCount: number
  issues: readonly QualityIssue[]
}>

const issueLimit = 64
const finite = (x?: number): x is number => Number.isFinite(x)
const uint32 = (n?: number): n is number => n !== undefined && Number.isInteger(n) && n >= 0 && n <= 0xffffffff

// 仅用于已排序的非负有限间隔。普通值先相加，避免极小差值除二时下溢。
function median(sorted: Float64Array) {
  const i = sorted.length >>> 1
  if (sorted.length % 2) return sorted[i]
  const sum = sorted[i-1] + sorted[i]
  return finite(sum) ? sum / 2 : sorted[i-1] + (sorted[i] - sorted[i-1]) / 2
}

// 输入已排序。P95 取最近秩，抖动取绝对偏差中位数 MAD。仅修改分析专用的临时数组。
function summarize(samples: Float64Array): IntervalQuality {
  const count = samples.length
  if (!count) return {count, medianMs:null, p95Ms:null, jitterMs:null}
  const medianMs = median(samples)
  const p95Ms = samples[Math.ceil(count * 95 / 100) - 1]
  for (let i = 0; i < count; i++) samples[i] = Math.abs(samples[i] - medianMs)
  return {count, medianMs, p95Ms, jitterMs:median(samples.sort())}
}

// 沿用日志图的三倍中位数和小数舍入容差。基线仅使用未被切断的正间隔。
function isLong(now: number, before: number, threshold: number) {
  const rounding = Number.isInteger(now) && Number.isInteger(before) && Number.isInteger(threshold)
    ? 0 : 4 * Number.EPSILON * Math.max(Math.abs(now), Math.abs(before), threshold)
  return now - before > threshold + rounding
}

/** 每次处理单个通道。原顺序、物理行号、来源时钟和本机接收时钟各自保留。 */
export function analyzeQuality(points: readonly SourcePoint[], startSegment?: (i:number)=>void): ChannelQuality {
  const count = points.length
  const hasSequence = points.some(p => p.sequence !== undefined)
  const hasReception = points.some(p => p.receivedMs !== undefined)
  const seq = hasSequence ? {present:0, coverage:0, jumps:0, skipped:0, wraps:0, repeats:0, resets:0} : null
  const rx = hasReception ? {present:0, simultaneous:0, reversals:0} : null
  const received = new Float64Array(rx ? count : 0)
  const gaps = new Float64Array(count)
  const duplicate = new Uint8Array(count)
  const eligible = new Uint8Array(count)
  let candidates = 0

  // 顺序数据只需与前一项比较。发生回退或出现非法时刻时才需要全通道去重。
  const unordered = points.some((p, i) => !finite(p.time) || i > 0 && p.time < points[i-1].time)
  const seen = unordered ? new Set<number>() : null
  for (let i = 0; i < count; i++) {
    const b = points[i], a = points[i-1]
    if (!finite(b.time)) continue
    if (seen ? seen.has(b.time) : i && b.time === a.time) duplicate[i] = 1
    seen?.add(b.time)
    if (!i || b.cut || duplicate[i] || !finite(a.time) || !finite(b.value) || !finite(a.value)) continue
    const dt = b.time - a.time
    if (!finite(dt) || dt <= 0) continue
    if (seq && (!uint32(a.sequence) || !uint32(b.sequence) || ((b.sequence - a.sequence) >>> 0) !== 1)) continue
    eligible[i] = 1
    gaps[candidates++] = dt
  }
  const baseline = gaps.subarray(0, candidates).sort()
  const threshold = candidates >= 5 ? median(baseline) * 3 : null
  const thresholdMs = threshold !== null && finite(threshold) ? threshold : null
  // 绝大多数通道可直接复用基线顺序。存在待排除的长间隔时才重新收集和排序。
  const filterGaps = thresholdMs !== null && baseline[candidates-1] > thresholdMs

  let valid = 0, low = Infinity, high = -Infinity
  let duplicates = 0, reversals = 0, longGaps = 0, cuts = 0
  let intervals = 0, arrivals = 0, start = 0, longest = 0
  let issueCount = 0, flags: string[] = []
  const issues: QualityIssue[] = []
  for (let i = 0; i < count; i++) {
    const b = points[i], a = points[i-1]
    const time = finite(b.time) ? b.time : null
    const delta = i && time !== null && finite(a.time) ? time - a.time : NaN
    const deltaMs = finite(delta) ? delta : null
    const long = thresholdMs !== null && deltaMs !== null && isLong(b.time, a.time, thresholdMs)
    const connected = !!eligible[i] && !long
    if (time === null) flags.push('时间无效')
    if (!finite(b.value)) flags.push('读数无效')
    if (i && time !== null && finite(a.time) && deltaMs === null) flags.push('时间差超出范围')
    if (duplicate[i]) { duplicates++; flags.push('重复时刻') }
    if (deltaMs !== null && deltaMs < 0) { reversals++; flags.push('时间倒序') }
    if (long) { longGaps++; flags.push('长间隔') }
    if (b.cut) { cuts++; flags.push('来源切点') }

    if (time !== null && finite(b.value)) {
      valid++
      low = Math.min(low, b.value)
      high = Math.max(high, b.value)
      if (connected) {
        if (filterGaps) gaps[intervals] = delta
        intervals++
        longest = Math.max(longest, time - start)
      } else {
        start = time
        startSegment?.(i)
      }
    }

    // 序号描述相邻原始记录，即使来源同时标了切点也保留跳号证据。
    // 自然回绕一步不切段。跳过的计数值不说明链路丢包或设备状态。
    if (seq) {
      if (!uint32(b.sequence)) flags.push(b.sequence === undefined ? '序号缺失' : '序号无效')
      else {
        seq.present++
        if (deltaMs !== null && uint32(a.sequence)) {
          const step = (b.sequence - a.sequence) >>> 0
          if (step === 0) { seq.repeats++; flags.push('序号重复') }
          else if (step >= 0x80000000 || deltaMs < 0 && step !== 1) {
            seq.resets++
            flags.push('序号回退或重置')
          } else {
            if (b.sequence < a.sequence) seq.wraps++
            if (step > 1) {
              seq.jumps++
              seq.skipped += step - 1
              flags.push('序号跳过 ' + (step - 1) + ' 个')
            }
          }
        }
      }
    }

    // 同批到达的多行可共享接收时间，0 ms 也计入分布。两种时钟从不相减。
    if (rx) {
      if (!finite(b.receivedMs)) flags.push(b.receivedMs === undefined ? '接收时刻缺失' : '接收时刻无效')
      else {
        rx.present++
        if (connected && finite(a.receivedMs)) {
          const gap = b.receivedMs - a.receivedMs
          if (!finite(gap)) flags.push('接收间隔超出范围')
          else if (gap < 0) { rx.reversals++; flags.push('接收时刻倒序') }
          else {
            if (gap === 0) rx.simultaneous++
            received[arrivals++] = gap
          }
        }
      }
    }
    if (flags.length) {
      issues[issueCount++ % issueLimit] = {index:i, line:b.line, time, deltaMs, flags}
      flags = []
    }
  }

  if (seq) seq.coverage = seq.present / count
  const first = issueCount % issueLimit
  return {
    count, valid, low:valid ? low : null, high:valid ? high : null,
    duplicates, reversals, longGaps, cuts, thresholdMs,
    segments:valid - intervals, longestMs:intervals && finite(longest) ? longest : null,
    interval:summarize(filterGaps ? gaps.subarray(0, intervals).sort() : baseline), sequence:seq,
    reception:rx ? {...rx, ...summarize(received.subarray(0, arrivals).sort())} : null,
    issueCount, issues:issueCount > issueLimit ? issues.slice(first).concat(issues.slice(0, first)) : issues
  }
}

/** 一项对应原快照中同位置的通道，不合并同名通道或相同时钟。 */
export function sourceQuality(source: SourceSnapshot): ChannelQuality[] {
  return source.channels.map(channel => analyzeQuality(channel.points))
}
