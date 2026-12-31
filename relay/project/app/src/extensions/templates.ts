import {decodeExtension,encodeExtension,type CardSpec,type ExtensionSpec,type Quantity} from './manifest.ts'

export const quantityText={temperature:'温度',humidity:'相对湿度',illuminance:'光照'}
export const displayText={summary:'数值',line:'趋势',range:'范围'}
export const statText={last:'末次',min:'最小值',max:'最大值',mean:'均值'}
export const tintText={teal:'青绿',blue:'海蓝',rose:'玫瑰',amber:'琥珀',slate:'岩灰'}

const make=(name:string,cards:CardSpec[]):ExtensionSpec=>
  decodeExtension(encodeExtension({format:'relay-extension',schema:1,name,cards}))

function defaultCard(quantity:Quantity):CardSpec{
  return {
    quantity,title:quantityText[quantity],display:'line',stat:'last',
    tint:quantity==='humidity'?'blue':quantity==='illuminance'?'amber':'teal'
  }
}

export const presets=Object.freeze([
  make('环境概览',[defaultCard('temperature'),defaultCard('humidity'),defaultCard('illuminance')]),
  make('温度复核',[
    {...defaultCard('temperature'),title:'温度趋势',tint:'rose'},
    {...defaultCard('temperature'),title:'平均温度',display:'range',stat:'mean',tint:'slate'},
    {...defaultCard('temperature'),title:'最高读数',display:'summary',stat:'max',tint:'amber'}
  ])
])

// 只为新模板分配显示名。模板不含设备标识、选中的通道、读数和文件名。
export function newTemplate(names:readonly string[]):ExtensionSpec{
  let name='我的观察',i=1
  const exists=new Set(names.map(n=>n.normalize('NFKC')))
  while(exists.has(name))name='我的观察 '+(++i)
  return make(name,[defaultCard('temperature')])
}
export function nextCard(cards:readonly CardSpec[]):CardSpec{
  const kinds:Quantity[]=['temperature','humidity','illuminance']
  const quantity=kinds.find(k=>!cards.some(card=>card.quantity===k))??kinds[cards.length%kinds.length]
  const value=defaultCard(quantity)
  let title=value.title,i=1
  while(cards.some(c=>c.title.normalize('NFKC').trim()===title))title=value.title+' '+(++i)
  return {...value,title}
}
