import assert from 'node:assert/strict'
import {test} from 'node:test'
import {defaultLayout,LayoutStore,panelIds,parseLayout,presetIds,presetLayout,revealPanel,sameLayout,selectedPreset,togglePanel,
  type PanelId,type WorkbenchLayout} from '../src/layout.ts'
import {gridAreas,hiddenPanels,keySplit,moveSplit,planLayout,setSplit,type WorkspaceSize} from '../src/layoutGrid.ts'

const size=(width=1440,viewportHeight=900):WorkspaceSize=>({
  width,viewportWidth:width,height:viewportHeight-112,viewportHeight,
  padding:Math.min(29,Math.max(14,width*.0155)),gap:14
})
const base=defaultLayout()
const restore=(value:unknown)=>parseLayout(JSON.parse(JSON.stringify(value)))
test('默认布局保留原始工作台，所有预设可独立导入和精确恢复',()=>{
  assert.deepEqual(base.visible,panelIds)
  assert.equal(hiddenPanels(base),'')
  const plan=planLayout(base,size())
  assert.equal(plan.stock,true)
  assert.equal(plan.docked,false)
  assert.equal(gridAreas(plan),'"scene joints" "chart events"')
  assert.deepEqual(plan.grips.map(g=>[g.key,g.sign,Math.round(g.value)]),[['sideWidth',-1,324],['secondaryHeight',-1,221]])
  for(const key of presetIds){
    const item=presetLayout(key)
    assert.equal(selectedPreset(item),key)
    assert.deepEqual(restore(item),item)
  }
  assert.equal(gridAreas(planLayout(presetLayout('demo'),size())),'"scene"')
  assert.equal(gridAreas(planLayout(presetLayout('input'),size())),'"devices scene joints" "monitor chart events"')
  assert.equal(gridAreas(planLayout(presetLayout('analysis'),size())),'"chart joints" "chart events"')
  assert.equal(gridAreas(planLayout(presetLayout('model'),size())),'"scene joints"')
})
test('拒绝异常数据、未知字段、面板重复与不可用的尺寸',()=>{
  for(const value of [null,undefined,{},[],true,'daily',{...base,version:2},
    {...base,visible:[]},{...base,visible:['scene','scene']},{...base,visible:['scene','unknown']},
    {...base,visible:['__proto__']},{...base,visible:{length:1,0:'chart'}},
    {...base,side:'top'},{...base,secondary:'left'},{...base,inputs:'hidden'},{...base,extra:true},
    {...base,sideWidth:Infinity},{...base,inputWidth:'22'},{...base,secondaryHeight:-1},
    {...base,inputWidth:0},{...base,secondaryHeight:100},{...base,sideWidth:NaN}
  ])assert.throws(()=>parseLayout(value),/工作台/)
  assert.deepEqual(parseLayout({...base,visible:[...base.visible].reverse()}),base)
  const custom={...base,sideWidth:26.35,inputWidth:21,secondaryHeight:18.2}
  assert.deepEqual(restore(custom),custom)
})
test('草稿不污染已存内容，只有真正提交的新值触发写入和工程通知',()=>{
  let writes=0,events=0,saved=''
  const storage={getItem:()=>saved,setItem:(_key:string,value:string)=>{writes++;saved=value}}
  const app=new LayoutStore(storage),first=app.snapshot()
  assert.equal(Object.isFrozen(first),true)
  assert.equal(Object.isFrozen(first.visible),true)
  const off=app.subscribe(()=>events++)
  app.replace({...base,visible:[...panelIds].reverse()})
  assert.equal(app.snapshot(),first)
  assert.equal(events+writes,0)
  const grip=planLayout(first,size()).grips[0]
  let draft=first
  for(let i=1;i<45;i++)draft=moveSplit(first,grip,-i)
  assert.equal(writes+events,0)
  assert.notEqual(first.sideWidth,draft.sideWidth)
  app.replace(draft)
  app.replace(restore(draft))
  assert.equal(writes,1)
  assert.equal(events,1)
  assert.deepEqual(new LayoutStore(storage).snapshot(),draft)
  assert.throws(()=>app.replace({...draft,visible:[]}))
  assert.equal(events,1)
  assert.deepEqual(app.snapshot(),draft)
  off();app.replace(defaultLayout())
  assert.equal(writes,2)
  assert.equal(events,1)
})
test('损坏或受限的浏览器存储不影响新工程的选择和还原',()=>{
  let broken='{"version":'
  const app=new LayoutStore({getItem:()=>broken,setItem:()=>{throw Error('blocked')}})
  assert.ok(sameLayout(app.snapshot(),base))
  assert.equal(broken,'{"version":')
  app.replace(presetLayout('demo'))
  assert.ok(app.temporary)
  assert.equal(selectedPreset(app.snapshot()),'demo')
  broken='x'.repeat(4096)
  assert.deepEqual(new LayoutStore({getItem:()=>broken,setItem:()=>{}}).snapshot(),base)
  const locked=new LayoutStore({getItem:()=>{throw Error('denied')},setItem:()=>{throw Error('denied')}})
  locked.replace(app.snapshot())
  assert.deepEqual(locked.snapshot(),app.snapshot())
})
test('只有最后一个面板不能关闭，重新打开恢复原顺序',()=>{
  const limited=presetLayout('demo')
  assert.equal(togglePanel(limited,'scene'),limited)
  let state=limited
  for(const id of [...panelIds].reverse())if(id!=='scene')state=togglePanel(state,id)
  assert.deepEqual(state,base)
  assert.deepEqual(togglePanel(togglePanel(base,'scene'),'scene'),base)
  const one=togglePanel(togglePanel(limited,'chart'),'scene')
  assert.equal(gridAreas(planLayout(one,size())),'"chart"')
  assert.equal(hiddenPanels(one),'devices scene joints monitor events')
  assert.ok(planLayout(one,size(390,650),true).areas.flat().includes('events'))
})
test('反向布局拖拽符合物理方向，键盘支持细调、加速、边界和自动还原',()=>{
  for(const side of ['left','right'] as const)for(const secondary of ['top','bottom'] as const){
    const original={...presetLayout('input'),side,secondary}
    const {grips}=planLayout(original,size(1560,960))
    assert.equal(grips.length,3)
    for(const grip of grips){
      const plus=grip.axis==='x'?'ArrowRight':'ArrowDown'
      const other=grip.axis==='x'?'ArrowDown':'ArrowRight'
      const origin=grip.key==='sideWidth'?side==='left':grip.key==='inputWidth'?side==='right':secondary==='top'
      assert.equal(grip.sign,origin?1:-1)
      assert.equal(moveSplit(original,grip,0),original)
      assert.equal(keySplit(original,grip,other),null)
      assert.equal(keySplit(original,grip,'Escape'),null)
      assert.deepEqual(keySplit(original,grip,plus),moveSplit(original,grip,8))
      assert.deepEqual(keySplit(original,grip,plus,true),moveSplit(original,grip,24))
      assert.deepEqual(keySplit(original,grip,'Home'),setSplit(original,grip,-1e6))
      assert.deepEqual(keySplit(original,grip,'End'),setSplit(original,grip,1e6))
      const moved=moveSplit(original,grip,8)
      assert.ok((moved[grip.key]!*grip.span/100-grip.value)*grip.sign>7.9)
      assert.deepEqual(keySplit(moved,grip,'Enter'),original)
      assert.equal(setSplit(original,grip,NaN),original)
    }
  }
})
test('宽度缩小后保留原比例，无额外可拖拽列，跨行面板不被分隔线覆盖',()=>{
  const config={...presetLayout('input'),sideWidth:48,inputWidth:24,secondaryHeight:69}
  const large=planLayout(config,size(1800,1080))
  for(const [width,height] of [[390,670],[740,520],[741,740],[920,640],[1440,605]]){
    const small=planLayout(config,size(width,height))
    assert.equal(small.grips.length,0)
    assert.ok(small.docked)
  }
  assert.deepEqual(planLayout(config,size(1800,1080)),large)
  const analysis=planLayout(presetLayout('analysis'),size())
  assert.equal(analysis.grips.find(g=>g.axis==='y')?.column,'2 / 3')
  const noChart=planLayout(togglePanel(presetLayout('input'),'chart'),size())
  assert.deepEqual(noChart.grips.filter(g=>g.axis==='y').map(g=>g.column),['1 / 2','3 / 4'])
})

function rectangle(rows:PanelId[][],item:PanelId){
  const cells=rows.flatMap((row,y)=>row.flatMap((id,x)=>id===item?[{x,y}]:[]))
  const xs=cells.map(c=>c.x),ys=cells.map(c=>c.y)
  return cells.length===(Math.max(...xs)-Math.min(...xs)+1)*(Math.max(...ys)-Math.min(...ys)+1)
}
test('63 种非空面板组合，方向、悬浮/固定、常见屏宽和极端尺寸均无空列、非法网格或越界分隔线',()=>{
  let count=0
  for(let mask=1;mask<=63;mask++)for(const side of ['left','right'] as const)
    for(const secondary of ['top','bottom'] as const)for(const inputs of ['floating','docked'] as const)
      for(const pct of [null,1,99]){
        const config:WorkbenchLayout={...base,visible:panelIds.filter((_,i)=>mask&(1<<i)),
          side,secondary,inputs,sideWidth:pct,inputWidth:pct,secondaryHeight:pct}
        for(const dims of [size(320,620),size(545,730),size(546,620),size(740,720),
          size(741,520),size(1000,900),size(1001,641),size(1440,900),size(1920,1080),size(3840,2160)]){
          const plan=planLayout(config,dims),rows=plan.areas
          assert.ok(rows.length>0&&rows[0].length>0)
          assert.ok(rows.every(row=>row.length===rows[0].length))
          const expected=config.visible.filter(id=>plan.docked||id!=='monitor'&&id!=='devices')
          assert.deepEqual(new Set(rows.flat()),new Set(expected))
          for(const id of expected)assert.ok(rectangle(rows,id),gridAreas(plan))
          assert.doesNotMatch(plan.columns+plan.rows,/NaN|undefined|Infinity|(^| )-/)
          assert.ok(plan.centerWidth>0)
          for(const g of plan.grips){
            assert.ok(g.min<=g.value&&g.value<=g.max)
            assert.ok(g.span>g.max)
            if(g.axis==='x')assert.ok(+g.column>=2&&+g.column<=rows[0].length)
            else{
              assert.equal(rows.length,2)
              const [from,to]=g.column.split(' / ').map(Number)
              for(let i=from-1;i<to-1;i++)assert.notEqual(rows[0][i],rows[1][i])
            }
          }
          count++
        }
      }
  assert.equal(count,15120)
})

test('临时显示命令目标时不覆写布局或通知项目，已有面板不重复添加',()=>{
  for(const key of presetIds){
    const app=new LayoutStore(null)
    app.replace(presetLayout(key))
    const stored=app.snapshot()
    let writes=0
    app.subscribe(()=>writes++)
    for(const panel of ['chart','scene'] as const){
      const temp=revealPanel(stored,panel)
      assert.ok(temp.visible.includes(panel))
      assert.equal(revealPanel(temp,panel),temp)
      assert.equal(app.snapshot(),stored)
      assert.equal(writes,0)
      assert.deepEqual(restore(temp),temp)
      for(const dims of [size(320),size(800),size(1440)])assert.ok(planLayout(temp,dims).areas.flat().includes(panel))
    }
  }
})
