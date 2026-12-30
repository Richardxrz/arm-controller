import {Hz} from './signal.ts'

// Rolling arrival statistics. Keep the raw simulator's timestamps separate
// from the moment a group of samples is handed over to the page.
export class Reception {
  private sequence=0
  private previous:number|null=null
  private batch=0
  private arrival=0
  private seen=0
  private gaps=new Float64Array(240)
  readonly count={samples:0,missing:0,repeat:0}
  push(t:number){
    if(t<=0)return
    const index=Math.round(t*Hz)
    if(this.sequence&&index<=this.sequence)this.count.repeat++
    if(this.sequence&&index>this.sequence+1)this.count.missing+=index-this.sequence-1
    this.sequence=index
    this.count.samples++
  }
  arrive(ms:number){
    if(this.previous!==null){
      this.gaps[this.seen%this.gaps.length]=ms-this.previous
      this.seen++
    }
    this.batch=this.count.samples-this.arrival
    this.arrival=this.count.samples
    this.previous=ms
  }
  snapshot(){
    const n=Math.min(this.seen,this.gaps.length)
    const times=Array.from({length:n},(_,i)=>this.gaps[(this.seen-n+i)%this.gaps.length])
    const sorted=times.slice().sort((a,b)=>a-b)
    return {...this.count,batch:this.batch,times,p95:n?sorted[Math.ceil(n*.95)-1]:null}
  }
}
