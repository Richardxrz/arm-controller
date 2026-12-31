import {isLocal, pairOf, pairText} from './bindings.ts'
import {channels, type Device, type Route} from './signal.ts'

// Only the current sample and the saved channel assignments are needed.
// In particular, no event handlers or keyboard history cross this boundary.
type Assignments = readonly Readonly<Route>[]
type Sample = Readonly<Record<string, number>>
export type TelemetryFrame = Readonly<{
  sources: Sample
  routes: Assignments
  manual: readonly (number | null)[]
  last: {readonly v: readonly number[]}
  running: boolean
  rate: number
  reception: {readonly count: Readonly<{samples: number; missing: number; repeat: number}>}
}>

type Channel = Readonly<{id: string; name: string; value: number | null}>
export interface ReadonlySource {
  readonly origin: 'window' | 'simulation'
  readonly channelId: (route: Readonly<Route>) => string
  readonly read: (sample: Sample, routes: Assignments) => readonly Channel[]
}

type JointLink = Readonly<{
  index: number
  channel: string
  value: number | null
  state: 'manual' | 'disabled' | 'waiting' | 'mapped'
  mode: 'velocity' | 'angle'
  gain: number
  flip: boolean
}>

const finite = (n: number | undefined | null) => n != null && Number.isFinite(n) ? n : null
const channelId = (r: Readonly<Route>) => r.source.startsWith('keys.')
  ? 'keys.' + pairOf(r).join('/')
  : r.source

// keys.4 is a shared slot. The configured pair determines its actual channel.
// Reuse the built-in reading if a saved pair matches an existing shortcut.
export function relaySource(d: Readonly<Device>): ReadonlySource {
  return {
    origin: d.type === 'keys' || d.type === 'mouse' ? 'window' : 'simulation',
    channelId,
    read(sample, routes) {
      const rows = new Map<string, Channel>()
      channels(d).forEach((name, i) => {
        const source = d.id + '.' + i
        if (source === 'keys.4') return
        const id = channelId({source, gain: 1, flip: false})
        rows.set(id, {id, name, value: finite(sample[source])})
      })
      if (d.type === 'keys') {
        for (const r of routes) {
          if (r.source !== 'keys.4') continue
          const id = channelId(r)
          if (rows.has(id)) continue
          const [negative, positive] = pairOf(r)
          const value = finite(sample[r.source]) === null ? null :
            finite((sample['key:' + positive] ?? 0) - (sample['key:' + negative] ?? 0))
          rows.set(id, {id, name: pairText([negative, positive]), value})
        }
      }
      return [...rows.values()]
    }
  }
}

export function deviceSnapshot(d: Readonly<Device>, frame: TelemetryFrame, source = relaySource(d)) {
  const {samples, missing, repeat} = frame.reception.count
  const receiving = frame.running && samples > 0
  // A disabled channel or a stopped stream must never report an old value as current.
  const rows: readonly Channel[] = source.read(d.active && receiving ? frame.sources : {}, frame.routes)
    .map(({id, name, value}) => ({id, name, value: d.active && receiving ? finite(value) : null}))
  const count = rows.filter(row => row.value !== null).length
  const status = !d.active ? 'disabled' : !receiving ? 'waiting' :
    count === 0 ? 'empty' : count < rows.length ? 'partial' :
    rows.every(row => row.value === 0) ? 'zero' : 'sampled'
  const links: readonly JointLink[] = frame.routes.flatMap((r, index) => {
    if (!r.source.startsWith(d.id + '.')) return []
    const channel = rows.find(row => row.id === source.channelId(r))
    const manual = finite(frame.manual[index])
    const state = manual !== null ? 'manual' : !d.active ? 'disabled' :
      channel?.value == null ? 'waiting' : 'mapped'
    const value = manual ?? (state === 'mapped' ? finite(frame.last.v[index]) : null)
    return [{index, channel: channel?.name ?? '未知通道', value, state,
      mode: r.rate && isLocal(r) ? 'velocity' : 'angle', gain: r.gain, flip: r.flip} as const]
  })
  return {
    origin: source.origin, status, rows, links,
    // These counters describe the entire simulator session, never an individual device.
    session: {samples, missing, repeat, rate: !samples || (receiving && !frame.rate) ? null : finite(frame.rate)}
  } as const
}
