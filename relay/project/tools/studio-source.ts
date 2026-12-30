import * as T from '../app/node_modules/three/build/three.module.js'
// A compact photographic studio: two tall strip cards, ceiling diffuser,
// horizon flags and a broad fill. Only the reflected light reaches the model.
export function studio(renderer:T.WebGLRenderer){
  const room=new T.Scene()
  room.background=new T.Color(.064,.073,.083)
  const plate=new T.PlaneGeometry()
  const materials:T.MeshBasicMaterial[]=[]
  function card(x:number,y:number,z:number,w:number,h:number,power:number,warm=0){
    const m=new T.MeshBasicMaterial({color:new T.Color(power*(1+warm),power,power*(1-warm)),side:T.DoubleSide,toneMapped:false})
    materials.push(m)
    const mesh=new T.Mesh(plate,m)
    mesh.position.set(x,y,z)
    mesh.lookAt(0,0,0);mesh.scale.set(w,h,1)
    room.add(mesh)
  }
  card(-2,7,1,12,8,2.36,.018)
  card(-6,2.2,2,3.1,9,6.7,.045)
  card(-6,2,-1,1.05,9,3.8,.04)
  card(4.5,3,-3.8,4.4,8,5.5,-.091)
  card(-2,1,-8,7,3,1.5,-.082)
  card(7,-.6,1,4,4,.35,-.076)
  card(0,-5,-.1,24,20,.46,-.05)
  card(2,.9,6,7,5,1.135,.016)
  card(5.1,.3,5.9,1.5,6,3.73,-.05)
  card(3,-1,4,7,.88,.135)
  const spec=new T.PMREMGenerator(renderer)
  const map=spec.fromScene(room,.025,.1,50,{size:64})
  plate.dispose();materials.forEach(m=>m.dispose());spec.dispose()
  return map
}
