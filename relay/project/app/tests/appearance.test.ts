import test from 'node:test'
import assert from 'node:assert/strict'
import {appearanceTokens,collection,original,skies,validLook,accents,contrast,darkFor,sameLook,studio,legacyLook,highlights,hasArt} from '../src/appearance.ts'
import {finishes} from '../src/finish.ts'

test('六套外观与原有八种材质独立，损坏的本机设置不会成为 CSS',()=>{
  assert.equal(skies.length,6)
  const start=original()
  for(const wall of skies){
    const template=collection[wall].look
    assert.ok(validLook(template))
    assert.ok(Object.hasOwn(finishes,template.finish))
    for(const finish of Object.keys(finishes)){
      assert.ok(validLook({...template,finish}))
    }
  }
  for(const fake of [null,'dark',{},undefined,0,[],...[
    {wall:'constructor'},{wall:'__proto__'},{scheme:'red'},{accent:'url(test)'},{accent:'#aaa'},
    {opacity:49},{opacity:NaN},{opacity:90.5},{finish:'toString'},{sky:1}
  ].map(o=>({...start,...o}))])assert.ok(!validLook(fake))
  assert.notEqual(start,original())
  assert.ok(sameLook(start,original()))
  assert.ok(!sameLook({...start,opacity:50},start))
  assert.equal(darkFor({...start,scheme:'auto'},true),true)
  assert.equal(darkFor({...start,scheme:'auto'},false),false)
  assert.equal(darkFor({...start,scheme:'dark'},false),true)
})
test('极端自定义颜色也保持面板与强调按钮文字对比度',()=>{
  for(const wall of skies)for(const dark of [true,false]){
    for(const accent of [...accents,'#ffffff','#ffff00','#000000','#00ffff','#777777','#ff00ff']){
      const t=appearanceTokens({...collection[wall].look,accent},dark)
      for(const [x,y] of [['--text','--panel'],['--accent','--panel'],['--on-accent','--accent'],['--faint','--panel'],['--on-primary','--primary']]){
        assert.ok(contrast(t[x],t[y])>=4.5,[wall,dark,accent,x,y,t[x],t[y],contrast(t[x],t[y])].join(' '))
      }
    }
  }
})

test('浅色默认柔光，绝无外部贴图。素灰、原版和深色相互独立',()=>{
  const backgrounds=new Set()
  for(const wall of skies){
    const look=collection[wall].look
    const image=appearanceTokens(look,false)['--stage']
    assert.equal(image,studio(wall))
    assert.equal(hasArt(look,false),false)
    assert.equal(hasArt(look,true),true)
    assert.doesNotMatch(image,/url\(|NaN|undefined/)
    backgrounds.add(image)
    assert.equal(appearanceTokens({...look,sky:false},false)['--stage'],studio('sakura',0))
    assert.equal(appearanceTokens({...look,wash:100},true)['--stage'],appearanceTokens(look,true)['--stage'])
  }
  assert.equal(backgrounds.size,6)
  assert.ok(!sameLook(original(),legacyLook()))
  assert.ok(sameLook(original(),{...original(),art:false,glints:true,wash:70}))
  assert.equal(hasArt(legacyLook(),false),true)
})
test('交互高光只跟随半透明玻璃。已知的旧主题能安全还原',()=>{
  const initial=original()
  assert.ok(highlights(initial))
  assert.ok(!highlights({...initial,material:'mist'}))
  assert.ok(!highlights({...initial,material:'solid'}))
  assert.ok(!highlights({...initial,opacity:100}))
  assert.ok(!highlights({...initial,glints:false}))
  for(const change of [{art:'0'},{glints:'false'},{wash:1.5},{wash:-1},{wash:101},{wash:null}])
    assert.ok(!validLook({...initial,...change}))
})
