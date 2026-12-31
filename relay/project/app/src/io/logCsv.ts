export const logLimits = {files: 8, bytes: 12 * 1024 * 1024, rows: 150_000, sources: 64, channels: 256} as const
export const logHeader = 'time_ms,source,channel,value,unit'
export type LogPoint = Readonly<{time: number; value: number; line: number}>
export type LogTrack = Readonly<{name: string; unit: string; points: readonly LogPoint[]}>
export type LogSource = Readonly<{
  name: string; file: string; fileNumber: number; clock: string; tracks: readonly LogTrack[]
}>
export type LogBook = Readonly<{sources: readonly LogSource[]; files: number; rows: number; channels: number}>

type Track = {name: string; unit: string; points: LogPoint[]}
type Source = {name: string; file: string; fileNumber: number; clock: string; tracks: Track[]}
type Book = {sources: Source[]; files: number; rows: number; channels: number}
type LocalCsv = Pick<File, 'name' | 'size' | 'arrayBuffer'>
const empty = (): Book => ({sources: [], files: 0, rows: 0, channels: 0})

// The log format is one record per physical line. This also keeps error locations
// and selected-sample line numbers meaningful for editors.
function fields(line: string): string[] {
  if (!line.includes('"')) return line.split(',').map(s => s.trim())
  const parts: string[] = []
  let start = 0
  do {
    let value = ''
    if (line[start] === '"') {
      start++
      while (true) {
        const end = line.indexOf('"', start)
        if (end < 0) throw new Error('引号未闭合。每条记录须独占一行。')
        value += line.slice(start, end)
        start = end + 1
        if (line[start] !== '"') break
        value += '"'
        start++
      }
      if (start < line.length && line[start] !== ',') throw new Error('引号后应使用逗号分隔。')
    } else {
      let end = line.indexOf(',', start)
      if (end < 0) end = line.length
      value = line.slice(start, end)
      if (value.includes('"')) throw new Error('含引号的字段需要完整引用。')
      start = end
    }
    parts.push(value.trim())
    start++
  } while (start <= line.length)
  return parts
}

function numeric(raw: string, name: string) {
  const n = Number(raw)
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) || !Number.isFinite(n) ||
      (n === 0 && /[1-9]/.test(raw.split(/e/i)[0]))) throw new Error(name + '需要有效的十进制数。')
  return n
}

function* append(book: Book, file: string, text: string) {
  // Each file has its own namespace. Equal display names never merge clocks.
  const sources = new Map<string, Source>()
  const tracks = new Map<string, Track>()
  const fileNumber = ++book.files
  let lineNumber = 0, columns = 0, start = 0, lastYield = 0, rowsAtYield = book.rows
  try {
    while (start < text.length) {
      if (book.rows - rowsAtYield >= 4096 || start - lastYield >= 128 * 1024) {
        lastYield = start
        rowsAtYield = book.rows
        yield
      }
      lineNumber++
      let end = text.indexOf('\n', start)
      if (end < 0) end = text.length
      if (end - start > 1024) throw new Error('单行不能超过 1024 个字符。')
      const line = text.slice(start, end).replace(/\r$/, '')
      start = end + 1
      if (!line.trim()) continue
      if (/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(line)) throw new Error('包含无效控制字符。')
      const row = fields(line)
      if (!columns) {
        const header = row.join(',')
        if ((row.length !== 5 || header !== logHeader) && (row.length !== 6 || header !== logHeader + ',clock_id'))
          throw new Error('表头应为 ' + logHeader + '，末尾可加 clock_id。')
        columns = row.length
        continue
      }
      if (row.length !== columns) throw new Error('列数与表头不一致。')
      if (++book.rows > logLimits.rows) throw new Error('合计最多 150,000 条记录。')
      const [stamp, name, channel, raw, unit, clock = ''] = row
      if (!name || !channel) throw new Error('来源和通道名称不能为空。')
      if (Math.max(name.length, channel.length, clock.length) > 64 || unit.length > 24)
        throw new Error('名称和时钟标识限 64 个字符，单位限 24 个字符。')
      const time = numeric(stamp, '时间')
      if (time < 0 || time > Number.MAX_SAFE_INTEGER) throw new Error('毫秒数需非负且在安全数值范围内。')
      const value = numeric(raw, '读数')
      // NUL is excluded above. It cannot be confused with user-provided text.
      const sourceId = name + '\0' + clock
      let source = sources.get(sourceId)
      if (!source) {
        if (book.sources.length >= logLimits.sources) throw new Error('合计最多 64 个来源和时钟组合。')
        source = {name, clock, file, fileNumber, tracks: []}
        sources.set(sourceId, source)
        book.sources.push(source)
      }
      const trackId = sourceId + '\0' + channel
      let track = tracks.get(trackId)
      if (!track) {
        if (++book.channels > logLimits.channels) throw new Error('合计最多 256 个通道。')
        track = {name: channel, unit, points: []}
        tracks.set(trackId, track)
        source.tracks.push(track)
      }
      if (unit !== track.unit) throw new Error('同一通道的单位需保持一致。')
      track.points.push({time, value, line: lineNumber})
    }
    if (!sources.size) throw new Error('文件没有数据记录。')
  } catch (error) {
    throw new Error(file + ' · 第 ' + Math.max(1, lineNumber) + ' 行 · ' + (error as Error).message)
  }
}

export async function readLogFiles(files: readonly LocalCsv[], signal?: AbortSignal): Promise<LogBook> {
  if (!files.length || files.length > logLimits.files) throw new Error('一次请选择 1 到 8 个 CSV 文件。')
  if (files.some(f => !/\.csv$/i.test(f.name))) throw new Error('仅支持 .csv 文件。')
  if (files.reduce((total, f) => total + f.size, 0) > logLimits.bytes) throw new Error('所选文件合计不能超过 12 MiB。')
  const book = empty()
  for (const file of files) {
    signal?.throwIfAborted()
    const bytes = await file.arrayBuffer()
    signal?.throwIfAborted()
    let text: string
    try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes) }
    catch { throw new Error(file.name + ' · 请另存为 UTF-8 编码的 CSV。') }
    for (const _pause of append(book, file.name, text)) {
      await new Promise(resolve => setTimeout(resolve, 0))
      signal?.throwIfAborted()
    }
  }
  return book
}

export function demoCsv() {
  const rows = [logHeader + ',clock_id']
  for (let i = 0; i < 160; i++) {
    const time = (i === 38 ? 37 : i === 72 ? 70.5 : i) * 20 + (i >= 105 ? 180 : 0)
    rows.push([time, '桌面手柄', '水平轴', (.62*Math.sin(i/9) + .15*Math.sin(i/3.5)).toFixed(3), 'ratio', 'A'].join(','))
    rows.push([i*20, '桌面手柄', '垂直轴', (.5*Math.cos(i/13)).toFixed(3), 'ratio', 'A'].join(','))
    if (i%4 === 0) rows.push([5000+i*50, '环境记录仪', '温度', (23.4+i*.012+.3*Math.cos(i/9)).toFixed(2), '°C', 'B'].join(','))
  }
  return rows.join('\r\n') + '\r\n'
}

export function demoLog(): LogBook {
  const book = empty()
  for (const _pause of append(book, 'Relay-示例.csv', demoCsv())) { /* small built-in sample */ }
  return book
}
