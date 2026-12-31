import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'

function install(t:TestContext,key:string,value:unknown){
  const previous=Object.getOwnPropertyDescriptor(globalThis,key)
  Object.defineProperty(globalThis,key,{value,configurable:true})
  t.after(()=>{
    if(previous)Object.defineProperty(globalThis,key,previous)
    else Reflect.deleteProperty(globalThis,key)
  })
}

test('桌面桥接受 Linux，保留既有平台与其他系统降级，不暴露多余信息',async t=>{
  const noop=()=>{}
  const relay={platformInfo:{} as unknown,stream:{connect:noop},saved:{connect:noop},begin:noop}
  install(t,'window',{
    qt:{webChannelTransport:{}},
    QWebChannel:class {
      constructor(_transport:unknown,ready:(channel:object)=>void){ready({objects:{relay}})}
    }
  })
  install(t,'document',{
    createElement(tag:string){assert.equal(tag,'script');return {}},
    head:{appendChild(script:{onload:()=>void}){script.onload()}}
  })
  const {startBridge,getPlatformInfo}=await import('../src/bridge.ts?platform-test-qt')
  startBridge(()=>false,noop,noop,noop,noop,noop,{recording:()=>false,paused:noop,resumed:noop})
  const base={appVersion:'1.2.3',qtVersion:'6.8.1',architecture:'x86_64',serialPort:false}
  for(const platform of ['linux','windows','macos','other']){
    const expected={...base,platform}
    relay.platformInfo={...expected,extra:'synthetic'}
    const info=await getPlatformInfo()
    assert.deepEqual(info,expected)
    assert.equal(Object.isFrozen(info),true)
  }
  const arm={...base,platform:'linux',architecture:'arm64',serialPort:true}
  relay.platformInfo=arm
  assert.deepEqual(await getPlatformInfo(),arm)
  for(const invalid of [{platform:'Linux'},{platform:'unknown'},{serialPort:1},{architecture:'unknown'}]){
    relay.platformInfo={...arm,...invalid}
    assert.equal(await getPlatformInfo(),null)
  }
})

test('普通网页不根据浏览器平台猜测桌面能力',async t=>{
  install(t,'window',{location:{protocol:'file:'}})
  install(t,'navigator',{get platform(){throw Error('不应读取浏览器平台')}})
  const {getPlatformInfo}=await import('../src/bridge.ts?platform-test-browser')
  assert.equal(await getPlatformInfo(),null)
})
