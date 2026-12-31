import {useEffect, useMemo, useRef, useState, type PointerEvent} from 'react'
import {ChevronDown, CircleAlert, FileChartColumn, FileUp, ListFilter, ScanSearch, Trash2} from 'lucide-react'
import {demoCsv, demoLog, logHeader, readLogFiles, type LogBook, type LogTrack} from './logCsv.ts'
import {formatLogNumber as fmt, inspectSeries} from './logSeries.ts'
import './logReview.css'

const example = demoCsv().replace(/\r\n/g, '\n')
function selectExample(target: HTMLTextAreaElement) {
  requestAnimationFrame(() => {
    if (document.activeElement === target) target.setSelectionRange(0, target.value.length)
  })
}

function LogFormat() {
  return <details className="log-guide">
    <summary>CSV 格式、示例与统计说明</summary>
    <div>
      <p>导入 UTF-8 编码的 CSV 文件，一行一个通道样本，按下方列顺序填写。最后一列 clock_id 可省略。</p>
      <code>{logHeader},clock_id</code>
      <p>time_ms 为非负毫秒数，可带小数。source、channel 分别是来源和通道名。value 为有限数值。unit 可留空，同一通道的单位需一致。含逗号的字段请用双引号包裹。</p>
      <p>一次可选 8 个文件，合计最多 12 MiB、150,000 条记录、64 个来源与时钟组合、256 个通道。文件只在本窗口分析，每次成功导入会替换当前数据。</p>
      <label>示例 CSV · 点击全选后复制
        <textarea readOnly spellCheck={false} value={example} onClick={e => selectExample(e.currentTarget)} onFocus={e => selectExample(e.currentTarget)} aria-label="示例 CSV 文本"/>
      </label>
      <p>按文件、来源和时钟分组。各组独立分析，不做跨时钟对齐。时间轴使用原始毫秒数，游标按文件行序移动。折线在重复、倒序或长间隔处断开，密集数据按时间分列显示极值范围。</p>
      <p>同一通道中已出现过的时刻计为重复，早于上一条的计为倒序，两项可以重叠。典型间隔取相邻正时间差的中位数。至少有 5 个正间隔时，超过中位数 3 倍的记为长间隔。间隔变化本身无法证明丢包。</p>
    </div>
  </details>
}

function Trace({track}: {track: LogTrack}) {
  const {points, unit} = track
  const series = useMemo(() => inspectSeries(points), [points])
  const [index, setIndex] = useState(0)
  const point = points[index]
  const annotations = series.flags.get(index)
  const seek = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width) setIndex(series.nearest((event.clientX - rect.left) / rect.width))
  }
  const jump = () => setIndex(series.warnings.find(i => i > index) ?? series.warnings[0])
  const metrics = [
    ['典型间隔', series.median === null ? '—' : fmt(series.median) + ' ms'],
    ['重复时刻', series.duplicates],
    ['时间倒序', series.reversals],
    ['长间隔', series.threshold === null ? '—' : series.longGaps]
  ] as const
  return <>
    <figure className="log-trace">
      <figcaption>
        <div>
          <span>游标读数</span>
          <strong>{point.value} <small>{unit || '未标单位'}</small></strong>
        </div>
        <div>
          <span>文件第 {point.line} 行</span>
          <b title={String(point.time) + ' ms'}>{point.time} ms</b>
        </div>
      </figcaption>
      <div className="log-scale">
        <div className="log-axis">
          <span title={String(series.high)}>{fmt(series.high)}</span>
          {series.low !== series.high && <span title={String(series.low)}>{fmt(series.low)}</span>}
        </div>
        <div className="log-plot" onPointerDown={event => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          seek(event)
        }} onPointerMove={event => {if (event.currentTarget.hasPointerCapture(event.pointerId)) seek(event)}}>
          <svg viewBox="0 0 720 150" preserveAspectRatio="none" role="img"
            aria-label={track.name + ' 时间曲线，范围 ' + fmt(series.low) + ' 到 ' + fmt(series.high) + ' ' + unit}>
            <path d={series.path} fill="none" stroke="currentColor" strokeWidth={series.dense ? 1.3 : 1.9}
              strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
          </svg>
          <i style={{left: series.x(point.time) * 100 + '%'}}><b style={{top: series.y(point.value) * 100 + '%'}}/></i>
        </div>
        <div className="log-times">
          <span>{series.start} ms</span>
          {series.start !== series.end && <span>{series.end} ms</span>}
        </div>
      </div>
      <input type="range" min={0} max={points.length - 1} step={1} value={index}
        aria-label="时间游标" aria-valuetext={point.time + ' ms，' + point.value + ' ' + unit}
        onChange={e => setIndex(+e.currentTarget.value)} disabled={points.length === 1}/>
      <div className="log-caption">
        <span>{index + 1} / {points.length} 条{series.dense && ' · 分列极值'}</span>
        {annotations && <span className="log-warning">{annotations.join(' · ')}</span>}
        {series.warnings.length > 0 &&
          <button type="button" className="log-link" onClick={jump}><ScanSearch size={14}/>定位异常</button>}
      </div>
    </figure>
    <dl className="log-quality" aria-label="通道时间质量">
      {metrics.map(([label, value]) =>
        <div key={label} className={typeof value === 'number' && value > 0 ? 'log-warning' : ''}>
          <dt>{label}</dt><dd>{value}</dd>
        </div>)}
    </dl>
    <p className="log-footnote">{series.threshold === null ? '正间隔少于 5 个，暂不判断长间隔。' :
      '本通道超过 ' + fmt(series.threshold) + ' ms 记为长间隔。间隔异常不代表丢包。'}</p>
  </>
}

function LogSelectors({book}: {book: LogBook}) {
  const [sourceIndex, selectSource] = useState(0)
  const [channelIndex, selectChannel] = useState(0)
  const source = book.sources[sourceIndex]
  const channel = source.tracks[channelIndex]
  return <>
    <div className="log-filters">
      <label>来源与时钟
        <span>
          <select value={sourceIndex} aria-label="日志来源" onChange={event => {
            selectSource(+event.currentTarget.value)
            selectChannel(0)
          }}>
            {book.sources.map((s, i) =>
              <option key={i} value={i}>{s.name}{s.clock && ' · 时钟 ' + s.clock}{book.files > 1 && ' · #' + s.fileNumber + ' ' + s.file}</option>)}
          </select><ChevronDown size={14}/>
        </span>
      </label>
      <label>通道
        <span>
          <select aria-label="日志通道" value={channelIndex} onChange={e => selectChannel(+e.currentTarget.value)}>
            {source.tracks.map((t, i) => <option key={i} value={i}>{t.name}{t.unit && ' · ' + t.unit}</option>)}
          </select><ChevronDown size={14}/>
        </span>
      </label>
    </div>
    <p className="log-footnote log-domain"><ListFilter size={13}/><span>
      {source.file} · {source.name} · {source.clock ? '时钟 ' + source.clock : '来源独立计时'} · {channel.name}
    </span></p>
    <Trace key={sourceIndex + ':' + channelIndex} track={channel}/>
  </>
}

export function LogReview({incoming}: {incoming?: File} = {}) {
  const picker = useRef<HTMLInputElement>(null)
  const job = useRef<AbortController | null>(null)
  const lastIncoming = useRef<File | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [data, setData] = useState<{book: LogBook; demo: boolean} | null>(() => ({book: demoLog(), demo: true}))
  const [revision, setRevision] = useState(0)

  function replace(book: LogBook | null, demo = false) {
    setData(book ? {book, demo} : null)
    setRevision(value => value + 1)
    setError('')
  }
  async function open(files: File[]) {
    if (!files.length) return
    job.current?.abort()
    const controller = new AbortController()
    job.current = controller
    setLoading(true)
    setError('')
    try {
      const book = await readLogFiles(files, controller.signal)
      if (!controller.signal.aborted) replace(book)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '读取失败，请检查文件。')
    } finally {
      if (job.current === controller) { job.current = null; setLoading(false) }
    }
  }
  useEffect(() => {
    setLoading(false)
    return () => {
      if (job.current) {
        job.current.abort()
        job.current = null
        lastIncoming.current = undefined
      }
    }
  }, [])
  useEffect(() => {
    if (incoming && incoming !== lastIncoming.current) {
      lastIncoming.current = incoming
      void open([incoming])
    }
  }, [incoming])

  return <section className={'log-review' + (dragging ? ' log-dragging' : '')} aria-label="离线数据日志"
    data-capture-keys="" aria-busy={loading}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }}
    onDrop={e => {
      e.preventDefault()
      e.stopPropagation()
      setDragging(false)
      void open(Array.from(e.dataTransfer.files))
    }}>
    <div className="log-toolbar">
      <input type="file" hidden multiple ref={picker} accept=".csv,text/csv" aria-label="选择日志 CSV"
        onChange={e => {void open(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''}}/>
      <button className="primary" type="button" onClick={() => picker.current?.click()}>
        <FileUp size={15}/>{loading ? '正在读取…' : '导入 CSV'}
      </button>
      {data && <span>{data.demo ? '内置示例' : data.book.files + ' 个文件'} · {data.book.sources.length} 个来源分组 · {data.book.channels} 个通道 · {data.book.rows.toLocaleString('zh-CN')} 条</span>}
      {data && !loading && <button className="log-link" type="button" onClick={() => replace(null)}><Trash2 size={14}/>清空</button>}
    </div>
    {error && <div className="log-error" role="alert"><CircleAlert size={16}/><span>{error}{data && ' 已保留当前数据。'}</span></div>}
    {data ? <LogSelectors key={revision} book={data.book}/> :
      <div className="log-empty">
        <FileChartColumn size={28}/>
        <p>拖入一个或多个 CSV 文件，按来源查看通道与时间质量。</p>
        <button className="secondary" type="button" disabled={loading} onClick={() => replace(demoLog(), true)}>查看内置示例</button>
      </div>}
    <LogFormat/>
  </section>
}
