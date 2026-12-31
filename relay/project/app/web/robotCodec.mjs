// REL2 graphics stream only. The header and per-block counts are unchanged.
// For each lane, place the low bytes together, then any high bytes. Deltas
// wrap at the word boundary; no floating-point conversion or quantization.
function transform(src, move) {
  const view = new DataView(src.buffer,src.byteOffset,src.byteLength)
  if (src.length < 4 || view.getUint32(0,true) !== 0x324c4552) throw Error('预览模型编码不匹配')
  const out = new Uint8Array(src.length)
  out.set(src.subarray(0,4))
  let at = 4
  function block(count, lanes, word) {
    const end = at + count * lanes * word
    if (end > src.length) throw Error('预览模型数据不完整')
    move(src,out,at,count,lanes,word)
    at = end
  }
  for (let part = 0; part < 7; part++) {
    if (at + 20 > src.length) throw Error('预览模型数据不完整')
    out.set(src.subarray(at,at+20),at)
    const n = view.getUint32(at,true)
    let m = 0
    for (let i = 4; i < 20; i += 4) m += view.getUint32(at+i,true)
    at += 20
    block(n,3,2)
    block(n,4,1)
    block(m,n < 65536 ? 1 : 2,2)
  }
  if (at !== src.length) throw Error('预览模型长度不匹配')
  return out
}

export function packRobot(bytes) {
  return transform(bytes,(src,out,start,count,lanes,word) => {
    const plane = count * lanes
    for (let lane = 0; lane < lanes; lane++) {
      let prev = 0, p = start + lane * count
      if (word === 1) {
        for (let i = start + lane, end = start + plane; i < end; i += lanes) {
          out[p++] = src[i] - prev
          prev = src[i]
        }
      } else {
        for (let i = start + 2*lane, end = start + 2*plane; i < end; i += 2*lanes) {
          const value = src[i] | (src[i+1] << 8)
          const delta = ((value - prev) << 16) >> 16
          const code = (delta << 1) ^ (delta >> 15)
          out[p] = code
          out[p + plane] = code >>> 8
          p++
          prev = value
        }
      }
    }
  })
}

export function restoreRobot(bytes) {
  return transform(bytes,(src,out,start,count,lanes,word) => {
    const plane = count * lanes
    for (let lane = 0; lane < lanes; lane++) {
      let prev = 0, p = start + lane * count
      if (word === 1) {
        for (let i = start + lane, end = start + plane; i < end; i += lanes) {
          prev = (prev + src[p++]) & 255
          out[i] = prev
        }
      } else {
        for (let i = start + 2*lane, end = start + 2*plane; i < end; i += 2*lanes) {
          const code = src[p] | (src[p + plane] << 8)
          p++
          prev = (prev + ((code >>> 1) ^ -(code & 1))) & 65535
          out[i] = prev
          out[i+1] = prev >>> 8
        }
      }
    }
  })
}
