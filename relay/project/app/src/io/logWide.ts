export const timeUnits = ['ms', 's', 'us'] as const
export type TimeUnit = typeof timeUnits[number]
export const timeLabel = (unit: TimeUnit) => unit === 'us' ? 'µs' : unit

export type PreviewRow = Readonly<{line: number; cells: readonly string[]}>
export type LogTable = Readonly<{
  file: string; text: string; separator: ',' | '\t'; standard: boolean
  header: readonly string[]; headerLine: number; samples: readonly PreviewRow[]
}>
export type Column = {selected: boolean; name: string; unit: string}
export type Match = {
  time: number; scale: TimeUnit | ''; source: number; fixed: string; clock: number
  columns: Column[]
}

const numberPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i
export const validNumeric = (raw: string) => numberPattern.test(raw) && Number.isFinite(Number(raw)) &&
  (Number(raw) !== 0 || !/[1-9]/.test(raw.split(/e/i)[0]))

function splitHeader(label: string) {
  const parts = /^(.+?)\s*(?:\[([^\]]+)\]|\(([^)]+)\)|（([^）]+)）)$/.exec(label)
  return parts ? {name: parts[1].trim(), unit: (parts[2] || parts[3] || parts[4]).trim()} :
    {name: label, unit: ''}
}
const normalized = (s: string) => s.toLowerCase().trim().replace(/[\s_-]+/g, '').replace(/[μµ]/g, 'u')
const stamp = /^(?:time(?:stamp)?|t|elapsed|时间戳?|采样时间|时刻|记录时刻|采样时刻)(milliseconds?|microseconds?|seconds?|ms|us|s|微秒|毫秒|秒)?$/
export function headerTimeUnit(label: string): TimeUnit | '' {
  const {unit, name} = splitHeader(label)
  const hint = normalized(unit || stamp.exec(normalized(name))?.[1] || '')
  if (/^(?:us|微秒|microseconds?)$/.test(hint)) return 'us'
  if (/^(?:ms|毫秒|milliseconds?)$/.test(hint)) return 'ms'
  return /^(?:s|秒|seconds?)$/.test(hint) ? 's' : ''
}

export const candidates = (table: LogTable, i: number) =>
  table.samples.length > 0 && table.samples.every(sample => validNumeric(sample.cells[i]))

export function suggestMatch(table: LogTable): Match {
  const labels = table.header.map(h => normalized(splitHeader(h).name))
  const marked = labels.findIndex((label,i) => stamp.test(label) && !!headerTimeUnit(table.header[i]))
  const time = marked >= 0 ? marked : labels.findIndex(label => stamp.test(label))
  const source = labels.findIndex(label => /^(source|sourceid|device|deviceid|sensor|sensorid|station|来源|源|站点|设备|节点|设备编号|传感器)$/.test(label))
  const clock = labels.findIndex(label => /^(clock|clockid|时钟|时钟标识|时钟域)$/.test(label))
  return {
    time, scale: time >= 0 ? headerTimeUnit(table.header[time]) : '', source, clock,
    fixed: table.file.replace(/\.(?:csv|tsv)$/i, '').slice(0,64) || '本地文件',
    columns: table.header.map((label, i) => ({
      selected: ![time, source, clock].includes(i) && candidates(table,i),
      ...splitHeader(label)
    }))
  }
}

export function channelsOf(match: Match) {
  return match.columns.flatMap((c,i) =>
    ![match.time, match.source, match.clock].includes(i) && c.selected ? [{...c, index:i}] : [])
}

export function matchIssue(match: Match, count: number): string {
  if (!Number.isInteger(match.time) || match.time < 0 || match.time >= count) return '请选择时间列。'
  if (!match.scale || !timeUnits.includes(match.scale)) return '请确认时间单位，避免错误换算。'
  if (match.columns.length !== count || [match.source,match.clock].some(i=>!Number.isInteger(i)||i< -1||i>=count))
    return '匹配方案与当前表头不一致。'
  const assigned = [match.time,match.source,match.clock].filter(i=>i>=0)
  if (assigned.length !== new Set(assigned).size) return '时间、来源和时钟需要各自独立的列。'
  if (match.source < 0 && !match.fixed.trim()) return '请为这份文件填写来源名称。'
  const channels = channelsOf(match)
  if (!channels.length) return '请至少选择一个数值通道。'
  const names = new Set<string>()
  for (const c of channels) {
    if (!c.name.trim()) return '第 ' + (c.index + 1) + ' 列需要通道名。'
    if (names.has(c.name.trim())) return '通道名重复。请修改名称或取消勾选重名列。'
    names.add(c.name.trim())
  }
  if (channels.some(c=>c.name.length>64 || c.unit.length>24) || (match.source<0 && match.fixed.length>64))
    return '名称限 64 个字符，单位限 24 个字符。'
  if ([match.source<0 ? match.fixed : '', ...channels.flatMap(c=>[c.name,c.unit])].some(s=>/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s)))
    return '名称和单位不能包含控制字符。'
  return ''
}

// Parse digits before any Number conversion. Absolute epoch microseconds may
// exceed 2^53 and still differ by one tick. Use exact integer nanoseconds.
export function nanoseconds(raw: string, unit: TimeUnit): bigint {
  if (raw.length > 64 || !numberPattern.test(raw) || raw.startsWith('-'))
    throw new Error('时间需为非负十进制数。')
  const [mantissa, exponent='0'] = raw.split(/e/i)
  const [integer, fraction=''] = mantissa.split('.')
  const shift = ({s:9, ms:6, us:3}[unit] + Number(exponent)) - fraction.length
  if (shift > 40 || shift < -64) throw new Error('时间数量级超出范围。')
  const digits = BigInt(integer + fraction)
  if (shift >= 0) return digits * 10n ** BigInt(shift)
  const divisor = 10n ** BigInt(-shift)
  if (digits % divisor !== 0n) throw new Error('时间精度超过 1 纳秒，请先调整时间单位或小数位。')
  return digits / divisor
}

export function relativeMs(now: bigint, origin: bigint) {
  const delta = now - origin
  const whole = Number(delta / 1_000_000n)
  const ms = whole + Number(delta % 1_000_000n)/1e6
  if (!Number.isSafeInteger(whole) || BigInt(Math.trunc(ms))*1_000_000n +
      BigInt(Math.round((ms - Math.trunc(ms))*1e6)) !== delta)
    throw new Error('时间跨度过大，无法保留纳秒精度。请分段导入。')
  return ms
}

export function weatherExample() {
  return new File([[
    '时间戳[µs],站点,温度[°C],相对湿度[%],光照[lx]',
    '18934560000000001,温室 A,22.8,55.1,810',
    '18934560000500001,温室 A,23.0,54.8,825',
    '18934560001000001,温室 A,23.3,55.0,849',
    '18934560001500001,温室 A,23.1,55.2,861',
    '18934560002000001,温室 A,23.6,54.5,885',
    '18934560002500001,温室 A,23.9,54.0,880',
    '18934560003000001,温室 A,23.7,54.1,917',
    '18934560003500001,温室 A,24.1,53.6,932'
  ].join('\n')], '环境读数示例.csv', {type:'text/csv'})
}
