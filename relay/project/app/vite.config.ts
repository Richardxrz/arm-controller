import {packedRobot} from './packedRobot.mjs'
import {defineConfig} from 'vite'
import {versionMarker} from './versionMarker.mjs'
import {viteSingleFile} from 'vite-plugin-singlefile'

export default defineConfig({
  base: './',
  plugins: [versionMarker(),packedRobot(),viteSingleFile()],
  assetsInclude: ['**/*.bin'],
  build: {rollupOptions:{onwarn(warn,log){if(warn.code!=='MODULE_LEVEL_DIRECTIVE')log(warn)}},target:'es2022', reportCompressedSize:false, chunkSizeWarningLimit:4096},
})
