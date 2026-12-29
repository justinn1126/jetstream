// Planar water reflections: the scene is drawn again from a camera mirrored across sea level.
import * as THREE from './three.module.min.js';

const qn = new THREE.Quaternion(), qc = new THREE.Quaternion();

/**
 * Reflects an orientation across the plane with unit normal n, using the quaternion sandwich n q n*
 * with n as a pure quaternion. For a horizontal plane this turns (x, y, z, w) into (-x, y, -z, w).
 * The result is still a proper rotation, so triangle winding is unchanged.
 */
export function reflectQuaternion(q, n, out = new THREE.Quaternion()) {
  qn.set(n.x, n.y, n.z, 0);
  qc.copy(qn).conjugate();
  return out.copy(qn).multiply(q).multiply(qc).normalize();
}

const UP = new THREE.Vector3(0, 1, 0);

export class PlanarReflection {
  constructor() {
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.camera = new THREE.PerspectiveCamera();
    this.matrix = new THREE.Matrix4();       // world -> reflection texture coordinates
    this.plane = new THREE.Plane();
    this.clip = new THREE.Vector4();
    this.q = new THREE.Vector4();
  }
  setSize(w, h) {
    w = Math.max(2, w >> 1); h = Math.max(2, h >> 1);
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
  }
  render(renderer, scene, camera, hidden) {
    const cam = this.camera;
    cam.fov = camera.fov; cam.aspect = camera.aspect; cam.near = camera.near; cam.far = camera.far;
    cam.position.set(camera.position.x, -camera.position.y, camera.position.z);
    reflectQuaternion(camera.quaternion, UP, cam.quaternion);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);

    // Oblique near plane: clip everything under the water without extra shader variants.
    this.plane.set(UP, -0.3).applyMatrix4(cam.matrixWorldInverse);
    const c = this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const e = cam.projectionMatrix.elements;
    this.q.set((Math.sign(c.x) + e[8]) / e[0], (Math.sign(c.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    c.multiplyScalar(2 / c.dot(this.q));
    e[2] = c.x; e[6] = c.y; e[10] = c.z + 1; e[14] = c.w;

    const was = hidden.map((o) => o.visible);
    hidden.forEach((o) => { o.visible = false; });
    const prev = renderer.getRenderTarget(), alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);      // alpha 0 marks "sky": the water shader supplies it
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setClearColor(0x000000, alpha);
    renderer.setRenderTarget(prev);
    hidden.forEach((o, i) => { o.visible = was[i]; });
  }
}
