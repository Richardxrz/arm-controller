// 测试中的另一份独立运行环境。只接收字节，无共享对象、游标或缓存。
import {parentPort,workerData} from 'node:worker_threads'
import {decodeStudy,encodeStudy} from '../../src/coop/handoff.ts'
import {timeline} from '../../src/coop/timeline.ts'

const study=await decodeStudy(workerData)
const t=timeline(study)
parentPort!.postMessage({wire:await encodeStudy(study),sources:t.sources,reports:t.reports,
  cursor:t.cursor,initial:t.initial,frames:Array.from({length:t.count},(_,i)=>t.frame(i))})
