import * as T from 'three'
// Interpolate azimuth explicitly. Looking straight down, a shortest 3-D arc
// followed by lookAt(up=Y) otherwise dumps a quarter-turn into the last frame.
export function orbitPath(from:T.Vector3,to:T.Vector3){
  const start=new T.Spherical().setFromVector3(from)
  const end=new T.Spherical().setFromVector3(to)
  const raw=end.theta-start.theta
  const arc=Math.atan2(Math.sin(raw),Math.cos(raw))
  const tilt=end.phi-start.phi
  const point=new T.Vector3()
  const span=368+Math.min(255,Math.hypot(arc,tilt)*118)
  return {span,at:(k:number)=>point.setFromSphericalCoords(1,start.phi+tilt*k,start.theta+arc*k)}
}
// Measure real time, not a count of frames. If the first draw itself is
// late, keep a single intermediate view instead of stretching the whole path.
export function progress(span:number,origin=performance.now()){
  let previous=0
  return (now:number,skip:boolean)=>{
    if(skip||previous===1)return previous=1
    const t=T.MathUtils.clamp((now-origin)/span,0,1)
    const eased=t*t*t*(10+t*(-15+6*t))
    return previous=Math.max(previous,previous<.05?Math.min(.5,eased):eased)
  }
}

/** Camera-space envelope for an orthographic preset. Keep its original seat
 * until a visible part approaches the edge. Growing without shrinking avoids
 * an oscillating zoom when a preview alternates between poses. */
export function expandFrame(camera:T.OrthographicCamera,size:T.Vector3,box:T.Box3,topTools:boolean){
  const dx=(camera.right-camera.left)*.445
  const dy=(camera.top-camera.bottom)*(topTools ? .405 : .432)
  if(box.isEmpty()||box.min.x>=-dx&&box.max.x<=dx&&box.min.y>=-dy&&box.max.y<=dy)return null
  const x0=Math.min(-size.x/2,box.min.x),x1=Math.max(size.x/2,box.max.x)
  const y0=Math.min(-size.y/2,box.min.y),y1=Math.max(size.y/2,box.max.y)
  return {offset:new T.Vector3((x0+x1)/2,(y0+y1)/2,0).applyQuaternion(camera.quaternion),
    size:new T.Vector3(x1-x0,y1-y0,size.z)}
}
