import {defineConfig} from 'vite'
import {observationSource} from './observationSource.mjs'
import {versionMarker} from './versionMarker.mjs'
import {pagesAssets, preloadStartup} from './web/pipeline.mjs'

// GitHub Pages only. The desktop and file:// builds keep vite.config.ts.
export default defineConfig({
  mode: 'web',
  base: './',
  publicDir: false,
  plugins: [versionMarker(),observationSource(),pagesAssets(), preloadStartup()],
  build: {
    outDir: 'dist-web',
    target: 'es2022',
    reportCompressedSize: false,
    chunkSizeWarningLimit: 1024,
    rollupOptions: {
      onwarn(warn, log) { if (warn.code !== 'MODULE_LEVEL_DIRECTIVE') log(warn) },
      output: {
        hashCharacters: 'hex',
        entryFileNames: 'assets/[name]-[hash:12].js',
        chunkFileNames: 'assets/[name]-[hash:12].js',
        assetFileNames: 'assets/[name]-[hash:12][extname]',
        manualChunks(id) {
          if (id === '\0relay:geometry') return 'geometry'
          if (id.includes('/node_modules/three/')) return 'three'
          if (/\/node_modules\/(?:react(?:-dom)?|scheduler|motion(?:-dom|-utils)?|framer-motion|lucide-react)\//.test(id))
            return 'interface'
        }
      }
    }
  }
})
