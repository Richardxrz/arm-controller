import {clamp,findFrame,type Frame,type Route} from './signal.ts'

// Visual timing only. The log, CSV, numeric readouts and channel monitor always
// use actual samples. Never extrapolate values past the newest received frame.
export class DisplayClock {
  private offset: number | undefined
  private previous = -Infinity
  private newest = -Infinity
  private readonly delay = .050

  arrive(stamp:number, now:number) {
    const delta = stamp - now / 1000
    if (this.offset === undefined || stamp < this.newest ||
        Math.abs(delta - this.offset) > .25) {
      this.offset = delta
      this.previous = -Infinity
    } else {
      // Advance towards the best recent origin. A delayed packet must not
      // reverse the animation or accumulate latency after a busy frame.
      this.offset += clamp(delta - this.offset, -.00025, .002)
    }
    this.newest = stamp
  }

  read(now:number, history:Frame[], current:Frame, manual:(number|null)[], routes:Route[]) {
    if (this.offset === undefined || history.length < 2) return current.v
    const t = Math.min(current.t, Math.max(this.previous, now / 1000 + this.offset - this.delay))
    this.previous = t
    const i = findFrame(history,t)
    const a = history[i], b = history[i+1]
    if (!b || b.cut || b.t - a.t > .015 || t < a.t || current.t-t > .15) return current.v
    const k = clamp((t-a.t) / (b.t-a.t),0,1)
    return current.v.map((v,j)=>{
      // Interactive and discrete channels bypass interpolation altogether.
      const r = routes[j].source
      if (manual[j]!==null || r.startsWith('keys.') || r.startsWith('mouse.')) return v
      return a.v[j]+(b.v[j]-a.v[j])*k
    })
  }
}
