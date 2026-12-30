import {packedRobot} from './packedRobot.mjs'
import {defineConfig} from 'vite'
import {viteSingleFile} from 'vite-plugin-singlefile'

export default defineConfig({
  root:'assembly',base:'./',
  plugins:[packedRobot(),viteSingleFile()],assetsInclude:['**/*.bin'],
  build:{target:'es2022',reportCompressedSize:false,chunkSizeWarningLimit:4096,
    rollupOptions:{onwarn(warn,log){if(warn.code!=='MODULE_LEVEL_DIRECTIVE')log(warn)}}}
})
