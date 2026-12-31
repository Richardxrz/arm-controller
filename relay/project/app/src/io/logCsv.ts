import {channelsOf, matchIssue, nanoseconds, relativeMs, validNumeric, type LogTable, type Match, type PreviewRow, type TimeUnit} from './logWide.ts'

export const logLimits = {files: 8, bytes: 12 * 1024 * 1024, rows: 150_000, sources: 64, channels: 256} as const
export const logHeader = 'time_ms,source,channel,value,unit'
type TimeOrigin = Readonly<{raw: string; unit: TimeUnit}>
export type LogPoint = Readonly<{time: number; value: number; line: number; rawTime?: string}>
export type LogTrack = Readonly<{name: string; unit: string; points: readonly LogPoint[]}>
export type LogSource = Readonly<{
  name: string; file: string; fileNumber: number; clock: string; origin?: TimeOrigin; tracks: readonly LogTrack[]
}>
export type LogBook = Readonly<{sources: readonly LogSource[]; files: number; rows: number; channels: number}>

type Track = {name: string; unit: string; points: LogPoint[]}
type Source = {name: string; file: string; fileNumber: number; clock: string; origin?: TimeOrigin; tracks: Track[]}
type Book = {sources: Source[]; files: number; rows: number; channels: number}
type LocalCsv = Pick<File, 'name' | 'size' | 'arrayBuffer'>
const empty = (): Book => ({sources: [], files: 0, rows: 0, channels: 0})

// The log format is one record per physical line. This also keeps error locations
// and selected-sample line numbers meaningful for editors.
function fields(line: string, separator: LogTable['separator']): string[] {
  if (!line.includes('"')) return line.split(separator).map(s => s.trim())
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
      if (start < line.length && line[start] !== separator) throw new Error('引号后应使用列分隔符。')
    } else {
      let end = line.indexOf(separator, start)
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
  if (!validNumeric(raw)) throw new Error(name + '需要有效的十进制数。')
  return Number(raw)
}

function checkLimits(files: readonly LocalCsv[]) {
  if (!files.length || files.length > logLimits.files) throw new Error('一次请选择 1 到 8 个 CSV 或 TSV 文件。')
  if (files.some(f => !/\.(csv|tsv)$/i.test(f.name))) throw new Error('仅支持 .csv 或 .tsv 文件。')
  if (files.reduce((sum, f) => sum + f.size, 0) > logLimits.bytes) throw new Error('所选文件合计不能超过 12 MiB。')
}

function issue(file: string, line: number, error: unknown) {
  return new Error(file + ' · 第 ' + Math.max(1, line) + ' 行 · ' + (error as Error).message)
}

function parseRow(line: string, separator: LogTable['separator'], standard: boolean) {
  const max = standard ? 1024 : 4096
  if (line.length > max) throw new Error('单行不能超过 ' + max + ' 个字符。')
  if (/[\u0000-\u0008\u000a-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(line))
    throw new Error('包含无效控制字符。')
  const row = fields(line, separator)
  if (row.some(s => s.includes('\t'))) throw new Error('列值中不能含制表符。')
  return row
}

function standardHeader(row: readonly string[]) {
  return (row.length === 5 && row.join(',') === logHeader) ||
    (row.length === 6 && row.join(',') === logHeader + ',clock_id')
}

function preview(file: string, text: string): LogTable {
  let lineNumber = 0, start = 0, headerLine = 0, standard = false
  let separator: LogTable['separator'] = ','
  let header: string[] = []
  const samples: PreviewRow[] = []
  try {
    // Inspect only the header and the first three observations here. The full
    // import below validates the remainder using the very same field parser.
    while (start < text.length && samples.length < 3) {
      lineNumber++
      let end = text.indexOf('\n', start)
      if (end < 0) end = text.length
      const line = text.slice(start, end).replace(/\r$/, '')
      start = end + 1
      if (!line.trim()) continue
      if (!header.length) {
        separator = line.includes('\t') ? '\t' : ','
        header = parseRow(line, separator, false)
        standard = standardHeader(header)
        headerLine = lineNumber
        if (header.length < 2 || header.length > 64 || header.some(s => !s))
          throw new Error('表头需有 2 至 64 个非空列名。请检查逗号或制表符。')
        continue
      }
      const cells = parseRow(line, separator, standard)
      if (cells.length !== header.length) throw new Error('列数与表头不一致。')
      samples.push({line: lineNumber, cells})
    }
    if (!samples.length && header.length && !standard) throw new Error('表头后需要数据记录。')
    if (!samples.length) throw new Error('文件没有数据记录。')
    return {file,text,header,headerLine,separator,standard,samples}
  } catch (error) { throw issue(file,lineNumber,error) }
}

export async function previewLogs(files: readonly LocalCsv[], signal?: AbortSignal) {
  checkLimits(files)
  const tables: LogTable[] = []
  for (const file of files) {
    signal?.throwIfAborted()
    const bytes = await file.arrayBuffer()
    signal?.throwIfAborted()
    let text: string
    try { text = new TextDecoder('utf-8', {fatal:true}).decode(bytes) }
    catch { throw new Error(file.name + ' · 请另存为 UTF-8 编码的 CSV。') }
    tables.push(preview(file.name, text.replace(/\r(?!\n)/g,'\n')))
  }
  return tables
}

function* append(book: Book, table: LogTable, match?: Match) {
  const {file, text, standard, header, separator} = table
  const sources = new Map<string, Source>()
  const origins = new Map<string, bigint>()
  const tracks = new Map<string, Track>()
  const fileNumber = ++book.files
  const mapping = standard ? undefined : match
  const selected = mapping ? channelsOf(mapping) : []
  let lineNumber = 0, start = 0, lastYield = 0, rowsAtYield = book.rows
  try {
    if (!standard) {
      if (!mapping) throw new Error('表头应为 ' + logHeader + '，末尾可加 clock_id。其他格式请先匹配列。')
      const problem = matchIssue(mapping, header.length)
      if (problem) throw new Error(problem)
    }
    while (start < text.length) {
      if (book.rows - rowsAtYield >= 4096 || start - lastYield >= 128 * 1024) {
        lastYield = start
        rowsAtYield = book.rows
        yield
      }
      lineNumber++
      let end = text.indexOf('\n', start)
      if (end < 0) end = text.length
      const line = text.slice(start, end).replace(/\r$/, '')
      start = end + 1
      if (lineNumber <= table.headerLine || !line.trim()) continue
      const row = parseRow(line, separator, standard)
      if (row.length !== header.length) throw new Error('列数与表头不一致。')
      const stamp = row[mapping?.time ?? 0]
      const name = mapping ? (mapping.source < 0 ? mapping.fixed.trim() : row[mapping.source]) : row[1]
      const clock = mapping ? (mapping.clock < 0 ? '' : row[mapping.clock]) : row[5] ?? ''
      if (!name) throw new Error('来源名称不能为空。')
      if (Math.max(name.length, clock.length) > 64) throw new Error('来源和时钟标识限 64 个字符。')
      const sourceId = name + '\0' + clock
      let source = sources.get(sourceId)
      if (!source) {
        if (book.sources.length >= logLimits.sources) throw new Error('合计最多 64 个来源和时钟组合。')
        source = {name, clock, file, fileNumber, tracks: []}
        sources.set(sourceId, source)
        book.sources.push(source)
      }
      let time: number
      if (mapping && mapping.scale) {
        const ticks = nanoseconds(stamp, mapping.scale)
        if (!origins.has(sourceId)) {
          origins.set(sourceId, ticks)
          source.origin = {raw: stamp, unit: mapping.scale}
        }
        time = relativeMs(ticks, origins.get(sourceId)!)
      } else {
        time = numeric(stamp, '时间')
        if (time < 0 || time > Number.MAX_SAFE_INTEGER) throw new Error('毫秒数需非负且在安全数值范围内。')
      }

      // The limit is counted after expanding columns, not per physical line.
      for (let i = 0; i < (mapping ? selected.length : 1); i++) {
        if (++book.rows > logLimits.rows) throw new Error('通道展开后合计最多 150,000 条记录。')
        const mapped = selected[i]
        const channel = mapped ? mapped.name.trim() : row[2]
        const unit = mapped ? mapped.unit.trim() : row[4]
        if (!channel || channel.length > 64 || unit.length > 24) throw new Error('请填写通道名，名称限 64 个字符，单位限 24 个字符。')
        const value = numeric(row[mapped ? mapped.index : 3], '「' + channel + '」读数')
        const trackId = sourceId + '\0' + channel
        let track = tracks.get(trackId)
        if (!track) {
          if (++book.channels > logLimits.channels) throw new Error('合计最多 256 个通道。')
          track = {name:channel, unit, points:[]}
          tracks.set(trackId, track)
          source.tracks.push(track)
        }
        if (unit !== track.unit) throw new Error('同一通道的单位需保持一致。')
        track.points.push(mapping ? {time,value,line:lineNumber,rawTime:stamp} : {time,value,line:lineNumber})
      }
    }
    if (!sources.size) throw new Error('文件没有数据记录。')
  } catch (error) { throw issue(file,lineNumber,error) }
}

export async function importLogs(tables: readonly LogTable[], matches: readonly (Match | undefined)[], signal?: AbortSignal): Promise<LogBook> {
  const book = empty()
  for (const [i,table] of tables.entries()) {
    signal?.throwIfAborted()
    for (const _pause of append(book,table,matches[i])) {
      await new Promise(resolve => setTimeout(resolve,0))
      signal?.throwIfAborted()
    }
  }
  return book
}

export async function readLogFiles(files: readonly LocalCsv[], signal?: AbortSignal) {
  return importLogs(await previewLogs(files, signal), [], signal)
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
  for (const _pause of append(book, preview('Relay-示例.csv',demoCsv()))) { /* small built-in sample */ }
  return book
}
