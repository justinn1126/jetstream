// Streaming quadtree terrain, vegetation, cities and airfields.
import * as THREE from './three.module.min.js';
import { MAP, setMap, buildTile, buildShoreMap, sitesNear, fromLocal, hash, clamp } from './terrain.js';
import { NYCCity } from './city-nyc.js';
import { patchMaterial, shared, makeNoiseTexture } from './environment.js';

const ROOT = 32768, LEAF = 1024;

function mergeColored(parts) {
  const pos = [], nor = [], col = [];
  for (const [geo, color] of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const c = new THREE.Color(color);
    for (let i = 0; i < g.attributes.position.count; i++) {
      pos.push(g.attributes.position.getX(i), g.attributes.position.getY(i), g.attributes.position.getZ(i));
      nor.push(g.attributes.normal.getX(i), g.attributes.normal.getY(i), g.attributes.normal.getZ(i));
      col.push(c.r, c.g, c.b);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export class World {
  constructor(scene, settings, ocean) {
    this.scene = scene;
    this.settings = settings;
    this.ocean = ocean;
    this.tiles = new Map();
    this.pending = new Set();
    this.queue = [];
    this.frame = 0;
    this.origin = new THREE.Vector3();
    this.sites = new Map();
    this.visibleTiles = 0;
    this.makeMaterials();
    this.makeIndex();
    this.startWorkers();
  }

  startWorkers() {
    this.workers = [];
    const count = clamp((navigator.hardwareConcurrency || 4) - 2, 1, 3);
    try {
      for (let i = 0; i < count; i++) {
        const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        w.busy = 0;
        w.onmessage = (e) => this.onWorker(w, e.data);
        w.onerror = () => { this.workers = this.workers.filter((o) => o !== w); this.pending.clear(); this.shorePending = false; };
        this.workers.push(w);
      }
    } catch (err) {
      console.warn('Terrain workers unavailable, generating on the main thread.', err);
      this.workers = [];
    }
  }

  onWorker(w, m) {
    if (m.type === 'tile') {
      w.busy--;
      if (m.map !== MAP) return;          // requested before the map was switched
      this.pending.delete(m.key);
      this.addTile(m.key, m.data);
    } else if (m.type === 'shore') { this.shorePending = false; if (m.map === MAP) this.ocean.setShore(m); }
  }

  makeIndex() {
    const N = 33, idx = [];
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const edges = [(i) => i, (i) => (N - 1) * N + i, (i) => i * N, (i) => i * N + N - 1];
    edges.forEach((edge, e) => {
      for (let i = 0; i < N - 1; i++) {
        const a = edge(i), b = edge(i + 1), c = N * N + e * N + i, d = c + 1;
        if (e === 0 || e === 3) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
    });
    this.index = new THREE.BufferAttribute(new Uint16Array(idx), 1);
  }

  makeMaterials() {
    const detail = makeNoiseTexture(256, 8, 5, 210, 1.8);
    this.terrainMat = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 }), {
      key: 'terrain',
      uniforms: { uDetail: { value: detail }, uDetailOrigin: (this.detailOrigin = { value: new THREE.Vector2() }) },
      fragmentPars: 'uniform sampler2D uDetail; uniform vec2 uDetailOrigin;',
      color: /* glsl */`
        vec2 wp = vLocalPos.xz + uDetailOrigin;
        float camD = length(vLocalPos - cameraPosition);
        float d1 = texture2D(uDetail, wp / 16.0).r, d2 = texture2D(uDetail, wp / 128.0).r, d3 = texture2D(uDetail, wp / 1024.0 + 0.3).r;
        float strata = texture2D(uDetail, vec2(vLocalPos.y / 190.0, (wp.x + wp.y) / 2048.0)).r;
        float det = mix(1.0, 0.55 + d1 * 0.9, exp(-camD / 500.0)) * mix(1.0, 0.6 + d2 * 0.8, exp(-camD / 5000.0)) * (0.7 + d3 * 0.6);
        float rocky = 1.0 - smoothstep(0.35, 0.75, abs(dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0,1.0,0.0,0.0)).xyz))));
        det *= mix(1.0, 0.55 + strata * 0.95, rocky * step(8.0, vLocalPos.y));
        diffuseColor.rgb *= det;
        diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(0.2, 2.5, vLocalPos.y));   // wet shoreline`,
    });

    // Vegetation
    const cone = (r, h, y, s = 6) => new THREE.ConeGeometry(r, h, s).translate(0, y, 0);
    const trunk = (h, r = 0.5) => new THREE.CylinderGeometry(r * 0.7, r, h, 5).translate(0, h / 2, 0);
    const frond = [];
    for (let i = 0; i < 6; i++) frond.push([new THREE.ConeGeometry(1.1, 6, 4).rotateZ(Math.PI / 2 + 0.3).scale(1, 0.25, 1).translate(-2.7, 9.2, 0).rotateY(i * Math.PI / 3), '#2f6b24']);
    this.treeGeos = [
      mergeColored([[trunk(3), '#4a3323'], [cone(3.6, 7, 5.5), '#1d4526'], [cone(2.8, 6, 8.5), '#245230'], [cone(1.8, 4.5, 11.2), '#2b5c35']]),
      mergeColored([[trunk(4), '#54402c'], [new THREE.IcosahedronGeometry(3.6, 0).scale(1, 0.85, 1).translate(0, 6.4, 0), '#376127'], [new THREE.IcosahedronGeometry(2.4, 0).translate(1.6, 8.2, 0.8), '#457230']]),
      mergeColored([[trunk(9.4, 0.45), '#7a6240'], ...frond]),
      mergeColored([[trunk(6, 0.7), '#4f7a3a'], [new THREE.CylinderGeometry(0.35, 0.35, 2.4, 5).translate(1.3, 4.2, 0), '#4f7a3a'], [new THREE.BoxGeometry(1.4, 0.5, 0.5).translate(0.7, 3.1, 0), '#4f7a3a']]),
    ];
    this.treeMat = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }), { key: 'tree' });

    // Skyscraper facades: a window grid with lit windows at night.
    const facade = (lit) => canvasTex(128, 256, (g, w, h) => {
      g.fillStyle = lit ? '#000' : '#b9bec4'; g.fillRect(0, 0, w, h);
      for (let y = 0; y < 32; y++) for (let x = 0; x < 16; x++) {
        const r = hash(x, y, 5);
        if (lit) { if (r > 0.62) { g.fillStyle = r > 0.9 ? '#cfe4ff' : '#ffcf80'; g.fillRect(x * 8 + 1, y * 8 + 2, 6, 4); } }
        else { g.fillStyle = `rgb(${30 + r * 40},${45 + r * 50},${65 + r * 60})`; g.fillRect(x * 8 + 1, y * 8 + 1, 6, 6); }
      }
    }, true);
    this.buildingMat = patchMaterial(new THREE.MeshStandardMaterial({
      map: facade(false), emissiveMap: facade(true), emissive: 0xffffff, roughness: 0.28, metalness: 0.55,
    }), {
      key: 'building',
      vertexPars: 'varying float vRoof;',
      vertex: /* glsl */`
        vRoof = step(0.5, abs(normal.y));
        #ifdef USE_INSTANCING
          vec3 bs = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          float across = abs(normal.x) > 0.5 ? bs.z : bs.x;
          vMapUv = uv * vec2(max(1.0, floor(across / 40.0 + 0.5)), bs.y / 110.0);
          vEmissiveMapUv = vMapUv;
        #endif`,
      fragmentPars: 'varying float vRoof;',
      color: 'if (vRoof > 0.5) diffuseColor.rgb = vec3(0.12) * vColor.rgb;',
      emissive: 'totalEmissiveRadiance *= uNight * 1.6 * (1.0 - vRoof);',
    });

    this.concreteMat = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x8a8d8f, roughness: 0.85 }), { key: 'c' });
    this.metalMat = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x9aa4ad, roughness: 0.45, metalness: 0.75 }), { key: 'm' });
    this.glassMat = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x1c3344, roughness: 0.08, metalness: 0.9, emissive: 0x334455 }), { key: 'g', emissive: 'totalEmissiveRadiance *= uNight * 3.0;' });
    this.roadMat = patchMaterial(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), {
      key: 'road',
      vertexPars: 'varying vec2 vCity;', vertex: 'vCity = position.xz;', fragmentPars: 'varying vec2 vCity;',
      // Street grid: blocks are 120 m, centred on the building lots. Every fifth lot is a park.
      color: /* glsl */`
        vec2 cell = vCity / 120.0;
        vec2 f = abs(fract(cell + 0.5) - 0.5) * 120.0;          // metres from the lot centre
        float road = step(50.0, max(f.x, f.y));
        vec2 id = floor(cell + 0.5);
        float park = step(mod(id.x + 0.5, 5.0), 1.0) * step(mod(id.y + 0.5, 5.0), 1.0);
        vec3 lot = mix(vec3(0.20, 0.20, 0.19), vec3(0.05, 0.13, 0.035), park);
        float line = road * step(min(abs(f.x - 60.0), abs(f.y - 60.0)), 0.8) * (1.0 - smoothstep(200.0, 900.0, length(vLocalPos - cameraPosition)));
        diffuseColor.rgb = mix(lot, vec3(0.045), road) + line * 0.3;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1, 0.15, 0.07), smoothstep(1500.0, 1700.0, length(vCity)));`,
      emissive: /* glsl */`
        vec2 lc = abs(fract(vCity / 120.0 + 0.5) - 0.5) * 120.0;
        float onRoad = step(50.0, max(lc.x, lc.y));
        float lamps = step(length(fract(vCity / 24.0) - 0.5), 0.12);
        totalEmissiveRadiance += vec3(1.0, 0.6, 0.22) * uNight * onRoad * (0.25 + lamps * 3.0);`,
    });
    this.lightMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: shared,
      vertexShader: `attribute vec3 color; varying vec3 vC; uniform float uNight, uTime;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          float blink = color.b > 1.5 ? step(0.75, fract(uTime * 1.2 - position.z * 0.004 - position.x * 0.004)) * 2.0 : 1.0;
          vC = min(color, vec3(1.0)) * blink * (0.35 + uNight * 1.8);
          gl_PointSize = clamp((1400.0 + uNight * 2200.0) / -mv.z, 1.5, 9.0); }`,
      fragmentShader: `varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(vC * smoothstep(0.5, 0.1, d) * 2.0, 1.0); }`,
    });
  }

  // ------------------------------------------------------------ terrain tiles
  request(node, dist) {
    if (this.tiles.has(node.key) || this.pending.has(node.key)) return;
    node.dist = dist / node.size;
    this.queue.push(node);
  }

  dispatch() {
    this.queue.sort((a, b) => a.dist - b.dist);
    const density = this.settings.trees;
    for (const node of this.queue) {
      if (this.workers.length) {
        const w = this.workers.reduce((a, b) => (a.busy <= b.busy ? a : b));
        if (w.busy >= 2) break;
        w.busy++;
        this.pending.add(node.key);
        w.postMessage({ type: 'tile', map: MAP, key: node.key, x0: node.x, z0: node.z, size: node.size, density });
      } else {
        this.addTile(node.key, buildTile(node.x, node.z, node.size, density));
        break;
      }
    }
    this.queue.length = 0;
  }

  addTile(key, data) {
    const [size, ix, iz] = key.split(':').map(Number);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(data.nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(data.col, 3));
    geo.setIndex(this.index);
    const cy = (data.minY + data.maxY) / 2;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(size / 2, cy, size / 2), Math.hypot(size * 0.71, (data.maxY - data.minY) / 2 + size / 20));
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    group.add(mesh);
    const trees = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3();
    data.trees.forEach((arr, type) => {
      const n = arr.length / 4;
      if (!n) return;
      const inst = new THREE.InstancedMesh(this.treeGeos[type], this.treeMat, n);
      for (let i = 0; i < n; i++) {
        const k = i * 4, sc = arr[k + 3];
        q.setFromAxisAngle(up, (i * 2.399) % 6.283);
        m.compose(p.set(arr[k], arr[k + 1], arr[k + 2]), q, s.set(sc, sc, sc));
        inst.setMatrixAt(i, m);
      }
      inst.computeBoundingSphere();
      group.add(inst); trees.push(inst);
    });
    group.position.set(ix * size - this.origin.x, 0, iz * size - this.origin.z);
    group.visible = false;
    this.scene.add(group);
    this.tiles.set(key, { group, geo, trees, x: ix * size, z: iz * size, size, minY: data.minY, maxY: data.maxY, used: this.frame });
  }

  removeTile(key) {
    const t = this.tiles.get(key);
    this.scene.remove(t.group);
    t.geo.setIndex(null);
    t.geo.dispose();
    t.trees.forEach((i) => i.dispose());
    this.tiles.delete(key);
  }

  node(size, ix, iz) { return { key: size + ':' + ix + ':' + iz, size, ix, iz, x: ix * size, z: iz * size }; }

  select(n, px, py, pz) {
    const dx = Math.max(n.x - px, 0, px - n.x - n.size), dz = Math.max(n.z - pz, 0, pz - n.z - n.size);
    const dist = Math.hypot(dx, dz, Math.max(0, py - 600) * 0.8);
    if (dist > this.settings.viewDistance) return;
    const tile = this.tiles.get(n.key);
    if (tile) tile.used = this.frame;
    if (n.size > LEAF && dist < n.size * this.settings.lod) {
      const kids = [];
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) kids.push(this.node(n.size / 2, n.ix * 2 + i, n.iz * 2 + j));
      let ready = true;
      for (const k of kids) {
        const t = this.tiles.get(k.key);
        if (t) t.used = this.frame;
        else { ready = false; this.request(k, Math.hypot(k.x + k.size / 2 - px, k.z + k.size / 2 - pz)); }
      }
      if (ready) { kids.forEach((k) => this.select(k, px, py, pz)); return; }
    }
    if (tile) { tile.group.visible = true; this.visibleTiles++; }
    else this.request(n, dist);
  }

  // Swaps the whole world for another map.
  setMap(id) {
    if (id === MAP) return false;
    setMap(id);
    this.rebuild();
    this.pending.clear();
    for (const s of this.sites.values()) this.dropSite(s);
    this.sites.clear();
    this.ocean.shore = null;
    this.city?.dispose();
    this.city = id === 'nyc' ? new NYCCity(this.scene, this) : null;
    return true;
  }

  dropSite(s) {
    this.scene.remove(s.group);
    s.group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      if (o.geometry) o.geometry.dispose();
      if (o.material?.map && o.material !== this.buildingMat) { o.material.map.dispose(); o.material.dispose(); }
    });
  }

  // ------------------------------------------------------------ sites
  buildCity(site) {
    const g = new THREE.Group(), boxes = [], rnd = (i, j, k) => hash(i + Math.round(site.x), j + Math.round(site.z), k);
    const BLOCK = 120, list = [];
    for (let j = -13; j <= 13; j++) for (let i = -13; i <= 13; i++) {
      const bx = i * BLOCK, bz = j * BLOCK, d = Math.hypot(bx, bz) / 1600;
      if (d > 1 || (i % 5 === 0 && j % 5 === 0)) continue;
      const core = Math.pow(Math.max(0, 1 - d), 2);
      const n = d < 0.35 ? 1 : 3;
      for (let k = 0; k < n; k++) {
        if (rnd(i, j, 10 + k) < 0.1) continue;
        const w = n === 1 ? 38 + rnd(i, j, 1) * 40 : 22 + rnd(i, j, 20 + k) * 22;
        const dp = n === 1 ? 38 + rnd(i, j, 2) * 40 : 22 + rnd(i, j, 30 + k) * 20;
        const h = 14 + rnd(i, j, 40 + k) * 30 + core * (80 + Math.pow(rnd(i, j, 50), 2) * 340);
        const ox = n === 1 ? 0 : (k - 1) * 30, oz = n === 1 ? 0 : (rnd(i, j, 60 + k) - 0.5) * 45;
        list.push({ x: bx + ox, z: bz + oz, w, d: dp, h, t: rnd(i, j, 70 + k) });
      }
    }
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const inst = new THREE.InstancedMesh(box, this.buildingMat, list.length);
    const m = new THREE.Matrix4(), col = new THREE.Color();
    const tints = [0xffffff, 0xc7d8ea, 0xe8d9c2, 0xa9b8c4, 0xd9b7a1, 0x9fc4c0];
    list.forEach((b, i) => {
      m.makeScale(b.w, b.h, b.d).setPosition(b.x, -2, b.z);
      inst.setMatrixAt(i, m);
      inst.setColorAt(i, col.setHex(tints[Math.floor(b.t * tints.length)]));
      boxes.push({ x: site.x + b.x, z: site.z + b.z, hw: b.w / 2, hd: b.d / 2, top: site.elev + b.h });
    });
    inst.computeBoundingSphere();
    g.add(inst);
    // Spires on the tallest towers, with aircraft warning lights.
    const lp = [], lc = [];
    list.filter((b) => b.h > 190).forEach((b) => {
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 2.5, 40, 6), this.metalMat);
      spire.position.set(b.x, b.h + 18, b.z); g.add(spire);
      lp.push(b.x, b.h + 39, b.z); lc.push(1, 0.05, 0.02);
    });
    if (lp.length) g.add(this.points(lp, lc));
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1700, 48).rotateX(-Math.PI / 2), this.roadMat);
    ground.position.y = 0.5;
    g.add(ground);
    return { group: g, boxes };
  }

  points(pos, col) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return new THREE.Points(geo, this.lightMat);
  }

  runwayTexture(site) {
    const num = site.num ?? ((Math.round((site.heading * 180 / Math.PI) / 10) + 35) % 36) + 1;
    const other = ((num + 17) % 36) + 1;
    return canvasTex(128, 2048, (g, w, h) => {
      g.fillStyle = '#35383b'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 6000; i++) { const v = 35 + hash(i, 1, 9) * 40; g.fillStyle = `rgb(${v},${v},${v + 3})`; g.fillRect(hash(i, 2, 9) * w, hash(i, 3, 9) * h, 2, 3); }
      g.fillStyle = 'rgba(8,8,8,0.45)';
      for (let i = 0; i < 260; i++) {
        const end = i % 2 ? 210 + hash(i, 4, 9) * 240 : h - 450 + hash(i, 4, 9) * 240;
        g.fillRect(w / 2 - 20 + (i % 3) * 16, end, 3, 30 + hash(i, 5, 9) * 60);
      }
      g.fillStyle = '#e8e8e2';
      g.fillRect(4, 0, 3, h); g.fillRect(w - 7, 0, 3, h);
      for (let y = 240; y < h - 240; y += 80) g.fillRect(w / 2 - 2, y, 4, 44);
      for (let x = 14; x < w - 14; x += 12) if (Math.abs(x + 3 - w / 2) > 8) { g.fillRect(x, 16, 6, 80); g.fillRect(x, h - 96, 6, 80); }
      for (const y of [330, h - 330 - 90]) { g.fillRect(28, y, 16, 90); g.fillRect(w - 44, y, 16, 90); }
      const label = (n, y, flip) => {
        g.save(); g.translate(w / 2, y); if (flip) g.rotate(Math.PI);
        g.scale(1, 1.7); g.font = 'bold 42px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(n).padStart(2, '0'), 0, 0); g.restore();
      };
      // Canvas bottom maps to the approach end for aircraft flying the runway heading.
      label(num, h - 160, false); label(other, 160, true);
    });
  }

  buildAirfield(site) {
    const g = new THREE.Group(), boxes = [], military = site.type === 'airbase';
    const inner = new THREE.Group(); // local frame: -Z along runway heading
    g.add(inner);
    inner.rotation.y = -site.heading;
    const flat = (w, l, mat, x, y, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2), mat);
      m.position.set(x, y, z); inner.add(m); return m;
    };
    const paved = (tex, off) => patchMaterial(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, polygonOffset: true, polygonOffsetFactor: off, polygonOffsetUnits: off }), { key: 'rw' });
    const rwTex = this.runwayTexture(site);
    flat(site.width, site.len, paved(rwTex, -6), 0, 0.55, 0);
    const taxiMat = patchMaterial(new THREE.MeshStandardMaterial({ color: military ? 0x50544c : 0x55585c, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), { key: 't' });
    flat(24, site.len * 0.9, taxiMat, 120, 0.4, 0);
    for (const z of [-site.len * 0.43, 0, site.len * 0.43]) flat(120, 24, taxiMat, 60, 0.42, z);
    flat(220, 900, taxiMat, 240, 0.38, 0);

    const solid = (w, h, d, mat, u, y, v, collide = true) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(u, y + h / 2, v); inner.add(m);
      if (collide) {
        const p = fromLocal(site, u, -v), c = Math.abs(Math.cos(site.heading)), s = Math.abs(Math.sin(site.heading));
        boxes.push({ x: p.x, z: p.z, hw: (w * c + d * s) / 2, hd: (w * s + d * c) / 2, top: site.elev + y + h });
      }
      return m;
    };
    if (military) {
      for (let i = -3; i <= 3; i++) {
        const shelter = new THREE.Mesh(new THREE.CylinderGeometry(22, 22, 46, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), this.concreteMat);
        shelter.position.set(370, 0, i * 110); inner.add(shelter);
        const p = fromLocal(site, 370, -i * 110);
        boxes.push({ x: p.x, z: p.z, hw: 23, hd: 23, top: site.elev + 22 });
      }
      const dish = new THREE.Mesh(new THREE.SphereGeometry(14, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2.6).rotateX(Math.PI * 0.75), this.metalMat);
      dish.position.set(360, 26, -600); inner.add(dish);
      solid(6, 22, 6, this.concreteMat, 360, 0, -600);
    } else {
      solid(70, 18, 420, this.concreteMat, 390, 0, 40);
      solid(72, 7, 422, this.glassMat, 390, 5, 40, false);
      for (let i = -2; i <= 2; i++) solid(60, 5, 9, this.metalMat, 330, 4, 40 + i * 80, false);
      for (let i = 0; i < 3; i++) solid(80, 26, 70, this.metalMat, 380, 0, -420 - i * 95);
      solid(90, 30, 90, this.metalMat, 380, 0, 520);
    }
    solid(10, 46, 10, this.concreteMat, 250, 0, 620);
    solid(20, 8, 20, this.glassMat, 250, 46, 620);
    solid(22, 1.5, 22, this.concreteMat, 250, 54, 620, false);

    const lp = [], lc = [], add = (u, v, r, gr, b, y = 1) => { lp.push(u, y, v); lc.push(r, gr, b); };
    const hl = site.len / 2, hw = site.width / 2 + 3;
    for (let v = -hl; v <= hl; v += 60) { add(-hw, v, 1, 0.92, 0.7); add(hw, v, 1, 0.92, 0.7); }
    for (let u = -hw; u <= hw; u += 6) { add(u, hl + 4, 0.1, 1, 0.3); add(u, -hl - 4, 1, 0.08, 0.05); }
    for (let d = 60; d <= 720; d += 45) { add(0, hl + d, 1, 1, 2); add(-4, hl + d, 0.8, 0.8, 0.8); add(4, hl + d, 0.8, 0.8, 0.8); }
    for (let v = -site.len * 0.43; v <= site.len * 0.43; v += 50) add(134, v, 0.1, 0.25, 1);
    add(250, 620, 1, 0.1, 0.05, 57);
    inner.add(this.points(lp, lc));
    // Precision approach path indicator, updated by the main loop (red/white).
    const papi = this.points([-hw - 18, 1.5, hl - 320, -hw - 27, 1.5, hl - 320, -hw - 36, 1.5, hl - 320, -hw - 45, 1.5, hl - 320], [1, 1, 1, 1, 1, 1, 1, 0, 0, 1, 0, 0]);
    inner.add(papi);
    return { group: g, boxes, papi };
  }

  updatePapi(px, py, pz) {
    for (const s of this.sites.values()) {
      if (!s.papi) continue;
      const d = fromLocal(s.site, 0, -s.site.len / 2 + 320);
      const dist = Math.hypot(px - d.x, pz - d.z);
      if (dist > 9000) continue;
      const ang = Math.atan2(py - s.site.elev, dist) * 180 / Math.PI;
      const whites = clamp(Math.round((ang - 2.5) * 2 + 1), 0, 4);
      if (s.whites === whites) continue;
      s.whites = whites;
      const c = s.papi.geometry.attributes.color;
      for (let i = 0; i < 4; i++) c.setXYZ(i, 1, i < whites ? 1 : 0, i < whites ? 1 : 0);
      c.needsUpdate = true;
    }
  }

  updateSites(px, pz) {
    const near = sitesNear(px, pz, Math.min(this.settings.viewDistance, 26000));
    const want = new Set(near.map((s) => s.id));
    for (const [id, s] of this.sites) if (!want.has(id)) { this.dropSite(s); this.sites.delete(id); }
    near.sort((a, b) => Math.hypot(a.x - px, a.z - pz) - Math.hypot(b.x - px, b.z - pz));
    for (const site of near) if (!this.sites.has(site.id)) {
      const built = site.type === 'city' ? this.buildCity(site) : this.buildAirfield(site);
      built.site = site;
      built.group.position.set(site.x - this.origin.x, site.elev, site.z - this.origin.z);
      this.scene.add(built.group);
      this.sites.set(site.id, built);
      break; // one per update keeps frame times even
    }
  }

  buildingHit(x, y, z, r) {
    if (this.city?.hit(x, y, z, r)) return true;
    for (const s of this.sites.values()) {
      if (Math.abs(x - s.site.x) > 2200 || Math.abs(z - s.site.z) > 2200) continue;
      for (const b of s.boxes) if (y < b.top && Math.abs(x - b.x) < b.hw + r && Math.abs(z - b.z) < b.hd + r) return true;
    }
    return false;
  }

  shiftOrigin(x, z) {
    this.origin.set(x, 0, z);
    for (const t of this.tiles.values()) t.group.position.set(t.x - x, 0, t.z - z);
    for (const s of this.sites.values()) s.group.position.set(s.site.x - x, s.site.elev, s.site.z - z);
    this.city?.root.position.set(-x, 0, -z);
  }

  // Drops all tiles so that quality changes take effect.
  rebuild() { for (const key of [...this.tiles.keys()]) this.removeTile(key); }

  update(px, py, pz) {
    this.frame++;
    this.detailOrigin.value.set(((this.origin.x % 2048) + 2048) % 2048, ((this.origin.z % 2048) + 2048) % 2048);
    for (const t of this.tiles.values()) t.group.visible = false;
    this.visibleTiles = 0;
    const v = this.settings.viewDistance;
    for (let iz = Math.floor((pz - v) / ROOT); iz <= Math.floor((pz + v) / ROOT); iz++)
      for (let ix = Math.floor((px - v) / ROOT); ix <= Math.floor((px + v) / ROOT); ix++)
        this.select(this.node(ROOT, ix, iz), px, py, pz);
    this.dispatch();
    if (this.frame % 4 === 0) this.updateSites(px, pz);
    this.updatePapi(px, py, pz);
    this.city?.update(px, pz, this.origin, v);
    if (this.frame % 60 === 0) for (const [key, t] of this.tiles) if (this.frame - t.used > 240) this.removeTile(key);

    const s = this.ocean.shore;
    if (!this.shorePending && (!s || Math.hypot(px - s.cx, pz - s.cz) > 1800)) {
      const msg = { type: 'shore', map: MAP, cx: Math.round(px / 100) * 100, cz: Math.round(pz / 100) * 100, extent: 12000, res: 192 };
      if (this.workers.length) { this.shorePending = true; this.workers[0].postMessage(msg); }
      else this.ocean.setShore({ ...msg, res: 64, data: buildShoreMap(msg.cx, msg.cz, msg.extent, 64) });
    }
  }
}
