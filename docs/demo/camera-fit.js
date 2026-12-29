// 按每块网格的局部包围盒取景。保留透视深度和画幅，轨道控制器被手动操作后让出视角。
'use strict';
function createArmFraming(root, camera, controls, direction, minDistance) {
  const forward = direction.clone().normalize();
  const right = new THREE.Vector3().crossVectors(camera.up, forward).normalize();
  const up = new THREE.Vector3().crossVectors(forward, right).normalize();
  const p = new THREE.Vector3();
  let adjusted = false, initialized = false, last = 0, distance = 0;
  const parts = [];
  controls.addEventListener('start', () => { adjusted = true; });
  function measure() {
    parts.length = 0;
    root.traverse(mesh => {
      if (!mesh.isMesh || !mesh.visible || !mesh.geometry) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox;
      if (!box || box.isEmpty()) return;
      const corners = [];
      for (let i = 0; i < 8; ++i) corners.push(new THREE.Vector3(
        i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
      parts.push({mesh,corners});
    });
    initialized = false;
  }
  function update(force = false) {
    if (adjusted || !parts.length || !Number.isFinite(camera.aspect) || camera.aspect <= 0) return;
    const now = performance.now();
    if (!force && now - last < 38) return;
    const dt = Math.max(0, now - last);
    last = now;
    root.updateMatrixWorld(true);
    const ky = Math.tan(camera.fov * Math.PI / 360) * .86, kx = ky * camera.aspect;
    let x0=Infinity, y0=Infinity, z0=Infinity, x1=-Infinity, y1=-Infinity, z1=-Infinity;
    for (const {mesh,corners} of parts) for (const point of corners) {
      p.copy(point).applyMatrix4(mesh.matrixWorld);
      const x=p.dot(right), y=p.dot(up), z=p.dot(forward);
      x0=Math.min(x0,x-kx*z); x1=Math.max(x1,x+kx*z);
      y0=Math.min(y0,y-ky*z); y1=Math.max(y1,y+ky*z);
      z0=Math.min(z0,z); z1=Math.max(z1,z);
    }
    const center = right.clone().multiplyScalar((x0+x1)*.5)
      .addScaledVector(up,(y0+y1)*.5).addScaledVector(forward,(z0+z1)*.5);
    const t = force || !initialized ? 1 : 1 - Math.exp(-dt/240);
    controls.target.lerp(center,t);
    const x=controls.target.dot(right), y=controls.target.dot(up), z=controls.target.dot(forward);
    const needed = Math.max(minDistance,Math.max(x1-x,x-x0)/kx-z,Math.max(y1-y,y-y0)/ky-z,z1-z+.05);
    distance = Math.max(needed, distance+(needed-distance)*t*.5);
    if (force || !initialized) distance = needed;
    camera.position.copy(controls.target).addScaledVector(forward,distance);
    initialized = true;
  }
  function reset() {
    adjusted = false;
    update(true);
    controls.update();
  }
  return {measure, update, reset};
}
