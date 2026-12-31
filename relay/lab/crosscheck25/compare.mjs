// 在空白结果目录运行。示例使用内置合成记录，输出二进制语料和行号索引。
import {createStudy,encodeStudy,decodeStudy} from '../../project/app/src/coop/handoff.ts'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const corpus=[]
const list=[]
let yes=0
async function add(name,body){
  const bytes=Buffer.from('RELAYCOOP1 '+createHash('sha256').update(body).digest('hex')+'\n'+body)
  let ok=true
  try{await decodeStudy(bytes)}catch{ok=false}
  yes+=Number(ok)
  const head=Buffer.alloc(5)
  head.writeUInt32BE(bytes.length)
  head.writeUInt8(+ok,4)
  corpus.push(head,bytes)
  list.push(name)
}
const anchor=i=>({referenceLine:i,localLine:i,uncertaintyMs:0})
const policy={minSpanMs:1,maxDriftPpm:100,maxResidualMs:0,wanderMs:0,maxSeparationMs:0}
const rows=Array.from({length:8},(_,i)=>({time:i,value:i/10,line:i+1,sequence:(i-3)>>>0}))
const groups=[{anchors:[anchor(1),anchor(4),anchor(8)],checks:[anchor(2),anchor(3),anchor(5),anchor(7)],maxSeparationMs:0}]
const sel=unit=>({source:{origin:'demo',kind:'text',channels:[{unit,current:null,points:rows}]},
    maxGapMs:100,quantity:unit==='lx'?'illuminance':'temperature',channel:0,groups:unit==='lx'?groups:[]})
const mini=Buffer.from(await encodeStudy(createStudy([sel('C'),sel('lx')],policy))).toString().split('\n').slice(1)
const sample=readFileSync(new URL('../../输入示例/environment.relaycoop',import.meta.url),'utf8').split('\n').slice(1)
for(const lines of [mini,sample]){
  const data=lines.map(s=>JSON.parse(s))
  async function modify(name,fn){
    const doc=structuredClone(data)
    fn(doc)
    await add(name,doc.map(x=>JSON.stringify(x)).join('\n'))
  }
  const body=lines.join('\n')
  await add('unchanged',body)
  for(const item of ['0','-0','0.0','123','1e-07','1e-7','1e-9','2e-10','5e-324','1e-324','1e+21','1e+20','1e21','0.1','1.0000000000000001','9007199254740990','9007199254740991','9007199254740992','4e+308','""','null','true','[]','{}','[1]','0,0','0,"raw":1','0,"minSpanMs":10']){
    await add('span-raw '+item,body.replace(/"minSpanMs":[^,]+/,'"minSpanMs":'+item))
    await add('value-raw '+item,body.replace(/("points":\[\[[^,]+,)[^,]+/,'$1'+item))
  }
  for(let i=1;i<data.length;i++){
    const fields=[-Number.MAX_SAFE_INTEGER,Number.MIN_VALUE,0,1e-15,1e-7,0.1,1,99,Number.MAX_SAFE_INTEGER]
    for(const field of ['count','slot','firstMs','maxGapMs','quantity']){
      for(const v of [...fields,'temperature','illuminance','humidity','C','A','B',null])
        await modify(i+' '+field+' '+v,d=>d[0].lanes[i-1][field]=v)
    }
    for(const kind of ['log','serial','text','pad','test',null])
      await modify(i+' kind '+kind,d=>d[i].kind=kind)
    for(const unit of ['%','°C','K','°F','C','lx','W','V','Pa','',null])
      await modify(i+' unit '+unit,d=>d[i].channels[0].unit=unit)
    for(let j=0;j<data[i].channels[0].points.length;j++){
      const p=data[i].channels[0].points[j]
      for(let k=0;k<6;k++){
        for(const v of [-1,0,1,3,3.01,4,Number.MIN_VALUE,Number.MAX_SAFE_INTEGER,0xffffffff,null]){
          await modify([i,j,k,v].join(' '),d=>d[i].channels[0].points[j][k]=v)
        }
      }
      for(const width of [2,3,4,5,6])await modify(i+' '+j+' width '+width,d=>d[i].channels[0].points[j].length=width)
    }
    for(const [g,group] of data[0].lanes[i-1].groups.entries()){
      for(const key of ['anchors','checks']){
        for(const [j,p] of group[key].entries()){
          for(const field of ['referenceLine','localLine','uncertaintyMs']){
            for(const v of [p[field]-1,p[field]+1,0,0.5,Number.MIN_VALUE,0x7fffffff,Number.MAX_SAFE_INTEGER]){
              await modify([i,g,key,j,field,v].join(' '),d=>d[0].lanes[i-1].groups[g][key][j][field]=v)
            }
          }
        }
      }
    }
  }
}
for (const unit of ['C','°C','K','°F']){
  for(const kind of ['text','serial'])for(const origin of ['demo','snapshot']){
    for(let negative=0;negative<8;negative++)for(const field of ['same','sequence','cut','value','line','time']){
      const plan=JSON.parse(mini[0])
      plan.lanes[1].groups=[]
      plan.lanes[1].quantity='temperature'
      plan.lanes[1].firstMs=-137.5
      const copy=JSON.parse(mini[1])
      copy.kind=kind
      copy.origin=origin
      copy.channels[0].unit=unit
      const last=copy.channels[0].points.at(-1)
      if(field==='sequence')last[4]++
      if(field==='cut')last[3]=1
      if(field==='value')last[1]=-0.1
      if(field==='line')last[2]++
      if(field==='time')last[0]+=1
      let raw=JSON.stringify(copy)
      if(negative&1)raw=raw.replace('"points":[[0,','"points":[[-0,')
      if(negative&2)raw=raw.replace(',0,1,0,',',-0,1,0,')
      if(negative&4)raw=raw.replace(',4,0,0]',',4,0,-0]')
      await add(['copies',unit,kind,origin,negative,field].join(' '),[JSON.stringify(plan),mini[1],raw].join('\n'))
      const lane2=structuredClone(plan.lanes[1])
      plan.lanes[1].quantity='illuminance'
      lane2.slot='C'
      plan.lanes.push(lane2)
      await add(['A vs C',unit,kind,origin,negative,field].join(' '),[JSON.stringify(plan),mini[1],mini[2],raw].join('\n'))
    }
  }
}
writeFileSync('cases.bin',Buffer.concat(corpus),{flag:'wx'})
writeFileSync('cases.log',list.map((s,i)=>(i+1)+' '+s).join('\n'),{flag:'wx'})
console.log('TS',list.length,'cases',yes,'accepted',list.length-yes,'rejected')
