import {readFileSync} from 'node:fs'
import {deflateSync} from 'node:zlib'

// Leave the source and standalone engineering exporters byte-for-byte unchanged.
export function packedRobot() {
  return {
    name:'relay-pack-geometry',enforce:'pre',
    load(id) {
      if(!id.replaceAll('\\','/').endsWith('/src/robot.bin?inline'))return null
      const bytes=deflateSync(readFileSync(id.split('?')[0]),{level:9})
      return 'export default '+JSON.stringify('data:application/zlib;base64,'+bytes.toString('base64'))
    }
  }
}
