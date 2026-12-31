// Node 24，前台、封闭合成数据。仅 --report 指定的报告落盘。
// node --experimental-strip-types --expose-gc relay/lab/soak23.mjs [--seconds 30] [--report results.json]
import assert from 'node:assert/strict'
import {mkdirSync, renameSync, writeFileSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {createHistogram, performance} from 'node:perf_hooks'
import {setTimeout as delay} from 'node:timers/promises'
import {parseArgs} from 'node:util'
import {WireTrace, wireLimits} from '../project/app/src/controller/records.ts'
import {wireSource} from '../project/app/src/io/sourceData.ts'
import {sourceQuality} from '../project/app/src/io/quality.ts'
import {encodeSourceFile, decodeSourceFile} from '../project/app/src/io/sourceFile.ts'

const {values} = parseArgs({options:{seconds:{type:'string'}, report:{type:'string'}, help:{type:'boolean'}}})
if (values.help) {
  console.log('默认执行短回归。--seconds N 以约每秒一批的节奏运行 N 秒，预热另计。--report 路径 原子更新 JSON，--report - 输出逐行 JSON。')
  process.exit(0)
}
const seconds = Number(values.seconds ?? 0)
if (values.seconds !== undefined && (!/^[1-9]\d*$/.test(values.seconds) || !Number.isSafeInteger(seconds * 1000)))
  throw Error('--seconds 须为正整数秒。短回归请省略该参数。')
if (values.report !== undefined && !values.report.trim()) throw Error('--report 需要报告路径。')
if (!global.gc) throw Error('请用 node --experimental-strip-types --expose-gc 运行，以便预热后测量内存。')
const file = values.report && values.report !== '-' ? resolve(values.report) : null
const encoder = new TextEncoder()
const header = encoder.encode('time_us,seq,temperature[C],humidity[%],light[lx]\r\n')
const units = ['C','%','lx']
const batchSize = 128
const cuts = new Set([17,25,32,48,64,80,96,112])
const clock = () => performance.now()
const ms = n => Number(n.toFixed(3))

// 固定空间直方图，按纳秒记录。热身和结束时的大窗口复核另计。
const timing = Object.fromEntries(['batch','ingest','quality','encode','decode','verify'].map(k =>
  [k,createHistogram({figures:3})]))
function measure(key, fn) {
  const t = clock()
  const result = fn()
  timing[key].record(Math.max(1,Math.round((clock() - t) * 1e6)))
  return result
}
const untimed = (_, fn) => fn()
function timings() {
  return Object.fromEntries(Object.entries(timing).map(([key,h]) => [key,h.count ? {
    count:h.count, p50:ms(h.percentile(50)/1e6), p95:ms(h.percentile(95)/1e6),
    p99:ms(h.percentile(99)/1e6), max:ms(h.max/1e6)
  } : {count:0}]))
}

// 'port' 仅选择带本机到达时间的内存解析模式。全部字节由本脚本构造。
function newTrace() {
  const trace = new WireTrace('port')
  trace.append(header.subarray(0,3),0)
  trace.append(header.subarray(3),0)
  return trace
}
function stream() {
  return {trace:newTrace(), rows:[], batches:0, time:80000, seq:0xfffffff7, arrival:5000}
}

// 每组四行共用到达时刻，刻意在行内和行间切块。预期样本由生成参数直接构造，
// 不通过被测解析器反推。每批包括无效读数、超长行、长间隔、重复、倒序与序号异常。
function feed(s, fast, local) {
  const batch = s.batches
  const rows = []
  let chunks = 0, bytes = 0, width = batch % 17 + 1
  for (let group = 0; group < batchSize / 4; group++) {
    s.arrival += (fast ? 8 : 40) + (group % 3 - 1) * 2 + (group === 18 ? 240 : 0)
    const lines = []
    for (let j = group*4; j < group*4 + 4; j++) {
      const line = batch * batchSize + j + 2
      s.time += j === 32 ? 100 : j === 48 ? 0 : j === 64 ? -3 : 10
      s.seq = j === 112 ? 2 : (s.seq + (j === 80 ? 4 : j === 96 ? 0 : 1)) >>> 0
      const fields = [(19 + line % 503 / 100).toFixed(2), (42 + line % 113 / 10).toFixed(1), String(500 + line % 401)]
      if (j === 24) lines.push('x'.repeat(wireLimits.lineBytes + 1))
      else if (j === 16) lines.push([s.time*1000,s.seq,'N/A',fields[1],fields[2]].join(','))
      else {
        lines.push([s.time*1000,s.seq,...fields].join(','))
        rows.push({line,time:s.time,seq:s.seq,at:s.arrival,fields,cut:cuts.has(j)})
      }
    }
    const data = encoder.encode(lines.join('\r\n')+'\r\n')
    for (let p = 0; p < data.length;) {
      const chunk = data.subarray(p,p+width)
      s.trace.append(chunk,s.arrival)
      local?.append(chunk,s.arrival)
      p += chunk.length
      width = (width*37+19)%151+1
      chunks++
    }
    bytes += data.length
  }
  s.rows.push(...rows)
  let drop = Math.max(0,s.rows.length-wireLimits.capacity)
  while (s.arrival - s.rows[drop].at > wireLimits.windowMs) drop++
  if (drop) s.rows = s.rows.slice(drop)
  s.batches++
  return {rows,bytes,chunks,offset:batch*batchSize}
}

function verifyWindow(s) {
  const {trace, rows, batches:n} = s
  assert.equal(trace.size, rows.length)
  assert.equal(trace.spanMs, rows.at(-1).at-rows[0].at)
  assert.ok(trace.size <= wireLimits.capacity && trace.spanMs <= wireLimits.windowMs)
  const stat = trace.stats
  assert.deepEqual([stat.received,stat.invalid,stat.duplicates,stat.backward,stat.long,stat.seqBreaks,stat.skipped,stat.partial],
    [126*n,2*n,n,n,n,5*n,5*n,0])
  assert.ok(trace.incidents.length <= 32)
  const actual = trace.rows()
  for (let i = 0; i < rows.length; i++) {
    const a = actual[i], b = rows[i]
    if (a.row !== b.line || a.micros !== b.time*1000 || a.received !== b.at || a.seq !== b.seq ||
      a.cut !== b.cut || a.values.length !== 3 || a.values.some((v,k) => v !== b.fields[k]))
      throw Error('滚动缓存不一致，原行 ' + b.line)
  }
  return {rows:rows.length, spanMs:trace.spanMs, firstLine:rows[0].line, lastLine:rows.at(-1).line}
}

function verifySnapshot(trace, rows, offset, batch, run = untimed) {
  trace.finish()
  const source = wireSource(trace)
  const original = run('quality', () => sourceQuality(source))
  const text = run('encode', () => encodeSourceFile(source))
  const restored = run('decode', () => decodeSourceFile(text))
  run('verify', () => {
    assert.equal(restored.kind, 'serial')
    assert.equal(restored.origin, 'snapshot')
    assert.equal(restored.events.length, 0)
    assert.equal(restored.channels.length, 3)
    assert.equal(/temperature|humidity|light/.test(text), false)
    assert.ok(encodeSourceFile(restored) === text, '二次编码内容改变')
    const after = sourceQuality(restored)
    const origin = rows.reduce((start,p) => Math.min(start,p.time), Infinity)
    for (let k = 0; k < 3; k++) {
      const raw = source.channels[k], ch = restored.channels[k]
      assert.equal(ch.unit, units[k])
      assert.equal(ch.points.length, rows.length)
      assert.equal(raw.points.length, rows.length)
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i], a = raw.points[i], b = ch.points[i]
        if (a.rawValue !== r.fields[k] || a.value !== Number(r.fields[k]) || b.value !== a.value ||
          a.time !== r.time || b.time !== r.time-origin || a.line !== r.line-offset || b.line !== a.line ||
          a.sequence !== r.seq || b.sequence !== a.sequence || !!a.cut !== r.cut || !!b.cut !== r.cut ||
          a.receivedMs !== r.at-rows[0].at || b.receivedMs !== a.receivedMs)
          throw Error('快照样本不一致，通道 ' + (k+1) + '，原行 ' + r.line)
      }
      const q = original[k]
      assert.deepEqual(after[k], {...q,issues:q.issues.map(e => ({...e,time:e.time-origin}))})
      if (batch) {
        assert.deepEqual([q.valid,q.cuts,q.duplicates,q.reversals,q.longGaps,q.segments,q.longestMs],
          [126,8,1,1,1,9,150])
        assert.deepEqual(q.interval,{count:117,medianMs:10,p95Ms:10,jitterMs:0})
        assert.deepEqual(q.sequence,{present:126,coverage:1,jumps:3,skipped:5,repeats:1,resets:1,wraps:offset ? 0 : 1})
        assert.deepEqual(q.issues.map(e => e.line), [...cuts].map(n => n+2))
        const same = rows.filter((r,i) => i && !r.cut && r.at === rows[i-1].at).length
        assert.deepEqual([q.reception.present,q.reception.count,q.reception.simultaneous,q.reception.reversals],
          [126,117,same,0])
      }
    }
  })
  return {points:rows.length*3, bytes:Buffer.byteLength(text)}
}

// 先使两个窗口都真正发生淘汰。计时起点保留稳态的时间窗口和参考记录。
function warmup() {
  const full = stream()
  for (let i = 0; i < 35; i++) feed(full,true)
  const capacity = verifyWindow(full)
  assert.equal(capacity.rows, wireLimits.capacity)
  const capacitySnapshot = verifySnapshot(full.trace,full.rows,0,false)
  const active = stream()
  for (let i = 0; i < 24; i++) {
    const local = newTrace()
    const batch = feed(active,false,local)
    verifySnapshot(local,batch.rows,batch.offset,true)
  }
  const rolling = verifyWindow(active)
  assert.ok(rolling.firstLine > 2 && rolling.rows < wireLimits.capacity)
  return {active, summary:{capacity,capacitySnapshot,rolling,rollingBatches:active.batches}}
}

const report = {
  format:'relay-soak-23', syntheticOnly:true, node:process.version, startedAt:new Date().toISOString(),
  status:'running', complete:false, phase:'warmup', mode:seconds ? 'timed' : 'regression',
  targetSeconds:seconds || null, cadenceMs:seconds ? 1000 : null,
  totals:{batches:0,inputBytes:0,chunks:0,validRows:0,invalidRows:0,verifiedPoints:0,encodedBytes:0,windowRowsChecked:0},
  memory:{samples:0,baseline:null,history:[],peakHeapUsed:0,peakRss:0},
  notes:'仅合成数据。totals 为预热后各批次，持续窗口含预热尾部。计时为各批次毫秒直方图，含合成数据生成，不含预热和收尾。内存为检查点 GC 后字节。'
}
let started, cpuStart, stopSignal
const stop = new AbortController()
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => {
  stopSignal = signal
  stop.abort()
})

function checkpoint(status) {
  const memory = report.memory
  if (started !== undefined) {
    global.gc()
    const elapsed = clock() - started
    const cpu = process.cpuUsage(cpuStart)
    const {heapUsed,rss,external,arrayBuffers} = process.memoryUsage()
    const sample = {elapsedMs:ms(elapsed),batches:report.totals.batches,heapUsed,rss,external,arrayBuffers}
    memory.baseline ??= sample
    memory.samples++
    memory.peakHeapUsed = Math.max(memory.peakHeapUsed,heapUsed)
    memory.peakRss = Math.max(memory.peakRss,rss)
    memory.history.push(sample)
    if (memory.history.length > 64) memory.history.shift()
    memory.heapDelta = heapUsed - memory.baseline.heapUsed
    memory.rssDelta = rss - memory.baseline.rss
    report.elapsedMs = sample.elapsedMs
    report.cpuMs = ms((cpu.user+cpu.system)/1000)
    report.cpuOneCorePercent = elapsed > 100 ? ms(report.cpuMs*100/elapsed) : null
  }
  report.updatedAt = new Date().toISOString()
  report.status = status
  report.complete = status === 'completed'
  report.timingMs = timings()
  const json = JSON.stringify(report)
  if (file) {
    const tmp = file+'.'+process.pid+'.tmp'
    writeFileSync(tmp,json+'\n',{flag:'wx'})
    renameSync(tmp,file)
  }
  if (values.report === '-' || status !== 'running') console.log(json)
}

function exercise(active) {
  const local = newTrace()
  const batch = measure('ingest', () => feed(active,false,local))
  const window = verifyWindow(active)
  const snap = verifySnapshot(local,batch.rows,batch.offset,true,measure)
  const t = report.totals
  t.batches++
  t.chunks += batch.chunks
  t.inputBytes += batch.bytes
  t.validRows += local.stats.received
  t.invalidRows += local.stats.invalid
  t.verifiedPoints += snap.points
  t.encodedBytes += snap.bytes
  t.windowRowsChecked += window.rows
  report.window = window
}

async function main() {
  if (file) mkdirSync(dirname(file),{recursive:true})
  checkpoint('running')
  const before = clock()
  const {active,summary} = warmup()
  report.warmup = {...summary,durationMs:ms(clock()-before)}
  report.phase = 'sampling'
  const period = Math.min(30000,Math.max(1000,seconds*100))
  started = clock()
  cpuStart = process.cpuUsage()
  checkpoint('running')
  const deadline = started + seconds*1000
  let nextReport = started + period
  const quickBatches = 8
  while (!stopSignal && (seconds ? clock() < deadline : report.totals.batches < quickBatches)) {
    const begin = clock()
    measure('batch', () => exercise(active))
    if (!seconds) continue
    if (clock() >= nextReport) {
      checkpoint('running')
      nextReport = clock() + period
    }
    // 按真实经过时间停止。即便机器繁忙也不追赶积压批次。
    const next = Math.min(deadline,Math.max(begin+1000,clock()+100))
    const wait = Math.ceil(next-clock())
    if (wait > 0) {
      try { await delay(wait,undefined,{signal:stop.signal}) }
      catch (error) { if (error.name !== 'AbortError') throw error }
    }
  }
  report.sampleMs = ms(clock()-started)
  if (stopSignal) {
    report.signal = stopSignal
    process.exitCode = stopSignal === 'SIGINT' ? 130 : 143
    checkpoint('interrupted')
    return
  }
  assert.ok(seconds ? report.sampleMs >= seconds*1000 : report.totals.batches === quickBatches)
  assert.ok(report.totals.batches > 0)
  assert.equal(report.totals.verifiedPoints,report.totals.validRows*units.length)
  report.phase = 'final-check'
  checkpoint('running')
  const flush = clock()
  const end = verifySnapshot(active.trace,active.rows,0,false)
  report.finalWindow = {...end,verifyMs:ms(clock()-flush)}
  report.phase = 'finished'
  checkpoint('completed')
}

try { await main() }
catch (error) {
  process.exitCode = 1
  report.error = String(error?.message ?? error).slice(0,700)
  try { checkpoint('failed') }
  catch (ioError) { console.error('报告写入失败',ioError.message); console.error(JSON.stringify(report)) }
}
