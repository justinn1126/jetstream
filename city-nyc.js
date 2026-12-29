// New York's buildings: WFC district layout, procedural instancing, interior-mapped windows,
// landmarks, bridges and searchlights.
import * as THREE from './three.module.min.js';
import { hash, height, clamp } from './terrain.js';
import { geo, coast, borough, inPark, NYC_SITES } from './nyc.js';
import { collapse, BLOCK } from './wfc.js';
import { patchMaterial, shared } from './environment.js';

const CHUNK = 2000, TALL = 70;
const GRID = 300, GCELL = 200, G0 = -30000;          // WFC grid: 60 km square of 200 m districts
const UPTOWN = 29 * Math.PI / 180;                   // Manhattan's street grid is turned 29° from north

const at = (lat, lon) => { const [x, z] = geo(lat, lon); return { x, z }; };
// Skyline centres: [lat, lon, radius, strength]
const CORES = [
  [40.7560, -73.9820, 1500, 1.0], [40.7080, -74.0110, 850, 1.0], [40.7540, -74.0010, 500, 0.8],
  [40.7190, -74.0350, 700, 0.6], [40.6920, -73.9850, 700, 0.5], [40.7480, -73.9440, 600, 0.55], [40.7360, -74.1700, 700, 0.35],
].map(([a, o, r, s]) => ({ ...at(a, o), r, s }));
const coreness = (x, z) => CORES.reduce((m, c) => Math.max(m, c.s * Math.exp(-(((x - c.x) ** 2 + (z - c.z) ** 2) / (c.r * c.r)))), 0);

const INDUSTRY = [[40.730, -73.930, 1500], [40.710, -74.140, 3000], [40.660, -74.010, 1200], [40.805, -73.890, 1500], [40.640, -74.180, 2500]]
  .map(([a, o, r]) => ({ ...at(a, o), r }));

// Weights in BLOCK order: tower, highrise, midrise, rowhouse, warehouse, plaza, green.
function districtWeights(x, z) {
  const core = coreness(x, z), b = borough(x, z);
  if (core > 0.45) return [6 * core, 4, 0, 0, 0, 0.4, 0];
  if (core > 0.15) return [0, 3, 5, 0, 0, 0.5, 0];
  if (INDUSTRY.some((s) => Math.hypot(x - s.x, z - s.z) < s.r)) return [0, 0, 1, 0.5, 6, 0, 0];
  if (b === 1) return [0, 1.5, 8, 0.6, 0, 0.15, 0.15];
  if (b === 5 || b >= 6) return [0, 0, 0.6, 7, 0.2, 0.05, 2];
  return [0, 0.15, 2, 7, 0.2, 0.08, 0.5];
}

// ------------------------------------------------------------------ landmarks
// kind: 'setback' (stepped), 'slab' (straight shaft), 'taper'
const LANDMARKS = [
  ['Empire State Building', 40.7484, -73.9857, 'setback', 57, 129, 381, 62, 0xd9ceb8],
  ['One World Trade Center', 40.7127, -74.0134, 'taper', 62, 62, 417, 124, 0x9fc4de],
  ['Chrysler Building', 40.7516, -73.9755, 'setback', 40, 45, 282, 37, 0xc8d0d8],
  ['Central Park Tower', 40.7663, -73.9810, 'slab', 34, 45, 472, 0, 0xbcd4e6],
  ['111 West 57th', 40.7648, -73.9776, 'setback', 18, 24, 435, 0, 0xd2b48c],
  ['432 Park Avenue', 40.7615, -73.9718, 'slab', 28, 28, 426, 0, 0xf2f2f2],
  ['One Vanderbilt', 40.7529, -73.9785, 'taper', 55, 55, 397, 30, 0xb8d0dc],
  ['30 Hudson Yards', 40.7540, -74.0007, 'taper', 55, 55, 387, 0, 0x8fb0c8],
  ['Rockefeller Center', 40.7590, -73.9793, 'setback', 30, 90, 260, 0, 0xcfc2a8],
  ['MetLife Building', 40.7533, -73.9766, 'slab', 95, 38, 246, 0, 0xc9c4ba],
  ['Citigroup Center', 40.7584, -73.9704, 'slab', 48, 48, 279, 0, 0xe4e8ec],
  ['3 World Trade Center', 40.7110, -74.0115, 'slab', 45, 60, 329, 0, 0xa8c8e0],
].map(([name, a, o, kind, w, d, h, mast, color]) => ({ name, ...at(a, o), kind, w, d, h, mast, color }));
const LIBERTY = at(40.6892, -74.0445);
const TIMES_SQUARE = at(40.7580, -73.9855);

// name, two tower positions [lat, lon], tower height, deck height, colour
const BRIDGES = [
  ['Brooklyn Bridge', [40.7071, -73.9983], [40.7045, -73.9947], 84, 41, 0xb09a7a],
  ['Manhattan Bridge', [40.7087, -73.9922], [40.7051, -73.9894], 102, 41, 0x6d8fa8],
  ['Williamsburg Bridge', [40.7144, -73.9750], [40.7126, -73.9697], 102, 41, 0x8a8f94],
  ['Queensboro Bridge', [40.7579, -73.9577], [40.7555, -73.9523], 107, 40, 0xa89c84],
  ['George Washington Bridge', [40.8532, -73.9570], [40.8502, -73.9480], 184, 65, 0x9aa4ad],
  ['Verrazzano-Narrows Bridge', [40.6061, -74.0520], [40.6073, -74.0370], 211, 69, 0x7f909c],
  ['Whitestone Bridge', [40.8030, -73.8295], [40.7967, -73.8292], 115, 45, 0x9aa4ad],
  ['Throgs Neck Bridge', [40.8040, -73.7937], [40.7987, -73.7935], 110, 45, 0x9aa4ad],
];

export const NYC_LABELS = [
  ...[['MANHATTAN', 40.783, -73.966], ['BROOKLYN', 40.645, -73.950], ['QUEENS', 40.725, -73.800], ['THE BRONX', 40.850, -73.866],
    ['STATEN ISLAND', 40.580, -74.150], ['NEW JERSEY', 40.760, -74.120]].map(([t, a, o]) => ({ t, ...at(a, o), big: true })),
  { t: 'Statue of Liberty', ...LIBERTY }, { t: 'Empire State', x: LANDMARKS[0].x, z: LANDMARKS[0].z },
  { t: 'World Trade Center', x: LANDMARKS[1].x, z: LANDMARKS[1].z }, { t: 'Times Square', ...TIMES_SQUARE },
];

// ------------------------------------------------------------------- material
// Interior mapping: each window is a ray-cast room, so there is depth behind the glass without geometry.
function facadeMaterial() {
  return patchMaterial(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.1 }), {
    key: 'nyc_facade',
    vertexPars: /* glsl */`
      attribute vec4 aStyle;            // seed, glassiness, neon, unused
      varying vec3 vBoxPos, vBoxEye, vBoxNormal, vBoxSize; varying vec4 vStyle;`,
    vertex: /* glsl */`
      {
        mat4 im = modelMatrix * instanceMatrix;
        vec3 sc = vec3(length(im[0].xyz), length(im[1].xyz), length(im[2].xyz));
        mat3 rot = mat3(im[0].xyz / sc.x, im[1].xyz / sc.y, im[2].xyz / sc.z);
        vBoxPos = position * sc;                       // metres, building-local
        vBoxEye = (cameraPosition - im[3].xyz) * rot;  // camera in the same frame
        vBoxNormal = normal; vBoxSize = sc; vStyle = aStyle;
      }`,
    fragmentPars: /* glsl */`
      varying vec3 vBoxPos, vBoxEye, vBoxNormal, vBoxSize; varying vec4 vStyle;
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      vec3 glowOut;`,
    color: /* glsl */`
      glowOut = vec3(0.0);
      if (vBoxNormal.y > 0.5) {
        diffuseColor.rgb = mix(vec3(0.07), vec3(0.16, 0.12, 0.1), vStyle.x) * (0.7 + 0.6 * h21(floor(vBoxPos.xz / 4.0) + vStyle.x));
      } else {
        bool sideX = abs(vBoxNormal.x) > 0.5;
        float across = sideX ? vBoxPos.z : vBoxPos.x;
        float width = sideX ? vBoxSize.z : vBoxSize.x;
        vec2 room = vec2(mix(4.0, 2.6, vStyle.y), 3.7);
        vec2 p = vec2(across + width * 0.5, vBoxPos.y);
        vec2 id = floor(p / room), f = fract(p / room);
        vec2 frame = vec2(mix(0.18, 0.035, vStyle.y), mix(0.2, 0.05, vStyle.y));
        float glass = step(frame.x, f.x) * step(f.x, 1.0 - frame.x) * step(frame.y, f.y) * step(f.y, 1.0 - frame.y);
        float camD = length(vBoxPos - vBoxEye);
        float fw = max(fwidth(p.x) / room.x, fwidth(p.y) / room.y);
        float far = smoothstep(0.25, 0.8, fw);                    // windows smaller than a few pixels
        float coverage = (1.0 - 2.0 * frame.x) * (1.0 - 2.0 * frame.y);
        glass = mix(glass, coverage, far);
        vec3 wall = diffuseColor.rgb * mix(0.75, 0.35, vStyle.y);
        float r = h21(id + vStyle.x * 91.7 + (sideX ? 17.0 : 0.0) + sign(sideX ? vBoxNormal.x : vBoxNormal.z) * 5.0);
        float lit = step(0.6, r);
        vec3 lamp = r > 0.9 ? vec3(0.55, 0.72, 1.0) : vec3(1.0, 0.68, 0.34);
        // Far away, single windows would sparkle: blend towards the average of many.
        float farLit = smoothstep(0.45, 1.3, fw), veryFar = smoothstep(1.6, 4.0, fw);
        // Then by groups of windows, and only on the horizon by the whole facade.
        float group = h21(floor(id / vec2(3.0, 2.0)) + vStyle.x * 37.0 + (sideX ? 3.0 : 9.0));
        lit = mix(mix(lit, step(0.68, group) * 0.85, farLit), 0.2, veryFar) * (0.45 + vStyle.x);
        lamp = mix(lamp, vec3(0.97, 0.68, 0.39), farLit);
        vec3 inside = vec3(0.16, 0.14, 0.12);
        if (camD < 700.0 && far < 0.99 && glass > 0.0) {
          // Ray in room space: x across, y up, z into the building. The room is a unit box.
          vec3 dir = vBoxPos - vBoxEye;
          vec3 rd = vec3(sideX ? dir.z : dir.x, dir.y, -dot(dir, vBoxNormal)) / vec3(room.x, room.y, 4.5);
          vec3 ro = vec3(f, 0.0);
          vec3 inv = 1.0 / (rd + sign(rd) * 1e-5 + 1e-7);
          vec3 t3 = (step(vec3(0.0), rd) - ro) * inv;
          float t = min(t3.x, min(t3.y, t3.z));
          vec3 hit = ro + rd * t;
          vec3 c;
          if (t3.z <= t3.x && t3.z <= t3.y) {                       // back wall with a door and a picture
            c = mix(vec3(0.55, 0.48, 0.38), vec3(0.35, 0.42, 0.5), h21(id * 1.7 + 3.0));
            if (hit.x > 0.12 && hit.x < 0.38 && hit.y < 0.72) c *= 0.45;
            if (hit.x > 0.55 && hit.x < 0.85 && hit.y > 0.42 && hit.y < 0.68) c = vec3(h21(id), 0.25, 0.3);
          } else if (t3.y <= t3.x) {                                // floor or ceiling
            c = rd.y > 0.0 ? vec3(0.7) : vec3(0.25, 0.16, 0.1);
            if (rd.y > 0.0 && abs(hit.x - 0.5) < 0.2 && abs(hit.z - 0.5) < 0.2) c = vec3(1.6);
          } else c = vec3(0.42, 0.37, 0.31);                        // side walls
          if (hit.y < 0.3 && hit.z > 0.45 && hit.z < 0.75 && abs(hit.x - 0.5) < 0.3 && r > 0.3) c *= 0.3; // desk
          float blind = step(1.0 - h21(id + 7.0) * 0.5, f.y);
          c = mix(c, vec3(0.6, 0.58, 0.52), blind) * (1.0 - 0.45 * clamp(hit.z, 0.0, 1.0));
          inside = mix(c, inside, max(far, smoothstep(400.0, 700.0, camD)));
        }
        float fres = pow(1.0 - clamp(abs(dot(normalize(vBoxEye - vBoxPos), vBoxNormal)), 0.0, 1.0), 3.0);
        float mirror = clamp(mix(0.15, 0.55, vStyle.y) + fres * 0.5, 0.0, 0.85);
        vec3 wn = normalize(vLocalPos - cameraPosition);
        vec3 refl = skyColor(normalize(vec3(wn.x, abs(wn.y) + 0.05, wn.z)));
        vec3 pane = mix(inside * (0.35 + 0.3 * (1.0 - uNight)), refl * mix(vec3(1.0), diffuseColor.rgb, 0.5), mirror * (1.0 - uNight * 0.7));
        diffuseColor.rgb = mix(wall, pane * 0.35, glass);
        // Glass reflections and lit rooms are light leaving the surface, so they are added as emission.
        glowOut = glass * (pane * 0.55 * (1.0 - uNight * 0.8) + uNight * lit * mix(lamp * 0.8, inside * lamp * 3.2, (1.0 - far) * (1.0 - farLit)));
        if (vStyle.z > 0.5 && vBoxPos.y < 55.0) {                  // Times Square billboards
          vec2 panel = floor(vec2(p.x / 9.0, vBoxPos.y / 7.0));
          float q = h21(panel + vStyle.x * 40.0);
          vec3 neon = 0.5 + 0.5 * cos(6.2831 * (q + vec3(0.0, 0.33, 0.67)) + floor(uTime * 0.7 + q * 9.0));
          vec2 g = fract(vec2(p.x / 9.0, vBoxPos.y / 7.0));
          float on = step(0.3, q) * step(0.06, g.x) * step(g.x, 0.94) * step(0.08, g.y) * step(g.y, 0.92);
          float stripe = 0.7 + 0.3 * step(0.5, fract(g.y * 3.0 + g.x * floor(q * 5.0) - uTime * q));
          diffuseColor.rgb = mix(diffuseColor.rgb, neon * 0.3, on);
          glowOut = mix(glowOut, neon * stripe * (1.2 + uNight * 2.2), on);
        }
      }`,
    emissive: 'totalEmissiveRadiance += glowOut;',
  });
}

const boxGeometry = () => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const BRICK = [0xb5715a, 0x9c5b48, 0xc7a184, 0xd8c6a8, 0x8f8a84, 0xa9674f];
const STONE = [0xd9d2c4, 0xb9bec4, 0xcfc0a4, 0x9aa0a6, 0xe6e0d4];
const GLASS = [0x9fc4de, 0x7fa8b8, 0xb8d0dc, 0x6f8faf, 0x8fbfb4];
const METAL = [0x8d949b, 0xb0a695, 0x78818c, 0xc2c6c9];

export class NYCCity {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.facade = facadeMaterial();
    this.box = boxGeometry();
    this.chunks = new Map();          // key -> { group, boxes, x, z }
    this.landmarkBoxes = [];
    let seed = 1;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const result = collapse(GRID, (i, j) => districtWeights(G0 + (i + 0.5) * GCELL, G0 + (j + 0.5) * GCELL), random);
    this.cells = result.cells;
    this.layoutStats = { contradictions: result.contradictions };
    this.buildSkyline();
    this.buildLandmarks();
    this.buildBridges();
    this.buildBeams();
  }

  typeAt(x, z) {
    const i = clamp(Math.floor((x - G0) / GCELL), 0, GRID - 1), j = clamp(Math.floor((z - G0) / GCELL), 0, GRID - 1);
    return this.cells[j * GRID + i];
  }

  // Deterministic building lots inside one chunk.
  lots(cx, cz) {
    const out = [];
    const x0 = cx * CHUNK, z0 = cz * CHUNK;
    const mid = borough(x0 + CHUNK / 2, z0 + CHUNK / 2);
    const angle = mid === 1 ? UPTOWN : (hash(cx >> 1, cz >> 1, 77) - 0.5) * 0.5;
    const cs = Math.cos(angle), sn = Math.sin(angle);
    const du = 84, dv = 80, r = CHUNK * 0.75, nu = Math.ceil(r / du), nv = Math.ceil(r / dv);
    for (let j = -nv; j <= nv; j++) for (let i = -nu; i <= nu; i++) {
      const u = i * du, v = j * dv;
      const x = x0 + CHUNK / 2 + u * cs - v * sn, z = z0 + CHUNK / 2 + u * sn + v * cs;
      if (x < x0 || x >= x0 + CHUNK || z < z0 || z >= z0 + CHUNK) continue;   // no overlap between chunks
      if (coast(x, z) < 48 || inPark(x, z) || nearAirfield(x, z) || reserved(x, z)) continue;
      const type = this.typeAt(x, z), seed = hash(Math.round(x), Math.round(z), 11);
      if (type === BLOCK.GREEN || type === BLOCK.PLAZA) continue;
      const core = coreness(x, z);
      const add = (ox, oz, w, d, h, tint, glass, neon = 0) => out.push({
        x: x + ox * cs - oz * sn, z: z + ox * sn + oz * cs, w, d, h, angle, tint, glass, neon, seed: hash(Math.round(x + ox), Math.round(z + oz), 12),
      });
      const pick = (list, k) => list[Math.floor(hash(Math.round(x), Math.round(z), k) * list.length)];
      const rn = (k) => hash(Math.round(x), Math.round(z), k);
      const neon = Math.hypot(x - TIMES_SQUARE.x, z - TIMES_SQUARE.z) < 320 ? 1 : 0;
      if (type === BLOCK.TOWER) {
        const h = 70 + core * (70 + rn(13) ** 2 * 190), glass = rn(14) < 0.65 ? 1 : 0.15;
        const tint = glass > 0.5 ? pick(GLASS, 15) : pick(STONE, 15);
        add(0, 0, 56, 52, h * 0.55, tint, glass, neon);
        add((rn(16) - 0.5) * 8, 0, 34 + rn(17) * 10, 32 + rn(18) * 10, h, tint, glass);
      } else if (type === BLOCK.HIGHRISE) {
        const glass = rn(14) < 0.4 ? 1 : 0.1;
        add(0, 0, 48 + rn(19) * 14, 46 + rn(20) * 12, 45 + rn(13) * 55 + core * 50, glass > 0.5 ? pick(GLASS, 15) : pick(STONE, 15), glass, neon);
      } else if (type === BLOCK.MIDRISE) {
        for (let k = 0; k < 2; k++) if (rn(21 + k) > 0.08)
          add((k - 0.5) * 32, 0, 28, 46 + rn(23 + k) * 12, 14 + rn(25 + k) ** 2 * (mid === 1 ? 45 : 22), pick(rn(27) < 0.7 ? BRICK : STONE, 28 + k), 0.05, neon);
      } else if (type === BLOCK.ROWHOUSE) {
        for (let k = 0; k < 4; k++) if (rn(30 + k) > 0.1)
          add((k % 2 - 0.5) * 34, (k < 2 ? -1 : 1) * 19, 27 + rn(34 + k) * 4, 16 + rn(38 + k) * 8, 8 + rn(42 + k) * 7, pick(BRICK, 46 + k), 0);
      } else if (type === BLOCK.WAREHOUSE && seed > 0.25) {
        add(0, 0, 66, 46 + rn(50) * 20, 7 + rn(51) * 9, pick(METAL, 52), 0);
      }
    }
    return out;
  }

  instanced(list) {
    const geo = this.box.clone();
    const style = new Float32Array(list.length * 4);
    const mesh = new THREE.InstancedMesh(geo, this.facade, list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3(), col = new THREE.Color();
    list.forEach((b, i) => {
      // Lot angles turn +x towards +z, which is a negative rotation about +Y.
      q.setFromAxisAngle(up, -b.angle);
      mesh.setMatrixAt(i, m.compose(p.set(b.x, b.base, b.z), q, s.set(b.w, b.h, b.d)));
      mesh.setColorAt(i, col.setHex(b.tint));
      style.set([b.seed, b.glass, b.neon, 0], i * 4);
    });
    geo.setAttribute('aStyle', new THREE.InstancedBufferAttribute(style, 4));
    mesh.computeBoundingSphere();
    return mesh;
  }

  ground(b) {
    b.base = height(b.x, b.z) - 3;
    b.h += 3;
    return b;
  }
  static boxOf(b) {
    return { x: b.x, z: b.z, hw: b.w / 2, hd: b.d / 2, cs: Math.cos(b.angle), sn: Math.sin(b.angle), top: b.base + b.h };
  }

  // Tall buildings are always present so the skyline reads from anywhere on the map.
  buildSkyline() {
    const tall = [];
    for (let cz = -8; cz < 8; cz++) for (let cx = -8; cx < 8; cx++) {
      if (coreness((cx + 0.5) * CHUNK, (cz + 0.5) * CHUNK) < 0.01) continue;
      for (const b of this.lots(cx, cz)) if (b.h >= TALL) tall.push(this.ground(b));
    }
    this.tallBoxes = tall.map(NYCCity.boxOf);
    this.root.add(this.instanced(tall));
  }

  buildLandmarks() {
    const parts = [], lp = [], lc = [];
    const metal = this.world.metalMat;
    for (const L of LANDMARKS) {
      const tiers = L.kind === 'setback' ? [[1.0, 0.3], [0.78, 0.68], [0.58, 0.86], [0.36, 1]]
        : L.kind === 'taper' ? [[1.0, 0.25], [0.9, 0.5], [0.8, 0.75], [0.7, 1]] : [[1, 1]];
      const base = height(L.x, L.z) - 3;
      for (const [scale, top] of tiers) {
        const b = { x: L.x, z: L.z, w: L.w * scale, d: L.d * scale, h: L.h * top + 3, base, angle: UPTOWN, tint: L.color, glass: L.kind === 'setback' ? 0.2 : 0.9, neon: 0, seed: hash(Math.round(L.x), Math.round(top * 100), 3) };
        parts.push(b);
      }
      this.landmarkBoxes.push(NYCCity.boxOf(parts[parts.length - tiers.length]));
      this.landmarkBoxes[this.landmarkBoxes.length - 1].top = base + L.h + 3;
      if (L.mast) {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 4.5, L.mast, 8), metal);
        mast.position.set(L.x, base + 3 + L.h + L.mast / 2, L.z); this.root.add(mast);
      }
      lp.push(L.x, base + 4 + L.h + L.mast, L.z); lc.push(1, 0.05, 0.02);
    }
    this.root.add(this.instanced(parts));
    this.buildLiberty(lp, lc);
    this.root.add(this.world.points(lp, lc));
  }

  buildLiberty(lp, lc) {
    const g = new THREE.Group(), base = height(LIBERTY.x, LIBERTY.z);
    const copper = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x6fae98, roughness: 0.7, emissive: 0x2a5448 }), { key: 'copper', emissive: 'totalEmissiveRadiance *= uNight;' });
    const flame = patchMaterial(new THREE.MeshStandardMaterial({ color: 0xffb030, emissive: 0xffa020, emissiveIntensity: 4 }), { key: 'flame' });
    const add = (geom, mat, x, y, z) => { const m = new THREE.Mesh(geom, mat); m.position.set(x, y, z); g.add(m); return m; };
    add(new THREE.CylinderGeometry(42, 46, 12, 11), this.world.concreteMat, 0, 6, 0);
    add(new THREE.BoxGeometry(22, 35, 22), this.world.concreteMat, 0, 29, 0);
    add(new THREE.CylinderGeometry(4.5, 9, 30, 8), copper, 0, 61, 0);
    add(new THREE.SphereGeometry(4, 10, 8), copper, 0, 80, 0);
    for (let i = 0; i < 7; i++) {
      const a = (i - 3) * 0.42;
      add(new THREE.ConeGeometry(0.7, 6, 4), copper, Math.sin(a) * 5, 80 + Math.cos(a) * 5, 0).rotation.z = -a;
    }
    add(new THREE.CylinderGeometry(1.2, 1.8, 20, 6), copper, 7, 82, 0).rotation.z = -0.3;
    add(new THREE.SphereGeometry(2.6, 10, 8), flame, 10, 93, 0);
    g.position.set(LIBERTY.x, base, LIBERTY.z);
    g.rotation.y = -0.9;              // facing south-east, towards the harbour mouth
    this.root.add(g);
    lp.push(LIBERTY.x, base + 97, LIBERTY.z); lc.push(1, 0.7, 0.2);
    this.landmarkBoxes.push({ x: LIBERTY.x, z: LIBERTY.z, hw: 14, hd: 14, cs: 1, sn: 0, top: base + 95 });
  }

  buildBridges() {
    const lp = [], lc = [], mats = new Map();
    this.bridgeBoxes = [];
    for (const [, a, b, tower, deck, color] of BRIDGES) {
      const A = at(...a), B = at(...b);
      const len = Math.hypot(B.x - A.x, B.z - A.z), ux = (B.x - A.x) / len, uz = (B.z - A.z) / len;
      if (!mats.has(color)) mats.set(color, patchMaterial(new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.4 }), { key: 'bridge' }));
      const mat = mats.get(color), side = len * 0.45, angle = Math.atan2(uz, ux);
      const put = (along, across, y, w, h, d, solid = false) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        const x = A.x + ux * along - uz * across, z = A.z + uz * along + ux * across;
        m.position.set(x, y, z); m.rotation.y = -angle; this.root.add(m);
        if (solid) this.bridgeBoxes.push({ x, z, hw: w / 2, hd: d / 2, cs: Math.cos(angle), sn: Math.sin(angle), top: y + h / 2, bottom: y - h / 2 });
      };
      put(len / 2, 0, deck, len + side * 2, 4, 30);
      // Deck collision in short pieces so that flying underneath stays possible.
      for (let s = -side; s < len + side; s += 60)
        this.bridgeBoxes.push({ x: A.x + ux * (s + 30), z: A.z + uz * (s + 30), hw: 30, hd: 15, cs: Math.cos(angle), sn: Math.sin(angle), top: deck + 2, bottom: deck - 2 });
      for (const t of [0, len]) {
        for (const c of [-15, 15]) put(t, c, tower / 2, 10, tower, 7, true);
        put(t, 0, tower - 5, 9, 8, 30); put(t, 0, deck + 14, 9, 5, 30);
        lp.push(A.x + ux * t, tower + 3, A.z + uz * t); lc.push(1, 0.05, 0.02);
      }
      // Main cables and hangers.
      for (const c of [-15, 15]) {
        const pts = [];
        const point = (s, y) => pts.push(new THREE.Vector3(A.x + ux * s - uz * c, y, A.z + uz * s + ux * c));
        point(-side, deck);
        for (let i = 0; i <= 24; i++) { const t = i / 24, y = deck + 6 + (tower - deck - 6) * (2 * t - 1) ** 2; point(t * len, y); }
        point(len + side, deck);
        for (let i = 0; i < pts.length - 1; i++) {
          const p = pts[i], q = pts[i + 1], d = q.clone().sub(p), m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, d.length(), 4), mat);
          m.position.copy(p).add(q).multiplyScalar(0.5);
          m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
          this.root.add(m);
          lp.push(p.x, p.y + 1, p.z); lc.push(1, 0.85, 0.55);
          const hang = p.y - deck;
          if (hang > 4 && i > 0) {
            const h = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, hang, 3), mat);
            h.position.set(p.x, deck + hang / 2, p.z); this.root.add(h);
          }
        }
      }
    }
    this.root.add(this.world.points(lp, lc));
  }

  // Volumetric searchlight shafts: soft additive cones, brightest where the view passes through most of them.
  buildBeams() {
    const mat = new THREE.ShaderMaterial({
      uniforms: shared, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec3 vN, vV; varying float vH;
        void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - w.xyz; vH = uv.y;
          gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `varying vec3 vN, vV; varying float vH; uniform float uNight, uHaze;
        void main(){ float thick = pow(abs(dot(normalize(vN), normalize(vV))), 2.0);
          float a = thick * (1.0 - vH) * (1.0 - vH) * uNight * (0.10 + min(uHaze * 900.0, 0.12));
          gl_FragColor = vec4(vec3(0.55, 0.7, 1.0) * a, 1.0); }`,
    });
    const geom = new THREE.CylinderGeometry(70, 3, 1400, 24, 1, true).translate(0, 700, 0);
    this.beams = [];
    const spots = [LANDMARKS[1], LANDMARKS[1], LANDMARKS[0], LANDMARKS[0], TIMES_SQUARE, LIBERTY];
    spots.forEach((s, i) => {
      const m = new THREE.Mesh(geom, mat);
      m.position.set(s.x, height(s.x, s.z) + 40, s.z);
      m.userData = { phase: i * 2.1, tilt: 0.18 + (i % 3) * 0.08 };
      this.root.add(m); this.beams.push(m);
    });
  }

  /** Streams low-rise chunks around the aircraft. Returns how many are still waiting. */
  update(px, pz, origin, viewDistance, budget = 1) {
    this.root.position.set(-origin.x, 0, -origin.z);
    for (const b of this.beams) {
      const t = shared.uTime.value * 0.25 + b.userData.phase;
      b.rotation.set(Math.sin(t) * b.userData.tilt, 0, Math.cos(t * 0.8) * b.userData.tilt);
      b.visible = shared.uNight.value > 0.02;
    }
    const radius = clamp(viewDistance * 0.22, 4500, 11000);
    const want = [];
    const n = Math.ceil(radius / CHUNK) + 1, ccx = Math.floor(px / CHUNK), ccz = Math.floor(pz / CHUNK);
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const cx = ccx + i, cz = ccz + j, d = Math.hypot((cx + 0.5) * CHUNK - px, (cz + 0.5) * CHUNK - pz);
      if (d < radius) want.push({ key: cx + ',' + cz, cx, cz, d });
    }
    for (const [key, c] of this.chunks) if (Math.hypot(c.x - px, c.z - pz) > radius + CHUNK) this.drop(key);
    const missing = want.filter((w) => !this.chunks.has(w.key)).sort((a, b) => a.d - b.d);
    for (const w of missing.slice(0, budget)) {
      const list = this.lots(w.cx, w.cz).filter((b) => b.h < TALL).map((b) => this.ground(b));
      const mesh = list.length ? this.instanced(list) : null;
      if (mesh) this.root.add(mesh);
      this.chunks.set(w.key, { mesh, boxes: list.map(NYCCity.boxOf), x: (w.cx + 0.5) * CHUNK, z: (w.cz + 0.5) * CHUNK, cx: w.cx, cz: w.cz });
    }
    return Math.max(0, missing.length - budget);
  }

  drop(key) {
    const c = this.chunks.get(key);
    if (c.mesh) { this.root.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh.dispose(); }
    this.chunks.delete(key);
  }

  hit(x, y, z, r) {
    const inside = (b) => {
      if (y >= b.top || (b.bottom !== undefined && y < b.bottom - r)) return false;
      const dx = x - b.x, dz = z - b.z;
      if (Math.abs(dx) > 120 || Math.abs(dz) > 120) return false;
      return Math.abs(dx * b.cs + dz * b.sn) < b.hw + r && Math.abs(dz * b.cs - dx * b.sn) < b.hd + r;
    };
    if (this.tallBoxes.some(inside) || this.landmarkBoxes.some(inside) || this.bridgeBoxes.some(inside)) return true;
    const c = this.chunks.get(Math.floor(x / CHUNK) + ',' + Math.floor(z / CHUNK));
    return !!c && c.boxes.some(inside);
  }

  dispose() {
    for (const key of [...this.chunks.keys()]) this.drop(key);
    this.scene.remove(this.root);
    this.root.traverse((o) => { if (o.isInstancedMesh) o.dispose(); if (o.geometry) o.geometry.dispose(); });
  }
}

function nearAirfield(x, z) {
  for (const s of NYC_SITES) {
    const dx = x - s.x, dz = z - s.z, sn = Math.sin(s.heading), cs = Math.cos(s.heading);
    const u = dx * cs + dz * sn, v = dx * sn - dz * cs;
    if (u > -700 && u < 800 && Math.abs(v) < s.len / 2 + 500) return true;
    if (Math.abs(u) < 250 + Math.max(0, Math.abs(v) - s.len / 2) * 0.12 && Math.abs(v) < s.len / 2 + 2500) return true; // approach
  }
  return false;
}
// Keep generic lots out of landmarks and bridge approaches.
function reserved(x, z) {
  if (LANDMARKS.some((L) => Math.abs(x - L.x) < 75 && Math.abs(z - L.z) < 85)) return true;
  if (Math.hypot(x - LIBERTY.x, z - LIBERTY.z) < 300) return true;
  for (const [, a, b] of BRIDGES) {
    const A = at(...a), B = at(...b), dx = B.x - A.x, dz = B.z - A.z, l = Math.hypot(dx, dz);
    const s = ((x - A.x) * dx + (z - A.z) * dz) / l, c = Math.abs((x - A.x) * dz - (z - A.z) * dx) / l;
    if (c < 55 && s > -l * 0.5 && s < l * 1.5) return true;
  }
  return false;
}
