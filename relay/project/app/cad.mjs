// Build a local, replaceable, on-demand OCCT worker payload for file:// and qrc:.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {deflateSync} from 'node:zlib'
const read=f=>readFileSync(new URL('./node_modules/occt-import-js/dist/occt-import-js.'+f,import.meta.url))
const directory=new URL('./public/',import.meta.url)
mkdirSync(directory,{recursive:true})
const pack={code:read('js').toString('utf8'),wasm:deflateSync(read('wasm'),{level:9}).toString('base64')}
writeFileSync(new URL('Relay-CAD.js',directory),'/* occt-import-js 0.0.23 / Open CASCADE. See notices/frontend */\nwindow.RelayCAD='+JSON.stringify(pack)+';\n')
