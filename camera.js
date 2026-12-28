// Chase, cockpit, cinematic and free-look cameras, plus the 3D cockpit.
import * as THREE from './three.module.min.js';
import { height, clamp } from './terrain.js';

export const CAMERAS = ['chase', 'cockpit', 'cinematic', 'free'];
export const CAMERA_LABEL = { chase: 'CHASE', cockpit: 'COCKPIT', cinematic: 'CINEMATIC', free: 'FREE LOOK' };

const V = () => new THREE.Vector3();
const tmp = V(), tmp2 = V(), upv = V(), target = V();
const q = new THREE.Quaternion(), e = new THREE.Euler();

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'chase';
    this.look = { yaw: 0, pitch: 0 };
    this.free = { yaw: 2.4, pitch: 0.2, dist: 2 };
    this.follow = new THREE.Quaternion();
    this.cineTimer = 0; this.cineShot = 0;
    this.anchor = V();
    this.shakeAmount = 1;
    this.t = 0;
    this.idle = 0;
  }

  cycle() {
    this.mode = CAMERAS[(CAMERAS.indexOf(this.mode) + 1) % CAMERAS.length];
    this.cineTimer = 0; this.look.yaw = this.look.pitch = 0;
  }

  snap(flight) { this.follow.copy(flight.quat); this.look.yaw = this.look.pitch = 0; this.cineTimer = 0; }

  // plane: rendered aircraft position (origin-relative).
  update(dt, flight, plane, look, origin) {
    this.t += dt;
    const spec = flight.spec, cam = this.camera;
    const moving = Math.abs(look.x) + Math.abs(look.y) > 0.01;
    this.idle = moving ? 0 : this.idle + dt;
    let fov = 62;
    cam.up.set(0, 1, 0);

    if (this.mode === 'chase') {
      this.look.yaw -= look.x * dt * 2.6; this.look.pitch = clamp(this.look.pitch + look.y * dt * 1.8, -1.2, 1.3);
      if (this.idle > 1.2) { const k = Math.exp(-dt * 2.5); this.look.yaw *= k; this.look.pitch *= k; }
      this.follow.slerp(flight.quat, 1 - Math.exp(-dt * 6));
      const d = spec.cam;
      tmp.set(0, d * 0.22, d).applyEuler(e.set(-this.look.pitch, this.look.yaw, 0, 'YXZ')).applyQuaternion(this.follow);
      cam.position.copy(plane).add(tmp);
      upv.set(0, 1, 0).applyQuaternion(this.follow);
      // Blend toward the world vertical so the horizon tilts without flipping wildly.
      cam.up.set(0, 1, 0).lerp(upv, 0.65).normalize();
      target.set(0, d * 0.09, -d * 0.6).applyQuaternion(this.follow).multiplyScalar(Math.abs(this.look.yaw) > 0.3 ? 0.15 : 1).add(plane);
      cam.lookAt(target);
      fov = 62 + Math.min(14, flight.speed / 50) + flight.boost * 8;
    } else if (this.mode === 'cockpit') {
      this.look.yaw = clamp(this.look.yaw - look.x * dt * 2.4, -2.4, 2.4);
      this.look.pitch = clamp(this.look.pitch - look.y * dt * 1.8, -0.8, 1.1);
      if (this.idle > 1.5) { const k = Math.exp(-dt * 4); this.look.yaw *= k; this.look.pitch *= k; }
      cam.position.fromArray(spec.eye).applyQuaternion(flight.quat).add(plane);
      q.setFromEuler(e.set(this.look.pitch, this.look.yaw, 0, 'YXZ'));
      cam.quaternion.copy(flight.quat).multiply(q);
      fov = 72 + flight.boost * 4;
    } else if (this.mode === 'free') {
      this.free.yaw -= look.x * dt * 2.2;
      this.free.pitch = clamp(this.free.pitch + look.y * dt * 1.6, -1.4, 1.45);
      this.free.dist = clamp(this.free.dist + ((this.zoomOut || 0) - (this.zoomIn || 0)) * dt * 1.5, 0.6, 12);
      const d = spec.cam * this.free.dist * 0.6;
      tmp.set(0, 0, d).applyEuler(e.set(-this.free.pitch, this.free.yaw, 0, 'YXZ'));
      cam.position.copy(plane).add(tmp);
      cam.lookAt(plane);
      fov = 58;
    } else {
      // Cinematic: alternates fly-by, orbit and wing shots.
      this.cineTimer -= dt;
      const speed = flight.speed, len = spec.length;
      const worldDist = tmp.copy(flight.pos).sub(this.anchor).length();
      if (this.cineTimer <= 0 || (this.cineShot === 0 && worldDist > Math.max(260, speed * 3.5))) {
        this.cineShot = (this.cineShot + 1) % 3;
        this.cineTimer = 6.5;
        const side = Math.random() < 0.5 ? -1 : 1;
        tmp2.set(0, 0, -1).applyQuaternion(flight.quat);
        this.anchor.copy(flight.pos).addScaledVector(tmp2, Math.max(len * 3, speed * 2.2));
        this.anchor.x += -tmp2.z * side * len * 1.6; this.anchor.z += tmp2.x * side * len * 1.6;
        this.anchor.y += len * (Math.random() - 0.3);
        this.side = side;
      }
      if (this.cineShot === 0) {
        cam.position.set(this.anchor.x - origin.x, this.anchor.y, this.anchor.z - origin.z);
        fov = clamp(2 * Math.atan(len * 2.2 / cam.position.distanceTo(plane)) * 180 / Math.PI, 14, 65);
      } else if (this.cineShot === 1) {
        const a = this.t * 0.25 * this.side;
        cam.position.set(Math.cos(a) * len * 2.2, len * 0.45, Math.sin(a) * len * 2.2).add(plane);
        fov = 50;
      } else {
        cam.position.set(this.side * spec.span * 0.85, len * 0.14, len * 0.35).applyQuaternion(flight.quat).add(plane);
        fov = 62;
      }
      cam.lookAt(plane);
    }

    // Never let an external camera sink below the surface.
    if (this.mode !== 'cockpit') {
      const floor = Math.max(height(cam.position.x + origin.x, cam.position.z + origin.z), 0) + 2.5;
      if (cam.position.y < floor) { cam.position.y = floor; cam.lookAt(plane); }
    }

    const frac = flight.speed / spec.vmax;
    let shake = Math.pow(Math.max(0, frac - 0.45), 2) * 0.55 + flight.boost * 0.05;
    if (flight.stalled) shake += 0.25;
    if (flight.onGround) shake += Math.min(0.12, flight.speed / 500);
    shake *= this.shakeAmount * (this.mode === 'cockpit' ? 0.25 : this.mode === 'chase' ? 1 : 0.2);
    if (shake > 0.001) {
      const t = this.t * 37;
      cam.position.x += Math.sin(t * 1.3) * Math.sin(t * 0.7) * shake * 0.5;
      cam.position.y += Math.sin(t * 1.7) * Math.cos(t * 0.9) * shake * 0.5;
      cam.rotateZ(Math.sin(t * 1.1) * shake * 0.006);
    }
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov += (fov - cam.fov) * (this.mode === 'cinematic' ? 1 : Math.min(1, dt * 5));
      cam.updateProjectionMatrix();
    }
  }
}

// Cockpit drawn in its own pass so it never clips against the world.
export class Cockpit {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, 20);
    this.scene.add(new THREE.HemisphereLight(0xbfd6ff, 0x30281e, 1.4));
    this.key = new THREE.DirectionalLight(0xfff2dd, 1.6);
    this.scene.add(this.key);
    this.canvas = document.createElement('canvas'); this.canvas.width = 768; this.canvas.height = 256;
    this.g = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.fighter = this.build(false);
    this.liner = this.build(true);
    this.scene.add(this.fighter, this.liner);
    this.timer = 0;
  }

  build(liner) {
    const g = new THREE.Group();
    const frame = new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.6, metalness: 0.4 });
    const panel = new THREE.MeshStandardMaterial({ color: liner ? 0x3b4047 : 0x23262b, roughness: 0.75 });
    const box = (w, h, d, x, y, z, mat = frame, rx = 0, rz = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.rotation.set(rx, 0, rz); g.add(m); return m;
    };
    const beam = (a, b, r) => {
      const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), d = vb.clone().sub(va);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), frame);
      m.position.copy(va).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      g.add(m);
    };
    const screenMat = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(liner ? 1.05 : 0.72, liner ? 0.35 : 0.24), screenMat);
    screen.position.set(0, liner ? -0.47 : -0.43, -0.86); screen.rotation.x = -0.35;
    g.add(screen);
    if (liner) {
      box(3.2, 0.55, 0.12, 0, -0.55, -0.95, panel, -0.3);
      box(3.2, 0.07, 0.3, 0, -0.29, -1.0, frame, 0.05);
      box(1.3, 0.1, 1.2, 0, -0.95, -0.3, panel);
      for (const x of [-0.95, 0, 0.95]) beam([x * 1.12, -0.3, -1.1], [x * 0.8, 0.62, -0.75], x === 0 ? 0.012 : 0.05);
      beam([-1.1, 0.62, -0.72], [1.1, 0.62, -0.72], 0.07);
      for (const x of [-1, 1]) { beam([x * 1.55, -0.25, -0.4], [x * 1.1, 0.62, -0.72], 0.06); box(0.2, 0.9, 2, x * 1.7, -0.75, 0, panel); }
      for (const x of [-0.12, 0.12]) box(0.04, 0.22, 0.05, x, -0.72, -0.5, frame, -0.5);
    } else {
      box(1.15, 0.42, 0.08, 0, -0.5, -0.93, panel, -0.35);
      box(1.2, 0.05, 0.2, 0, -0.29, -0.95, frame, 0.1);
      for (const x of [-1, 1]) {
        box(0.34, 0.1, 1.5, x * 0.62, -0.55, -0.25, panel, 0, x * 0.12);
        beam([x * 0.6, -0.33, -1.05], [x * 0.3, 0.36, -0.9], 0.022);
        beam([x * 0.6, -0.33, -1.05], [x * 0.85, -0.38, 0.3], 0.035);
        for (let i = 0; i < 6; i++) box(0.04, 0.03, 0.04, x * 0.58, -0.48, -0.55 + i * 0.13, new THREE.MeshBasicMaterial({ color: i % 3 ? 0x1d6b4a : 0x8a6a1a }));
      }
      beam([-0.3, 0.36, -0.9], [0.3, 0.36, -0.9], 0.022);
      box(0.05, 0.2, 0.05, 0, -0.62, -0.45, frame, 0.25);
    }
    return g;
  }

  draw(flight, rings) {
    const g = this.g, W = 768, H = 256;
    g.fillStyle = '#05080a'; g.fillRect(0, 0, W, H);
    const bank = flight.bankAngle, pitch = flight.pitchAngle;
    // Attitude indicator
    g.save(); g.beginPath(); g.rect(264, 8, 240, 240); g.clip();
    g.translate(384, 128); g.rotate(-bank); g.translate(0, pitch * 220);
    g.fillStyle = '#2a6fb5'; g.fillRect(-500, -900, 1000, 900);
    g.fillStyle = '#7a5230'; g.fillRect(-500, 0, 1000, 900);
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(-500, 0); g.lineTo(500, 0);
    for (let d = -60; d <= 60; d += 10) if (d) { const y = -d * Math.PI / 180 * 220; g.moveTo(-30, y); g.lineTo(30, y); }
    g.stroke(); g.restore();
    g.strokeStyle = '#ffd54a'; g.lineWidth = 5; g.beginPath(); g.moveTo(324, 128); g.lineTo(364, 128); g.lineTo(384, 144); g.lineTo(404, 128); g.lineTo(444, 128); g.stroke();
    const text = (label, value, x, y) => {
      g.fillStyle = '#6f8b99'; g.font = '18px monospace'; g.fillText(label, x, y);
      g.fillStyle = '#7dffb0'; g.font = 'bold 34px monospace'; g.fillText(value, x, y + 34);
    };
    g.textAlign = 'left';
    text('AIRSPEED KT', Math.round(flight.speed * 1.944), 24, 40);
    text('THROTTLE', Math.round(flight.throttle * 100) + '%', 24, 118);
    text('HEADING', String(Math.round(flight.heading) % 360).padStart(3, '0'), 24, 196);
    text('ALT FT', Math.round(flight.pos.y * 3.281), 540, 40);
    text('V/S FPM', Math.round(flight.vel.y * 196.85 / 10) * 10, 540, 118);
    text('GEAR', flight.gearDown ? 'DOWN' : 'UP', 540, 196);
    this.tex.needsUpdate = true;
  }

  update(dt, flight, worldCamera, sunDir, night) {
    this.fighter.visible = flight.spec.cockpit === 'fighter';
    this.liner.visible = !this.fighter.visible;
    this.camera.aspect = worldCamera.aspect; this.camera.fov = worldCamera.fov; this.camera.updateProjectionMatrix();
    // The camera only rotates by the look offset; the cockpit is fixed to the airframe.
    this.camera.quaternion.copy(flight.quat).invert().multiply(worldCamera.quaternion);
    this.key.position.copy(sunDir).applyQuaternion(q.copy(flight.quat).invert());
    this.key.intensity = 1.8 * (1 - night) + 0.1;
    this.timer -= dt;
    if (this.timer <= 0) { this.timer = 0.08; this.draw(flight); }
  }
}
