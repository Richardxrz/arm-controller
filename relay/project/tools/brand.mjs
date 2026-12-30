// Render the application's vector mark into native icon containers without external dependencies.
import {writeFileSync} from 'node:fs'
import {deflateSync,crc32} from 'node:zlib'
const be=v=>{const b=Buffer.alloc(4);b.writeUInt32BE(v,0);return b}
const chunk=(id,data)=>{
  const payload=Buffer.concat([Buffer.from(id),data])
  return Buffer.concat([be(data.length),payload,be(crc32(payload))])
}
function png(n){
  const rgba=Buffer.alloc(n*(n*4+1))
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    let a=0,fg=0
    for(let i=0;i<4;i++)for(let j=0;j<4;j++){
      const u=(x+(i+.5)/4)*48/n,v=(y+(j+.5)/4)*48/n
      const corner=Math.hypot(Math.max(0,Math.abs(u-24)-12),Math.max(0,Math.abs(v-24)-12))
      if(corner>11)continue
      a++
      if(v<11||v>37)continue
      const l=u-(37-v)*14.2/26
      if((l>=5&&l<13.1)||(l>=17&&l<25.1)||(l>=29&&u<=42.6-(37-v)*.544))fg++
    }
    const index=y*(n*4+1)+1+x*4
    if(a){
      const f=fg/a
      for(let k=0;k<3;k++)rgba[index+k]=Math.round([22,61,101][k]*(1-f)+[236,245,253][k]*f)
      rgba[index+3]=Math.round(a*255/16)
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([be(n),be(n),Buffer.from([8,6,0,0,0])])),chunk('IDAT',deflateSync(rgba)),chunk('IEND',Buffer.alloc(0))])
}
const sizes=[16,32,48,64,128,256],icons=sizes.map(png),head=Buffer.alloc(6+16*sizes.length)
head.writeUInt16LE(1,2);head.writeUInt16LE(sizes.length,4)
let offset=head.length
icons.forEach((buf,i)=>{
  const n=6+i*16
  head[n]=head[n+1]=sizes[i]%256
  head.writeUInt16LE(1,n+4);head.writeUInt16LE(32,n+6)
  head.writeUInt32LE(buf.length,n+8);head.writeUInt32LE(offset,n+12)
  offset+=buf.length
})
writeFileSync('native/relay.ico',Buffer.concat([head,...icons]))
writeFileSync('native/relay.png',icons.at(-1))
const table=[['icp4',16],['icp5',32],['icp6',64],['ic07',128],['ic08',256],['ic09',512],['ic10',1024]]
const items=Buffer.concat(table.map(([tag,n])=>{const b=png(n);return Buffer.concat([Buffer.from(tag),be(8+b.length),b])}))
writeFileSync('native/relay.icns',Buffer.concat([Buffer.from('icns'),be(items.length+8),items]))
