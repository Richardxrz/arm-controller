import {readFileSync} from 'node:fs'
import {constants, deflateSync} from 'node:zlib'
import {packRobot} from './robotCodec.mjs'
import {fileURLToPath} from 'node:url'

const appFile = path => readFileSync(new URL('../' + path, import.meta.url))
const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url)).replaceAll('\\', '/')
const geometry = '\0relay:geometry'
const fonts = '\0relay:fonts'

// Keep the same script name that the STEP loader resolves relative to index.html.
// Nothing else from public/ is copied to the website.
function cadScript() {
  const occt = ext => appFile('node_modules/occt-import-js/dist/occt-import-js.' + ext)
  const payload = {code:occt('js').toString('utf8'), wasm:deflateSync(occt('wasm'), {level:9}).toString('base64')}
  return '/* occt-import-js 0.0.23 / Open CASCADE. See notices/frontend */\nwindow.RelayCAD=' + JSON.stringify(payload) + ';\n'
}

// These are build-time adapters only. Fail loudly if a source decoder changes
// instead of silently treating bytes as an inline URI or shipping both copies.
function adapt(text, before, after) {
  if (text.split(before).length !== 2) throw new Error('请核对网页版的资源读取方式 · ' + before.split('\n')[0])
  return text.replace(before, after)
}

export function pagesAssets() {
  let resources
  return {
    name: 'relay-pages-assets',
    enforce: 'pre',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const style = html.indexOf('<style>')
        if (style < 0 || !html.slice(0,style).includes('<title>')) throw new Error('请核对网页元数据')
        return html.slice(0,style) + appFile('web/start.html').toString('utf8')
      }
    },
    buildStart() {
      const emit = (name, source) => {
        const ref = this.emitFile({type:'asset', name, source})
        return 'import.meta.ROLLUP_FILE_URL_' + ref
      }
      // Four compressed streams, two independently cacheable downloads.
      // The renderer chooses a detailed or software mesh after context creation.
      const robot = deflateSync(packRobot(appFile('src/robot.bin')), {
        level:9, memLevel:6, strategy:constants.Z_FILTERED
      })
      const scene = Buffer.concat([robot, appFile('src/studio.bin')])
      const detail = appFile('src/tool-view.bin')
      const meshes = Buffer.concat([detail, appFile('src/tool-lite.bin')])
      resources = {
        scene:emit('scene.bin',scene), meshes:emit('meshes.bin',meshes),
        robotEnd:robot.length, detailEnd:detail.length,
        sceneSize:scene.length, meshesSize:meshes.length,
        fonts:emit('han.css',appFile('src/han.css'))
      }
      this.emitFile({type:'asset', fileName:'Relay-CAD.js', source:cadScript()})
    },
    resolveId(id, importer) {
      if (id === 'virtual:relay-geometry') return geometry
      if (id === './han.css' && importer?.endsWith('/src/main.tsx')) return fonts
    },
    load(id) {
      if (id === geometry) {
        const r = resources
        return [
          'async function read(url,size) {',
          '  const response = await fetch(url)',
          '  if (!response.ok) throw Error("模型读取失败")',
          '  const bytes = new Uint8Array(await response.arrayBuffer())',
          '  if (bytes.length !== size) throw Error("模型数据不完整")',
          '  return bytes',
          '}',
          'const [scene,meshes] = await Promise.all([',
          '  read(' + r.scene + ',' + r.sceneSize + '),',
          '  read(' + r.meshes + ',' + r.meshesSize + ')',
          '])',
          'export const robot = scene.subarray(0,' + r.robotEnd + ')',
          'export const studio = scene.subarray(' + r.robotEnd + ')',
          'export const visual = meshes.subarray(0,' + r.detailEnd + ')',
          'export const lite = meshes.subarray(' + r.detailEnd + ')'
        ].join('\n')
      }
      if (id === fonts) {
        // One cached stylesheet for the existing small unicode ranges. The
        // initial page can paint in its system font without waiting for it.
        return [
          'const link=document.createElement("link")',
          'link.rel="stylesheet"',
          'link.fetchPriority="low"',
          'link.href=' + resources.fonts,
          'document.head.appendChild(link)'
        ].join('\n')
      }
    },
    transform(source,id) {
      if (!id.startsWith(sourceRoot) || !/\/src\/(model\.ts|studio\.ts|toolMesh\.ts|LoadPanel\.tsx)$/.test(id)) return
      let code = source.replaceAll('\r\n','\n')
      if (id.endsWith('/model.ts')) {
        code = adapt(code, "import modelUri from './robot.bin?inline'", "import {robot} from 'virtual:relay-geometry'\nimport {restoreRobot} from '../web/robotCodec.mjs'")
        code = adapt(code, "const packed=fromUri()\n  const bytes=modelUri.startsWith('data:application/zlib;')?unzlibSync(packed):packed",
          'const bytes=restoreRobot(unzlibSync(robot))')
        // The now unused fromUri() helper is removed by tree shaking.
      } else if (id.endsWith('/studio.ts')) {
        code = adapt(code, "import studioMap from './studio.bin?inline'", "import {studio as studioBytes} from 'virtual:relay-geometry'")
        code = adapt(code, [
          "const raw=atob(studioMap.slice(studioMap.indexOf(',')+1))",
          '  const packed=new Uint8Array(raw.length)',
          '  for(let k=0;k<raw.length;k++)packed[k]=raw.charCodeAt(k)',
          '  const bytes=unzlibSync(packed)'
        ].join('\n'), 'const bytes=unzlibSync(studioBytes)')
      } else if (id.endsWith('/toolMesh.ts')) {
        code = adapt(code, "import visual from './tool-view.bin?inline'\nimport lite from './tool-lite.bin?inline'",
          "import {visual,lite} from 'virtual:relay-geometry'")
        code = adapt(code, "Uint8Array.from(atob(data.slice(data.indexOf(',')+1)),x=>x.charCodeAt(0))", 'data')
      } else {
        code = adapt(code, './plates.webp?inline', './plates.webp?url')
      }
      return {code,map:null}
    }
  }
}

// Preload only the entry's static closure. Library, input diagnostics, themes
// and any other on-demand panels keep their own dynamic import boundaries.
export function preloadStartup() {
  return {
    name:'relay-pages-preload',
    enforce:'post',
    generateBundle: {
      order:'post',
      handler(_, bundle) {
        const files = Object.values(bundle)
        const main = files.find(f => f.type === 'chunk' && f.facadeModuleId?.endsWith('/src/main.tsx'))
        const index = bundle['index.html']
        if (!main || !index || typeof index.source !== 'string') this.error('网页入口没有生成')
        const seen = new Set()
        const links = []
        function visit(chunk) {
          if (!chunk || seen.has(chunk.fileName) || chunk.isEntry) return
          seen.add(chunk.fileName)
          links.push('<link rel="modulepreload" crossorigin href="./' + chunk.fileName + '">')
          for (const css of chunk.viteMetadata?.importedCss || []) {
            if (seen.has(css)) continue
            seen.add(css)
            links.push('<link rel="preload" as="style" crossorigin href="./' + css + '">')
          }
          for (const dependent of chunk.imports) visit(bundle[dependent])
        }
        visit(main)
        for (const f of files) {
          if (/^assets\/(scene|meshes)-[a-f0-9]+\.bin$/.test(f.fileName))
            links.push('<link rel="preload" as="fetch" crossorigin href="./' + f.fileName + '">')
        }
        index.source = index.source.replace('</head>',links.join('\n') + '\n</head>')
      }
    }
  }
}
