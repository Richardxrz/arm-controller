// Synthetic visual demonstration. It is never transmitted to a motor.
import {writeFileSync} from 'node:fs'
import {asCSV} from '../app/src/signal.ts'
const keyframes=[
  [0, -16,22,16,-26,-12,6],
  [2, -1,19,11,-15,-8,21],
  [4, 12,28,20,-35,-22,36],
  [6, 4,34,19,-27,-14,12],
  [8, -10,26,9,-23,-5,-10],
  [10,-19,18,12,-28,-9,-26],
  [12,-25,25,25,-19,-21,-13],
  [14,-22,30,22,-18,-16,15],
  [16,-16,22,16,-26,-12,6]
]
const clip=[]
for(let i=0;i<=1600;i++){
  const t=i*.01
  const j=Math.min(Math.floor(t/2),keyframes.length-2),a=keyframes[j],b=keyframes[j+1]
  const k=(t-a[0])/2
  const s=k*k*k*(10-15*k+6*k*k)
  clip.push({t,v:a.slice(1).map((v,n)=>v+(b[n+1]-v)*s)})
}
writeFileSync(process.argv[2]||'Relay-demo.csv',asCSV(clip))
