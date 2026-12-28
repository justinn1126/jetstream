// Aircraft specifications and procedurally modelled airframes. Nose points to -Z.
import * as THREE from './three.module.min.js';
import { hash } from './terrain.js';

// vmax/vstall in m/s, thrust in m/s^2, rates in rad/s.
export const AIRCRAFT = [
  { id: 'kestrel', name: 'VX-16 Kestrel', class: 'Modern fighter', desc: 'Agile single-engine fighter. The best all-rounder.',
    vmax: 590, vstall: 68, thrust: 9.5, boost: 17, roll: 3.8, pitch: 1.55, yaw: 0.55, maxG: 9, response: 6, gear: 2.3, length: 15, span: 10, cam: 24, eye: [0, 1.15, -4.2], cockpit: 'fighter' },
  { id: 'wraith', name: 'SR-X Wraith', class: 'Stealth', desc: 'Faceted stealth jet. Fast, stable and hard to stall.',
    vmax: 640, vstall: 72, thrust: 9, boost: 15, roll: 2.8, pitch: 1.3, yaw: 0.45, maxG: 7.5, response: 4.5, gear: 2.3, length: 18, span: 14, cam: 29, eye: [0, 1.2, -5.0], cockpit: 'fighter' },
  { id: 'meridian', name: 'Meridian 800', class: 'Commercial airliner', desc: 'Twin-engine airliner. Smooth, heavy and patient.',
    vmax: 270, vstall: 62, thrust: 3.4, boost: 4.6, roll: 0.75, pitch: 0.42, yaw: 0.22, maxG: 2.5, response: 1.8, gear: 5.2, length: 42, span: 38, cam: 70, eye: [-0.8, 1.3, -17.8], cockpit: 'liner' },
  { id: 'atlas', name: 'C-40 Atlas', class: 'Cargo', desc: 'Four-engine high-wing freighter with short-field manners.',
    vmax: 215, vstall: 52, thrust: 3.2, boost: 4.2, roll: 0.62, pitch: 0.4, yaw: 0.22, maxG: 2.5, response: 1.4, gear: 4.6, length: 38, span: 44, cam: 74, eye: [-0.8, 1.7, -15.6], cockpit: 'liner' },
  { id: 'aurora', name: 'X-91 Aurora', class: 'Experimental', desc: 'Hypersonic lifting-body prototype. Extremely fast, demanding to land.',
    vmax: 1150, vstall: 98, thrust: 14, boost: 30, roll: 3.0, pitch: 1.15, yaw: 0.4, maxG: 10, response: 5, gear: 2.6, length: 23, span: 11, cam: 34, eye: [0, 1.35, -6.6], cockpit: 'fighter' },
  { id: 'swift', name: 'XF-3 Swift', class: 'Experimental canard', desc: 'Forward-swept research jet with wild roll and pitch rates.',
    vmax: 520, vstall: 60, thrust: 10, boost: 18, roll: 4.8, pitch: 1.95, yaw: 0.7, maxG: 9.5, response: 8, gear: 2.3, length: 15, span: 11, cam: 24, eye: [0, 1.15, -4.0], cockpit: 'fighter' },
];

function panelTextures() {
  const mk = (draw, srgb) => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    draw(c.getContext('2d'));
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const lines = (g, style) => {
    g.strokeStyle = style; g.lineWidth = 1;
    for (let i = 0; i <= 256; i += 64) { g.beginPath(); g.moveTo(0, i + 0.5); g.lineTo(256, i + 0.5); g.stroke(); }
    for (let i = 0; i < 24; i++) { const x = (hash(i, 1, 3) * 16 | 0) * 16 + 0.5, y = (hash(i, 2, 3) * 4 | 0) * 64; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 64); g.stroke(); }
  };
  const map = mk((g) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 40; i++) { const v = 225 + hash(i, 9, 2) * 30 | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect((hash(i, 1, 2) * 8 | 0) * 32, (hash(i, 2, 2) * 8 | 0) * 32, 32, 32); }
    lines(g, 'rgba(30,30,35,0.45)');
  }, true);
  // Green channel drives roughness, blue channel drives metalness.
  const rm = mk((g) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const r = 200 + hash(x, y, 4) * 55 | 0, m = 215 + hash(x, y, 5) * 40 | 0;
      g.fillStyle = `rgb(0,${r},${m})`; g.fillRect(x * 16, y * 16, 16, 16);
    }
    lines(g, 'rgb(0,255,60)');
  });
  return { map, rm };
}

let tex;
function materials(body, accent, metal, rough) {
  tex ||= panelTextures();
  const std = (color, m, r, extra) => new THREE.MeshStandardMaterial({ color, metalness: m, roughness: r, map: tex.map, metalnessMap: tex.rm, roughnessMap: tex.rm, ...extra });
  return {
    body: std(body, metal, rough, { side: THREE.DoubleSide }),
    accent: std(accent, metal, rough, { side: THREE.DoubleSide }),
    dark: std(0x22262b, 0.7, 0.45),
    nozzle: new THREE.MeshStandardMaterial({ color: 0x6b5d52, metalness: 0.95, roughness: 0.35, side: THREE.DoubleSide }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0c1a26, metalness: 0.9, roughness: 0.04, clearcoat: 1, transparent: true, opacity: 0.92 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.9 }),
    strut: new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.9, roughness: 0.3 }),
  };
}

// Skin a fuselage through cross sections [z, halfWidth, halfHeight, yOffset, squareness].
function loft(sections, mat, seg = 20) {
  const pos = [], uv = [], idx = [];
  sections.forEach(([z, w, h, y = 0, e = 1], s) => {
    for (let i = 0; i <= seg; i++) {
      const a = i / seg * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
      pos.push(Math.sign(c) * Math.pow(Math.abs(c), e) * w, y + Math.sign(sn) * Math.pow(Math.abs(sn), e) * h, z);
      uv.push(i / seg * 4, z / 5);
    }
    if (s < sections.length - 1) for (let i = 0; i < seg; i++) {
      const a = s * (seg + 1) + i, b = a + seg + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

// A thin slab from a planform polygon given as [x, z] pairs, lying in the XZ plane.
function slab(points, thick, mat, y = 0) {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick * 0.4, bevelEnabled: true, bevelSize: thick * 0.8, bevelThickness: thick * 0.3, bevelOffset: -thick * 0.8, bevelSegments: 2 });
  g.rotateX(Math.PI / 2).translate(0, thick * 0.2, 0);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 5, uv.getY(i) / 5);
  const m = new THREE.Mesh(g, mat); m.position.y = y; return m;
}

// Mirrored pair of wings with an optional dihedral angle.
function wings(parent, pts, thick, mat, y = 0, dihedral = 0) {
  for (const s of [-1, 1]) {
    const w = slab(pts.map(([x, z]) => [x * s, z]), thick, mat, y);
    w.rotation.z = dihedral * s;
    parent.add(w);
  }
}

// A hinged control surface. Positive angle moves the trailing edge down.
function flap(parent, list, x0, x1, z0, z1, chord, y, mat, type, side) {
  const pivot = new THREE.Group();
  pivot.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
  const skew = (z1 - z0) / 2;
  const hw = (x1 - x0) / 2;
  const m = slab([[-hw, -skew], [hw, skew], [hw, skew + chord], [-hw, -skew + chord]], 0.08, mat);
  pivot.add(m); parent.add(pivot);
  list.push({ pivot, type, side, axis: 'x' });
}

function fin(parent, list, x, z, height, chord, sweep, cant, mat, accent) {
  const pivot = new THREE.Group();
  pivot.position.set(x, 0.6, z);
  pivot.rotation.z = -cant;
  const f = slab([[0, 0], [height, sweep], [height, sweep + chord * 0.35], [0, chord * 0.78]], 0.14, mat);
  f.rotation.z = Math.PI / 2;
  pivot.add(f);
  const tip = slab([[height * 0.8, sweep * 0.8 + 0.1], [height * 0.93, sweep * 0.93 + 0.1], [height * 0.93, sweep + chord * 0.36], [height * 0.8, sweep * 0.8 + chord * 0.45]], 0.18, accent);
  tip.rotation.z = Math.PI / 2;
  pivot.add(tip);
  const rud = new THREE.Group();
  rud.position.set(0, height * 0.45, chord * 0.62 + sweep * 0.3);
  const r = slab([[-height * 0.32, -sweep * 0.3], [height * 0.32, sweep * 0.3], [height * 0.32, sweep * 0.3 + chord * 0.2], [-height * 0.32, -sweep * 0.3 + chord * 0.25]], 0.1, mat);
  r.rotation.z = Math.PI / 2;
  rud.add(r); pivot.add(rud);
  list.push({ pivot: rud, type: 'rudder', side: 1, axis: 'y' });
  parent.add(pivot);
}

const FLAME_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const FLAME_FRAG = `varying vec2 vUv; uniform float uPower, uTime, uBoost;
void main(){
  float t = vUv.y;
  float diamonds = 0.65 + 0.35 * sin(t * 34.0 - uTime * 6.0) * uBoost;
  float flick = 0.9 + 0.1 * sin(uTime * 61.0 + t * 20.0);
  vec3 hot = mix(vec3(0.5,0.65,1.0), vec3(1.0,0.42,0.1), smoothstep(0.1, 0.75, t));
  float a = pow(1.0 - t, 1.6) * uPower * diamonds * flick;
  gl_FragColor = vec4(hot * a * (1.5 + uBoost * 3.5), 1.0);
}`;

function engineFx(parent, fx, x, y, z, radius, hot) {
  const uniforms = { uPower: { value: 0 }, uTime: { value: 0 }, uBoost: { value: 0 } };
  const flames = new THREE.Group();
  flames.position.set(x, y, z);
  for (const [r, l] of [[radius * 0.85, 1], [radius * 0.45, 0.65]]) {
    const g = new THREE.CylinderGeometry(r * 0.15, r, 1, 14, 1, true).translate(0, 0.5, 0);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms, vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    m.rotation.x = Math.PI / 2; m.scale.y = l; flames.add(m);
  }
  const glow = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.8, 16), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  glow.position.set(x, y, z - 0.12);
  parent.add(flames, glow);
  fx.push({ flames, glow, uniforms, radius, hot });
}

function nozzle(parent, x, y, z, r, mats) {
  const n = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r, 1.2, 18, 1, true).rotateX(Math.PI / 2), mats.nozzle);
  n.position.set(x, y, z); parent.add(n);
}

function gearLeg(model, gears, x, y, z, length, wheel, mats, dual) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  const strut = new THREE.Mesh(new THREE.CylinderGeometry(wheel * 0.22, wheel * 0.22, length - wheel, 8), mats.strut);
  strut.position.y = -(length - wheel) / 2;
  pivot.add(strut);
  for (const s of dual ? [-1, 1] : [0]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(wheel, wheel, wheel * 0.55, 16).rotateZ(Math.PI / 2), mats.tire);
    w.position.set(s * wheel * 0.55, -(length - wheel), 0);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(wheel * 0.45, wheel * 0.45, wheel * 0.6, 10).rotateZ(Math.PI / 2), mats.strut);
    hub.position.copy(w.position);
    pivot.add(w, hub);
  }
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.06, length * 0.45, wheel * 1.8), mats.body);
  door.position.set(wheel * 0.9, -length * 0.25, 0);
  pivot.add(door);
  model.add(pivot);
  gears.push(pivot);
}

function canopy(parent, mats, z, w, h, l, y) {
  const c = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mats.glass);
  c.scale.set(w, h, l); c.position.set(0, y, z); parent.add(c);
  const frame = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 6, 24, Math.PI), mats.dark);
  frame.scale.set(w * 1.01, h * 1.01, 1); frame.position.set(0, y, z - l * 0.2); parent.add(frame);
}

const BUILD = {
  kestrel(m, mt, s, fx, gears) {
    m.add(loft([[-8, 0.02, 0.02, 0.05], [-7, 0.35, 0.3, 0.05], [-5.2, 0.7, 0.65, 0.1], [-2, 1.05, 0.85, 0.05], [1, 1.35, 0.8, 0, 0.8], [4.5, 1.15, 0.72, 0, 0.85], [6.5, 0.75, 0.7]], mt.body));
    m.add(loft([[-2.6, 0.6, 0.35, -0.75, 0.7], [-1.6, 0.7, 0.45, -0.75, 0.7], [3, 0.6, 0.35, -0.55]], mt.accent, 14));
    wings(m, [[0.9, -3.6], [5, 1.6], [5, 2.8], [0.9, 3.6]], 0.18, mt.body);
    wings(m, [[0.9, 4.2], [3.1, 5.9], [3.1, 6.9], [0.9, 6.6]], 0.12, mt.accent);
    wings(m, [[0.55, -5.4], [1.25, -2.8], [1.0, -2.2]], 0.08, mt.body);
    flap(m, s, 1.3, 4.6, 2.9, 2.3, 0.8, 0, mt.accent, 'aileron', 1); flap(m, s, -4.6, -1.3, 2.3, 2.9, 0.8, 0, mt.accent, 'aileron', -1);
    flap(m, s, 1.0, 3.0, 6.5, 6.7, 0.7, 0, mt.body, 'elevator', 1); flap(m, s, -3.0, -1.0, 6.7, 6.5, 0.7, 0, mt.body, 'elevator', -1);
    fin(m, s, 0, 2.6, 3.4, 3.6, 2.6, 0, mt.body, mt.accent);
    for (const x of [-5, 5]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 3, 8).rotateX(Math.PI / 2), mt.strut); p.position.set(x, 0, 2); m.add(p); }
    canopy(m, mt, -3.9, 0.52, 0.72, 1.9, 0.6);
    nozzle(m, 0, 0, 7, 0.75, mt); engineFx(m, fx, 0, 0, 7.4, 0.62);
    gearLeg(m, gears, 0, -0.5, -4.6, 1.8, 0.32, mt); gearLeg(m, gears, -1.3, -0.5, 1.2, 1.8, 0.42, mt); gearLeg(m, gears, 1.3, -0.5, 1.2, 1.8, 0.42, mt);
  },
  wraith(m, mt, s, fx, gears) {
    m.add(loft([[-9.5, 0.03, 0.02], [-7, 1.1, 0.38, 0, 1.6], [-3, 1.9, 0.75, 0, 1.6], [2, 2.6, 0.72, 0, 1.6], [6, 2.1, 0.45, 0, 1.6], [8, 1.2, 0.25, 0, 1.6]], mt.body, 8));
    wings(m, [[1.6, -4], [7, 2.6], [7, 3.6], [3.8, 4.4], [1.6, 6.4]], 0.16, mt.body);
    flap(m, s, 2.2, 6.4, 4.7, 3.5, 0.9, 0, mt.accent, 'aileron', 1); flap(m, s, -6.4, -2.2, 3.5, 4.7, 0.9, 0, mt.accent, 'aileron', -1);
    wings(m, [[1.5, 4.8], [4.4, 7.6], [4.4, 8.6], [1.5, 7.8]], 0.1, mt.accent);
    flap(m, s, 1.7, 4.2, 8.0, 8.6, 0.7, 0, mt.body, 'elevator', 1); flap(m, s, -4.2, -1.7, 8.6, 8.0, 0.7, 0, mt.body, 'elevator', -1);
    fin(m, s, -1.9, 3.4, 2.8, 3.4, 2.2, -0.55, mt.body, mt.accent); fin(m, s, 1.9, 3.4, 2.8, 3.4, 2.2, 0.55, mt.body, mt.accent);
    canopy(m, mt, -4.6, 0.6, 0.62, 2.1, 0.6);
    for (const x of [-0.95, 0.95]) {
      const lip = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.35, 1), mt.dark); lip.position.set(x, 0, 8); m.add(lip);
      engineFx(m, fx, x, 0, 8.55, 0.42);
    }
    gearLeg(m, gears, 0, -0.5, -5.2, 1.8, 0.34, mt); gearLeg(m, gears, -1.9, -0.5, 1.8, 1.8, 0.45, mt); gearLeg(m, gears, 1.9, -0.5, 1.8, 1.8, 0.45, mt);
  },
  meridian(m, mt, s, fx, gears) {
    m.add(loft([[-21, 0.05, 0.05, -0.4], [-20, 1.0, 0.9, -0.3], [-18, 1.9, 1.85, 0], [-15, 2.25, 2.25], [9, 2.25, 2.25], [15, 1.5, 1.6, 0.55], [21, 0.25, 0.35, 1.5]], mt.body, 28));
    for (const sx of [-1, 1]) {
      const windows = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.38, 24), mt.glass); windows.position.set(sx * 2.24, 0.45, -3); m.add(windows);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.45, 30), mt.accent); stripe.position.set(sx * 2.235, -0.25, -2); m.add(stripe);
    }
    const screen = loft([[-19.4, 1.25, 0.55, 0.62], [-18.2, 1.8, 0.75, 0.82], [-17.4, 2.0, 0.7, 0.8]], mt.glass, 24); m.add(screen);
    wings(m, [[2, -5], [19, 4.5], [19, 6.6], [8, 4.2], [2, 4.4]], 0.45, mt.body, -0.9, 0.09);
    for (const sx of [-1, 1]) {
      const let_ = slab([[0, 0], [2.4, 1.5], [2.4, 2.3], [0, 1.9]], 0.15, mt.accent); let_.rotation.z = Math.PI / 2; let_.position.set(sx * 19, 0.8, 4.6); m.add(let_);
      const nac = loft([[-6.4, 1.45, 1.45], [-5.6, 1.6, 1.6], [-2, 1.35, 1.35], [-1, 0.95, 0.95]], mt.accent, 24); nac.position.set(sx * 7.2, -2.3, 0); m.add(nac);
      const fan = new THREE.Mesh(new THREE.CircleGeometry(1.4, 24), mt.dark); fan.position.set(sx * 7.2, -2.3, -6.1); fan.rotation.y = Math.PI; m.add(fan);
      const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.9, 12).rotateX(-Math.PI / 2), mt.strut); spinner.position.set(sx * 7.2, -2.3, -6.3); m.add(spinner);
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.1, 3), mt.body); pylon.position.set(sx * 7.2, -0.95, -2.2); m.add(pylon);
      engineFx(m, fx, sx * 7.2, -2.3, -0.9, 0.8, false);
      flap(m, s, sx > 0 ? 11 : -18, sx > 0 ? 18 : -11, sx > 0 ? 3.9 : 6.0, sx > 0 ? 6.0 : 3.9, 1.0, sx * 14.5 * 0 + 0.4, mt.accent, 'aileron', sx);
      flap(m, s, sx > 0 ? 1.2 : -7.4, sx > 0 ? 7.4 : -1.2, sx > 0 ? 18.6 : 20.4, sx > 0 ? 20.4 : 18.6, 1.1, 0.9, mt.body, 'elevator', sx);
    }
    wings(m, [[0.8, 15.5], [7.8, 19.8], [7.8, 21], [0.8, 19.6]], 0.22, mt.body, 0.9, 0.08);
    fin(m, s, 0, 13.5, 8.2, 6.5, 5.8, 0, mt.accent, mt.body);
    gearLeg(m, gears, 0, -1.6, -15, 3.6, 0.6, mt, true); gearLeg(m, gears, -3.4, -1.6, 1.5, 3.6, 0.8, mt, true); gearLeg(m, gears, 3.4, -1.6, 1.5, 3.6, 0.8, mt, true);
  },
  atlas(m, mt, s, fx, gears, props) {
    m.add(loft([[-19, 0.1, 0.1, -0.6], [-17.5, 1.7, 1.5, -0.4], [-14, 2.8, 2.7], [6, 2.8, 2.7, 0, 0.75], [13, 1.7, 1.5, 1.4, 0.8], [19, 0.35, 0.4, 2.6]], mt.body, 28));
    const screen = loft([[-17.3, 1.4, 0.55, 0.75], [-16, 2.15, 0.85, 1.15], [-15, 2.35, 0.75, 1.25]], mt.glass, 20); m.add(screen);
    wings(m, [[0, -4], [22, -1.2], [22, 1], [0, 1.8]], 0.55, mt.body, 3.0, -0.035);
    for (const sx of [-1, 1]) {
      const pod = loft([[-2, 0.7, 1.0, 0, 0.9], [1, 1.0, 1.3, 0, 0.8], [7, 0.4, 0.5, 0.4]], mt.accent, 14); pod.position.set(sx * 2.7, -2.0, 0); m.add(pod);
      for (const x of [6.5, 12.5]) {
        const nac = loft([[-6, 0.45, 0.45], [-5, 0.85, 0.9], [-1, 0.75, 0.75], [1, 0.2, 0.2]], mt.accent, 16); nac.position.set(sx * x, 2.35 - x * 0.035, 0); m.add(nac);
        const prop = new THREE.Group(); prop.position.set(sx * x, 2.35 - x * 0.035, -6.2);
        for (let i = 0; i < 6; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.2, 0.06).translate(0, 1.2, 0), mt.dark); b.rotation.z = i * Math.PI / 3; prop.add(b); }
        const disc = new THREE.Mesh(new THREE.CircleGeometry(2.3, 24), new THREE.MeshBasicMaterial({ color: 0x777777, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
        prop.add(disc); m.add(prop); props.push(prop);
        engineFx(m, fx, sx * x, 2.35 - x * 0.035, 1.0, 0.3, false);
      }
      flap(m, s, sx > 0 ? 13 : -21.5, sx > 0 ? 21.5 : -13, sx > 0 ? 1.4 : 0.9, sx > 0 ? 0.9 : 1.4, 0.9, 2.4, mt.accent, 'aileron', sx);
      flap(m, s, sx > 0 ? 0.5 : -8, sx > 0 ? 8 : -0.5, sx > 0 ? 18.4 : 19.4, sx > 0 ? 19.4 : 18.4, 1.2, 10.1, mt.body, 'elevator', sx);
    }
    wings(m, [[0, 15.5], [8.5, 17.6], [8.5, 19], [0, 19.3]], 0.25, mt.body, 10.1);
    fin(m, s, 0, 11.5, 9.6, 6.5, 4.2, 0, mt.body, mt.accent);
    gearLeg(m, gears, 0, -1.8, -13, 2.8, 0.65, mt, true);
    for (const z of [-0.5, 2.8]) { gearLeg(m, gears, -2.7, -2.2, z, 2.4, 0.75, mt, true); gearLeg(m, gears, 2.7, -2.2, z, 2.4, 0.75, mt, true); }
  },
  aurora(m, mt, s, fx, gears) {
    m.add(loft([[-12.5, 0.05, 0.02], [-9, 0.7, 0.45], [-4, 1.35, 0.8, 0, 1.3], [3, 2.3, 0.85, 0, 1.5], [9, 2.5, 0.75, 0, 1.6], [10.5, 2.2, 0.6, 0, 1.6]], mt.body, 16));
    wings(m, [[0.7, -8], [2.6, 0], [5.5, 7], [5.5, 9.2], [2, 10]], 0.14, mt.accent);
    flap(m, s, 2.2, 5.3, 9.8, 9.2, 0.9, 0, mt.body, 'aileron', 1); flap(m, s, -5.3, -2.2, 9.2, 9.8, 0.9, 0, mt.body, 'aileron', -1);
    fin(m, s, -2.3, 5.5, 2.4, 4, 2.8, -0.3, mt.body, mt.accent); fin(m, s, 2.3, 5.5, 2.4, 4, 2.8, 0.3, mt.body, mt.accent);
    canopy(m, mt, -6.3, 0.48, 0.55, 2.0, 0.55);
    const intake = new THREE.Mesh(new THREE.BoxGeometry(3, 0.7, 8), mt.dark); intake.position.set(0, -0.85, 3); m.add(intake);
    for (const x of [-1.2, 0, 1.2]) { nozzle(m, x, 0, 10.8, 0.55, mt); engineFx(m, fx, x, 0, 11.3, 0.5); }
    for (const x of [-5.5, 5.5]) { const t = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.5, 2.6), mt.accent); t.position.set(x, 0, 8); m.add(t); }
    gearLeg(m, gears, 0, -0.6, -7, 2.0, 0.34, mt); gearLeg(m, gears, -2, -0.6, 4, 2.0, 0.45, mt); gearLeg(m, gears, 2, -0.6, 4, 2.0, 0.45, mt);
  },
  swift(m, mt, s, fx, gears) {
    m.add(loft([[-8.5, 0.02, 0.02], [-6, 0.45, 0.45, 0.05], [-2, 0.85, 0.8], [3, 1.1, 0.75, 0, 0.85], [6, 0.8, 0.65]], mt.body));
    wings(m, [[0.8, 1.4], [5.5, -1.0], [5.5, 0.1], [0.8, 4.8]], 0.15, mt.accent);
    wings(m, [[0.55, -5], [2.6, -3.7], [2.6, -3.1], [0.55, -3.3]], 0.1, mt.body);
    flap(m, s, 1.3, 5.1, 3.95, 1.0, 0.75, 0, mt.body, 'aileron', 1); flap(m, s, -5.1, -1.3, 1.0, 3.95, 0.75, 0, mt.body, 'aileron', -1);
    flap(m, s, 0.8, 2.5, -3.35, -3.15, 0.6, 0, mt.accent, 'canard', 1); flap(m, s, -2.5, -0.8, -3.15, -3.35, 0.6, 0, mt.accent, 'canard', -1);
    fin(m, s, 0, 2.2, 3.1, 3.2, 2.3, 0, mt.body, mt.accent);
    canopy(m, mt, -3.6, 0.5, 0.7, 1.8, 0.55);
    for (const x of [-0.45, 0.45]) { nozzle(m, x, 0, 6.3, 0.42, mt); engineFx(m, fx, x, 0, 6.7, 0.38); }
    gearLeg(m, gears, 0, -0.5, -4.4, 1.8, 0.3, mt); gearLeg(m, gears, -1.2, -0.5, 2, 1.8, 0.4, mt); gearLeg(m, gears, 1.2, -0.5, 2, 1.8, 0.4, mt);
  },
};

const LIVERY = {
  kestrel: [0x8d98a5, 0x39434f, 0.75, 0.42], wraith: [0x23272e, 0x3b424c, 0.55, 0.55], meridian: [0xf2f4f7, 0x1463c9, 0.35, 0.32],
  atlas: [0x7b8571, 0x4a5346, 0.45, 0.55], aurora: [0x17191d, 0xc8541b, 0.85, 0.3], swift: [0xe9ecef, 0xd0202c, 0.55, 0.28],
};

export function createAircraft(spec) {
  const root = new THREE.Group(), surfaces = [], fx = [], gears = [], props = [];
  const mats = materials(...LIVERY[spec.id]);
  BUILD[spec.id](root, mats, surfaces, fx, gears, props);

  // Navigation lights and strobes.
  const half = spec.span / 2;
  const lamp = (color, x, y, z) => { const l = new THREE.Mesh(new THREE.SphereGeometry(0.12 + spec.length * 0.002, 8, 6), new THREE.MeshBasicMaterial({ color })); l.position.set(x, y, z); root.add(l); return l; };
  const lz = { kestrel: 2.2, wraith: 3.1, meridian: 5.5, atlas: 0, aurora: 8, swift: -0.5 }[spec.id];
  const ly = spec.id === 'meridian' ? 0.8 : spec.id === 'atlas' ? 2.3 : 0;
  lamp(0xff2020, -half, ly, lz); lamp(0x20ff40, half, ly, lz);
  const strobe = lamp(0xffffff, 0, spec.id === 'meridian' ? 3 : spec.id === 'atlas' ? 3 : 1, spec.length * 0.2);

  let time = 0;
  root.userData.animate = (dt, st) => {
    time += dt;
    for (const s of surfaces) {
      let a = 0;
      if (s.type === 'aileron') a = -st.roll * 0.4 * s.side;
      else if (s.type === 'elevator') a = -st.pitch * 0.35;
      else if (s.type === 'canard') a = st.pitch * 0.3;
      else a = -st.yaw * 0.4;
      s.pivot.rotation[s.axis] += (a - s.pivot.rotation[s.axis]) * Math.min(1, dt * 12);
    }
    gears.forEach((g) => {
      const t = 1 - st.gearPos;
      g.rotation.x = t * 1.6;
      g.visible = st.gearPos > 0.02;
      g.scale.setScalar(st.gearPos < 0.35 ? Math.max(0.05, st.gearPos / 0.35) : 1);
    });
    for (const e of fx) {
      const hot = e.hot !== false;
      const power = st.engine ? (hot ? st.throttle * 0.55 + st.boost * 0.8 : 0) : 0;
      e.uniforms.uPower.value = power; e.uniforms.uTime.value = time; e.uniforms.uBoost.value = st.boost;
      e.flames.visible = power > 0.04;
      e.flames.scale.set(1, 1, e.radius * (2 + st.throttle * 3 + st.boost * 9));
      const g = hot && st.engine ? st.throttle * 0.6 + st.boost * 2.5 : 0;
      e.glow.material.color.setRGB(g * 1.6, g * 0.6, g * 0.2);
    }
    for (const p of props) p.rotation.z += dt * (st.engine ? 12 + st.throttle * 30 : 0);
    strobe.visible = time % 1.2 < 0.08;
  };
  return root;
}
