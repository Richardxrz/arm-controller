// 单独的空白、格式控制符、组合符和空白盲文不能作为署名或依据。
// 只检查是否有可见内容，保留正常文字中的组合符、变体选择符和连接符。
export function hasVisibleText(text:string){
  return /[^\p{Z}\p{C}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u.test(text)
}

export async function readUtf8File(file:Blob,limit:number,tooLarge:string){
  const size=file.size
  if(size>limit)throw Error(tooLarge)
  if(!Number.isSafeInteger(size)||size<=0)throw Error('文件为空或大小无效')
  const bytes=await file.arrayBuffer()
  if(bytes.byteLength!==size)throw Error('读取不完整，请重新选择原文件')
  try{
    // 保留开头的 BOM，交由字符串入口统一处理一次。
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
  }catch{throw Error('文件不是有效的 UTF-8，可能已损坏。请检查原文件')}
}

// 以下字段和帧列属于 .relay 与 .relayclip 的整数约束。
const integerFields=new Set(['version','sampleHz','frame','incompleteFrom','opacity','wash'])
type List='frames'|'events'|'frameRow'|'eventRow'|'other'
type Scope={keys:Set<string>|null;key:string|null;list:List;column:number}

function listIn(parent:Scope|undefined):List{
  if(parent?.key==='frames'||parent?.key==='events')return parent.key
  if(parent?.list==='frames')return 'frameRow'
  if(parent?.list==='events')return 'eventRow'
  return 'other'
}

// 不把 2.0000000000000001 当作版本 2。按十进制小数位与指数检查整数，
// 仍接受 2.0、20e-1 等精确等价写法。普通读数保留 JSON 的双精度转换。
function checkNumber(token:string,scope:Scope|undefined){
  const integer=scope&&(scope.key!==null?integerFields.has(scope.key):
    scope.list==='eventRow'||(scope.list==='frameRow'&&scope.column===7))
  const value=Number(token)
  if(!Number.isFinite(value))throw Error('文件中的数值超出可读范围')
  if(!integer&&value!==0)return
  const exp=token.search(/[eE]/)
  const digits=exp<0?token:token.slice(0,exp)
  if(value===0){
    if(/[1-9]/.test(digits))throw Error('文件中的非零数值过小，无法保留')
    return
  }
  const dot=digits.indexOf('.')
  const places=(dot<0?0:digits.length-dot-1)-(exp<0?0:Number(token.slice(exp+1)))
  if(!Number.isSafeInteger(value)||(places>0&&/[1-9]/.test(digits.replace('.','').slice(-places))))
    throw Error('文件中的版本、序号或整数标记不准确')
}

// 文件大小由项目或片段入口限制。检查 JSON.parse 后无法恢复的原始键和数字写法，
// 不构造第二份帧数组。只为对象保留键集合，转义键按解码后的实际名称判重。
function inspectJson(text:string){
  const stack:Scope[]=[]
  let scope:Scope|undefined,containers=0,separators=0
  const malformed=()=>new SyntaxError()
  const excessive=()=>Error('文件嵌套过深或数据项过多')
  for(let i=0;i<text.length;){
    const c=text.charCodeAt(i++)
    if(c===34){ // 字符串
      const start=i-1
      let escaped=false
      while(i<text.length&&text.charCodeAt(i)!==34){
        if(text.charCodeAt(i++)===92){escaped=true;i++}
      }
      if(i>=text.length)throw malformed()
      const end=++i
      if(scope?.keys&&scope.key===null){
        if(end-start>1024||scope.keys.size>=1024)throw excessive()
        const key:string=escaped?JSON.parse(text.slice(start,end)):text.slice(start+1,end-1)
        if(scope.keys.has(key))throw Error('文件含有重复字段，无法确定应采用哪一项')
        scope.keys.add(key)
        scope.key=key
      }
    }else if(c===123||c===91){ // 对象或数组
      if(stack.length>=32||++containers>1_000_000)throw excessive()
      scope={keys:c===123?new Set():null,key:null,list:c===91?listIn(scope):'other',column:0}
      stack.push(scope)
    }else if(c===125||c===93){
      if(!scope||(c===125)!==!!scope.keys)throw malformed()
      stack.pop()
      scope=stack[stack.length-1]
    }else if(c===44){
      if(!scope)throw malformed()
      if(++scope.column>=16_384||++separators>4_000_000)throw excessive()
      scope.key=null
    }else if(c===45||(c>=48&&c<=57)){
      const start=i-1
      let decimal=false,exponent=false
      while(i<text.length){
        const d=text.charCodeAt(i)
        if(d===46)decimal=true
        else if(d===69||d===101)exponent=true
        else if((d<48||d>57)&&d!==43&&d!==45)break
        i++
      }
      // 简短整数及普通帧小数只由原生 JSON 解析器转换一次。
      if(i-start>2048)throw excessive()
      if(exponent||i-start>=310||((decimal||i-start>=16)&&scope&&
          (scope.key!==null||scope.list==='eventRow'||(scope.list==='frameRow'&&scope.column===7))))
        checkNumber(text.slice(start,i),scope)
    }
  }
  if(stack.length)throw malformed()
}

export function parseFileJson(value:string,invalid:string):unknown{
  const text=value.charCodeAt(0)===0xfeff?value.slice(1):value
  try{
    inspectJson(text)
    return JSON.parse(text)
  }catch(error){
    if(error instanceof SyntaxError)throw Error(invalid)
    throw error
  }
}
