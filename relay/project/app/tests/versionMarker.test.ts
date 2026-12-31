import {test} from 'node:test'
import assert from 'node:assert/strict'
import {versionMarker,checkedVersion} from '../versionMarker.mjs'
import {version} from '../src/version.ts'

const lock=(v:string)=>({version:v,packages:{'':{version:v}}})
const source=(v:string)=>"export const version='"+v+"'\n"
test('离线版和网页使用相同的前端版本标记',()=>{
  const inject=versionMarker().transformIndexHtml.handler
  const page=inject('<head><meta charset="utf-8" /></head>')
  assert.ok(page.includes('name="relay-version" content="'+version+'"'))
  assert.throws(()=>inject(page))
  assert.throws(()=>inject('<head></head>'))
  assert.throws(()=>inject('<meta charset="utf-8" /><meta charset="utf-8" />'))
})
test('构建阻止混用旧版号和越界的资源版本',()=>{
  const v='1.20.99'
  assert.equal(checkedVersion({version:v},lock(v),source(v)),v)
  assert.throws(()=>checkedVersion({version:v},lock('1.2.0'),source(v)))
  assert.throws(()=>checkedVersion({version:v},{...lock('1.2.0'),version:v},source(v)))
  assert.throws(()=>checkedVersion({version:v},lock(v),source('1.2.0')))
  for(const bad of ['1.2','01.0.0','1.2.65536','1.2.3-beta','1.2.3\n','1.2.3.4']) {
    assert.throws(()=>checkedVersion({version:bad},lock(bad),source(bad)))
  }
})
