// 传输统计只使用打开后的单调时钟。一次非空读取不等于一帧，也不等于一个 USB 包。
export type ReceiveStats=Readonly<{
  clock:'native'|'browser'|'bridge'
  elapsedMs:number;bytes:number;packets:number
  firstMs:number|null;idleMs:number|null
  buffered:number|null;highWater:number|null;limit:number|null
}>

const uint=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0

// Qt 统计可选。旧宿主、迟到的包或回退的累计值不应污染本次计数。
// 只取需要的数值，绝不将端口信息或驱动错误原文透传给诊断快照。
function nativeSample(raw:unknown,bytes:number,packets:number,prior:ReceiveStats|null):ReceiveStats|null{
  if(!raw||typeof raw!=='object')return null
  const {elapsedMs,firstMs,idleMs,buffered,highWater,limit,bytes:received,packets:blocks}=raw as Record<string,unknown>
  if(received!==bytes||blocks!==packets||!uint(elapsedMs)||!uint(buffered)||
    !uint(highWater)||!uint(limit)||limit===0||limit>65536||buffered>highWater||highWater>limit)return null
  if(!packets){
    if(firstMs!==null||idleMs!==null)return null
  }else if(!uint(firstMs)||!uint(idleMs)||firstMs>elapsedMs||idleMs>elapsedMs-firstMs)return null
  if(prior&&(prior.elapsedMs>elapsedMs||prior.limit!==limit||(prior.highWater??0)>highWater||
    (prior.firstMs!==null&&prior.firstMs!==firstMs)))return null
  const first=uint(firstMs)?firstMs:null,idle=uint(idleMs)?idleMs:null
  if(packets>(prior?.packets??0)&&idle!==0)return null
  if(prior?.packets===packets&&prior.idleMs!==null&&idle!==null&&prior.idleMs>idle)return null
  return {clock:'native',elapsedMs,firstMs:first,idleMs:idle,bytes,packets,buffered,highWater,limit}
}

// 每个成功打开的只读流新建一个实例，关闭时冻结。网页只知道 JS 收到的字节，
// Web Serial 的 bufferSize 是请求值，不能当作实测缓存水位。
export class ReceiveMeter{
  private readonly native:boolean
  private readonly now:()=>number
  private readonly start:number
  private first:number|null=null
  private latest:number|null=null
  private elapsed=0
  private count=0
  private blocks=0
  private closed=false
  private nativeData:ReceiveStats|null=null
  private fallback=false
  constructor(origin:'web'|'native',clock=()=>performance.now()){
    this.native=origin==='native';this.now=clock;this.start=this.now()
  }
  private tick(){
    if(this.closed)return
    const elapsed=this.now()-this.start
    if(Number.isFinite(elapsed)&&elapsed>=this.elapsed)this.elapsed=elapsed
  }
  note(size:number,stats?:unknown){
    if(this.closed)return
    if(!uint(size)||size>65536||!uint(this.count+size))throw Error('接收统计范围无效。')
    this.tick()
    if(size){
      this.count+=size
      this.blocks++
      this.first??=this.elapsed
      this.latest=this.elapsed
    }
    if(this.native&&!this.fallback){
      this.nativeData=nativeSample(stats,this.count,this.blocks,this.nativeData)
      if(!this.nativeData)this.fallback=true
    }
  }
  finish(){this.tick();this.closed=true}
  read():ReceiveStats{
    if(this.nativeData)return this.nativeData
    this.tick()
    return {
      clock:this.native?'bridge':'browser',elapsedMs:this.elapsed,bytes:this.count,packets:this.blocks,
      firstMs:this.first,idleMs:this.latest===null?null:this.elapsed-this.latest,
      buffered:null,highWater:null,limit:null
    }
  }
}
