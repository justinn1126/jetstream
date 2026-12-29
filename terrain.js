// Deterministic world definition. Shared by the main thread and the terrain worker.
// Units are metres. North is -Z, east is +X, sea level is y = 0.

import { nycHeight, coast, borough, inPark, NYC_SITES } from './nyc.js';

export const SITE_CELL = 22000;
// Which map is loaded. The worker has its own copy and is told with every job.
export let MAP = 'original';
export function setMap(id) { if (id !== MAP) { MAP = id; siteCache.clear(); } }
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function hash(x, y, s = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Value noise with analytic derivatives, result in [-1,1]. Derivatives are written to D.
const D = { x: 0, y: 0 };
export function noise(x, y, s = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, s), b = hash(ix + 1, iy, s), c = hash(ix, iy + 1, s), d = hash(ix + 1, iy + 1, s);
  const k1 = b - a, k2 = c - a, k3 = a - b - c + d;
  D.x = 2 * 6 * fx * (1 - fx) * (k1 + k3 * uy);
  D.y = 2 * 6 * fy * (1 - fy) * (k2 + k3 * ux);
  return -1 + 2 * (a + k1 * ux + k2 * uy + k3 * ux * uy);
}

export function fbm(x, y, oct, s = 0) {
  let sum = 0, amp = 0.5;
  for (let i = 0; i < oct; i++) {
    sum += amp * noise(x, y, s + i);
    const nx = 1.6 * x - 1.2 * y; y = 1.2 * x + 1.6 * y; x = nx;
    amp *= 0.5;
  }
  return sum;
}

// Erosion-style fbm: octaves are damped where accumulated slope is high, which
// carves gullies and leaves smooth ridgelines and valley floors.
function erosion(x, y, oct, s) {
  let sum = 0, amp = 0.5, dx = 0, dy = 0;
  for (let i = 0; i < oct; i++) {
    const n = noise(x, y, s + i);
    dx += D.x; dy += D.y;
    const r = 1 - Math.abs(n);
    sum += amp * r * r / (1 + 0.035 * (dx * dx + dy * dy));
    const nx = 1.6 * x - 1.2 * y; y = 1.2 * x + 1.6 * y; x = nx;
    amp *= 0.52;
  }
  return sum;
}

function naturalHeight(x, z, oct) {
  const wx = x + 2600 * noise(x / 9000, z / 9000, 91), wz = z + 2600 * noise(x / 9000, z / 9000, 92);
  const cont = fbm(wx / 26000, wz / 26000, 4, 7);           // continents and seas
  const isl = fbm(wx / 6200, wz / 6200, 3, 31);             // islands
  let base = cont * 420 + Math.max(0, isl - 0.12) * 520 - 30;
  // A guaranteed mountain range north-west of the starting airport.
  const home = smooth(10000, 2500, Math.hypot(wx + 12000, wz + 12000));
  if (home > 0) base = lerp(base, Math.max(base, 260), home);
  const land = smooth(-40, 110, base);
  let mm = smooth(-0.1, 0.34, fbm(wx / 24000, wz / 24000, 3, 55)); // mountain belts
  mm = Math.max(mm, home);
  let h = base;
  if (land > 0) {
    if (mm > 0) h += Math.pow(erosion(wx / 6400, wz / 6400, oct, 13), 1.7) * 3300 * mm * land;
    h += fbm(wx / 1500, wz / 1500, Math.max(2, oct - 3), 71) * 90 * land * (1 - mm * 0.5);
  }
  // Flatten the strip around sea level into beaches and shelves.
  if (h > -12 && h < 22) h = h * (0.35 + 0.65 * smooth(0, 22, Math.abs(h)));
  return Math.max(h, -90);
}

const siteCache = new Map();
const PRE = ['Haven', 'Kestrel', 'Aurora', 'Cobalt', 'Sable', 'Meridian', 'Orchid', 'Falcon', 'Juniper', 'Vesper', 'Solace', 'Harbor', 'Summit', 'Amber', 'Delta', 'Nova'];
const SUF = ['Bay', 'Ridge', 'Point', 'Field', 'Sound', 'Valley', 'Reach', 'Cove', 'Mesa', 'Fjord'];

function makeSite(id, type, name, x, z, heading) {
  const s = { id, type, name, x, z, heading, len: type === 'airbase' ? 3200 : 2800, width: type === 'airbase' ? 70 : 60, elev: 0 };
  s.elev = type === 'city' ? clamp(naturalHeight(x, z, 5), 9, 90) : clamp(naturalHeight(x, z, 5), 9, 420);
  s.radius = type === 'city' ? 1900 : 1900;
  return s;
}

export function sitesInCell(cx, cz) {
  const key = cx + ',' + cz;
  let list = siteCache.get(key);
  if (list) return list;
  list = [];
  if (MAP === 'nyc') {
    list.push(...NYC_SITES.filter((s) => Math.round(s.x / SITE_CELL) === cx && Math.round(s.z / SITE_CELL) === cz));
  } else if (cx === 0 && cz === 0) {
    list.push(makeSite('home', 'airport', 'Haven International', 0, 0, 0));
    list.push(makeSite('homecity', 'city', 'Port Haven', 5200, -3200, 0));
    list.push(makeSite('homebase', 'airbase', 'Ironwood Air Base', -8200, 6800, Math.PI / 2));
  } else {
    const r = (i) => hash(cx, cz, 200 + i);
    const name = PRE[Math.floor(r(0) * PRE.length)] + ' ' + SUF[Math.floor(r(1) * SUF.length)];
    const x = cx * SITE_CELL + (r(2) - 0.5) * SITE_CELL * 0.45;
    const z = cz * SITE_CELL + (r(3) - 0.5) * SITE_CELL * 0.45;
    const roll = r(4), heading = Math.floor(r(5) * 8) * Math.PI / 8;
    if (roll < 0.42) {
      list.push(makeSite(key + 'a', 'airport', name + ' Airport', x, z, heading));
      if (r(6) < 0.6) list.push(makeSite(key + 'c', 'city', name + ' City', x + 5200, z + (r(7) - 0.5) * 3000, 0));
    } else if (roll < 0.58) list.push(makeSite(key + 'b', 'airbase', name + ' Air Base', x, z, heading));
    else if (roll < 0.74) list.push(makeSite(key + 'c', 'city', name + ' City', x, z, 0));
  }
  siteCache.set(key, list);
  if (siteCache.size > 4000) siteCache.clear();
  return list;
}

export function sitesNear(x, z, r) {
  const out = [];
  for (let cz = Math.round((z - r) / SITE_CELL); cz <= Math.round((z + r) / SITE_CELL); cz++)
    for (let cx = Math.round((x - r) / SITE_CELL); cx <= Math.round((x + r) / SITE_CELL); cx++)
      for (const s of sitesInCell(cx, cz)) if (Math.hypot(s.x - x, s.z - z) <= r) out.push(s);
  return out;
}

// Coordinates relative to a site: u across the runway, v along it (positive toward the heading).
export function toLocal(s, x, z) {
  const dx = x - s.x, dz = z - s.z, sn = Math.sin(s.heading), cs = Math.cos(s.heading);
  return { u: dx * cs + dz * sn, v: dx * sn - dz * cs };
}
export function fromLocal(s, u, v) {
  const sn = Math.sin(s.heading), cs = Math.cos(s.heading);
  return { x: s.x + u * cs + v * sn, z: s.z + u * sn - v * cs };
}

export function height(x, z, oct = 7) {
  if (MAP === 'nyc') return nycGround(x, z);
  let h = naturalHeight(x, z, oct);
  const cx = Math.round(x / SITE_CELL), cz = Math.round(z / SITE_CELL);
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    for (const s of sitesInCell(cx + i, cz + j)) {
      const dx = x - s.x, dz = z - s.z, d2 = dx * dx + dz * dz;
      if (d2 > 121e6) continue;
      // Sites that fall in open water get an island with a ragged, natural coast.
      if (d2 < 49e6 && h < s.elev) {
        const dd = Math.sqrt(d2) + noise(x / 1300, z / 1300, 301) * 1100 + noise(x / 420, z / 420, 302) * 350;
        if (dd < 4600) h = Math.max(h, lerp(-35, s.elev * 0.9 + noise(x / 600, z / 600, 303) * 5, smooth(4600, 2100, dd)));
      }
      // Keep approach paths clear: terrain may only rise gently away from a site.
      const d = Math.sqrt(d2), lim = s.elev + 15 + Math.max(0, d - 2000) * 0.2;
      if (h > lim) h = lerp(lim, h, smooth(3500, 6000, d));
      if (s.type !== 'city') {
        const a = toLocal(s, x, z), corridor = s.elev + 15 + Math.max(0, Math.abs(a.v) - s.len / 2 - 400) * 0.035;
        if (h > corridor) h = lerp(corridor, h, Math.max(smooth(900, 2600, Math.abs(a.u)), smooth(8000, 10500, Math.abs(a.v))));
      }
      let out;
      if (s.type === 'city') out = d - 1750;
      else {
        const l = toLocal(s, x, z);
        out = Math.hypot(Math.max(0, Math.abs(l.u) - 520), Math.max(0, Math.abs(l.v) - s.len / 2 - 350));
      }
      if (out < 800) h = lerp(s.elev, h, smooth(0, 800, out));
    }
  }
  return h;
}

// Coast and hills, levelled around the runways.
function nycGround(x, z) {
  let h = nycHeight(x, z);
  for (const s of NYC_SITES) {
    if (Math.abs(x - s.x) > 3000 || Math.abs(z - s.z) > 3000) continue;
    const l = toLocal(s, x, z);
    const out = Math.hypot(Math.max(0, l.u - 460, -90 - l.u), Math.max(0, Math.abs(l.v) - s.len / 2 - 120));
    if (out < 150) h = lerp(s.elev, h, smooth(0, 150, out));
  }
  return h;
}

function nycColor(x, z, h, ny) {
  const v = noise(x / 90, z / 90, 5), d = coast(x, z);
  if (h < 0.5) return mix3(C.seabed, C.sand, smooth(-14, 0.5, h));
  if (inPark(x, z)) return mix3(C.forest, C.meadow, clamp(0.4 + v, 0, 1));
  const b = borough(x, z);
  let c = mix3([0.085, 0.085, 0.082], [0.17, 0.16, 0.14], clamp(0.5 + v, 0, 1));
  // Leafier towards the edges of the region.
  if (b >= 5) c = mix3(c, C.grass, clamp(0.4 + noise(x / 800, z / 800, 6), 0, 0.85));
  if (d < 30) c = mix3(C.rock, c, clamp(d / 30, 0, 1));
  return mix3(c, C.rock, smooth(0.2, 0.4, 1 - ny));
}

export function climate(x, z, h) {
  // South (+Z) is warm, north (-Z) is cold, with noisy boundaries.
  const temp = clamp(0.5 + z / 70000 + fbm(x / 21000, z / 21000, 3, 101) * 0.75 - Math.max(0, h) / 3600, 0, 1);
  const moist = clamp(0.55 + fbm(x / 17000, z / 17000, 3, 131) * 1.3 + x / 160000, 0, 1);
  return { temp, moist };
}

const C = {
  seabed: [0.10, 0.16, 0.14], sand: [0.62, 0.52, 0.33], grass: [0.10, 0.19, 0.05], meadow: [0.20, 0.25, 0.07],
  jungle: [0.025, 0.12, 0.03], desert: [0.55, 0.30, 0.13], dune: [0.70, 0.45, 0.20], tundra: [0.22, 0.22, 0.17],
  snow: [0.82, 0.85, 0.90], rock: [0.17, 0.14, 0.12], redrock: [0.33, 0.14, 0.08], forest: [0.04, 0.11, 0.035],
};
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export function surfaceColor(x, z, h, ny) {
  if (MAP === 'nyc') return nycColor(x, z, h, ny);
  const { temp, moist } = climate(x, z, h);
  const v = noise(x / 420, z / 420, 5);
  let c = mix3(C.grass, C.meadow, clamp(0.5 + v, 0, 1));
  c = mix3(c, C.forest, smooth(0.5, 0.75, moist + v * 0.25));
  c = mix3(c, C.jungle, smooth(0.58, 0.72, temp) * smooth(0.5, 0.65, moist));
  const des = smooth(0.6, 0.72, temp) * (1 - smooth(0.4, 0.55, moist));
  c = mix3(c, mix3(C.desert, C.dune, clamp(0.5 + noise(x / 1300, z / 1300, 8), 0, 1)), des);
  c = mix3(c, C.tundra, 1 - smooth(0.24, 0.36, temp));
  c = mix3(c, C.sand, 1 - smooth(2.5, 9, h));
  const rock = smooth(0.14, 0.3, 1 - ny);
  c = mix3(c, mix3(C.rock, C.redrock, des), rock);
  const snow = (1 - smooth(0.16, 0.27, temp + v * 0.05)) * smooth(0.55, 0.8, ny) * smooth(2, 8, h);
  c = mix3(c, C.snow, snow);
  if (h < 0.5) c = mix3(C.seabed, C.sand, smooth(-14, 0.5, h));
  return c;
}

// Builds the mesh data for one square terrain tile.
export function buildTile(x0, z0, size, treeDensity) {
  const N = 33, step = size / (N - 1), oct = size <= 2048 ? 7 : size <= 8192 ? 6 : 5;
  const hs = new Float32Array((N + 2) * (N + 2));
  for (let j = 0; j < N + 2; j++) for (let i = 0; i < N + 2; i++)
    hs[j * (N + 2) + i] = height(x0 + (i - 1) * step, z0 + (j - 1) * step, oct);
  const total = N * N + N * 4;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let minY = 1e9, maxY = -1e9;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, c = (j + 1) * (N + 2) + i + 1, h = hs[c];
    let nx = hs[c - 1] - hs[c + 1], ny = 2 * step, nz = hs[c - (N + 2)] - hs[c + (N + 2)];
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    pos.set([i * step, h, j * step], k * 3);
    nor.set([nx, ny, nz], k * 3);
    col.set(surfaceColor(x0 + i * step, z0 + j * step, h, ny), k * 3);
    minY = Math.min(minY, h); maxY = Math.max(maxY, h);
  }
  // Skirts hide cracks between levels of detail.
  const edges = [(i) => i, (i) => (N - 1) * N + i, (i) => i * N, (i) => i * N + N - 1];
  for (let e = 0; e < 4; e++) for (let i = 0; i < N; i++) {
    const src = edges[e](i), dst = N * N + e * N + i;
    pos.set([pos[src * 3], pos[src * 3 + 1] - step * 1.5, pos[src * 3 + 2]], dst * 3);
    nor.set(nor.subarray(src * 3, src * 3 + 3), dst * 3);
    col.set(col.subarray(src * 3, src * 3 + 3), dst * 3);
  }

  // Vegetation: [x, y, z, scale] per instance, grouped by species.
  const trees = [[], [], [], []]; // conifer, broadleaf, palm, cactus
  if (size <= 2048 && treeDensity > 0 && maxY > 2) {
    const gap = (size <= 1024 ? 36 : 60) / Math.sqrt(treeDensity), n = Math.floor(size / gap);
    const near = sitesNear(x0 + size / 2, z0 + size / 2, size + 3000);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const wx = Math.round(x0 / gap) + i, wz = Math.round(z0 / gap) + j;
      const lx = (i + hash(wx, wz, 1)) * gap, lz = (j + hash(wx, wz, 2)) * gap;
      if (lx >= size || lz >= size) continue;
      const x = x0 + lx, z = z0 + lz;
      const fi = lx / step, fj = lz / step, ii = Math.min(N - 2, fi | 0), jj = Math.min(N - 2, fj | 0);
      const a = hs[(jj + 1) * (N + 2) + ii + 1], b = hs[(jj + 1) * (N + 2) + ii + 2];
      const c = hs[(jj + 2) * (N + 2) + ii + 1], d = hs[(jj + 2) * (N + 2) + ii + 2];
      const tx = fi - ii, tz = fj - jj;
      // Same triangle split as the tile mesh, so trunks sit on the surface.
      const h = tx + tz <= 1 ? a + (b - a) * tx + (c - a) * tz : d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
      if (h < 3.5 || h > 1500 || Math.abs(b - a) + Math.abs(c - a) > step * 0.8) continue;
      let blocked = false;
      for (const s of near) {
        if (s.type === 'city') { if (Math.hypot(x - s.x, z - s.z) < 1850) blocked = true; }
        else { const l = toLocal(s, x, z); if (Math.abs(l.u) < 620 && Math.abs(l.v) < s.len / 2 + 900) blocked = true; }
      }
      if (blocked || (MAP === 'nyc' && !inPark(x, z))) continue;
      const { temp, moist } = climate(x, z, h);
      const clump = noise(x / 650, z / 650, 44) * 0.6 + (moist - 0.45) * 1.7;
      const r = hash(wx, wz, 3);
      let type = -1;
      if (temp > 0.6 && moist < 0.48) { if (r < 0.025) type = 3; }
      else if (h < 14 && temp > 0.55) { if (r < 0.3) type = 2; }
      else if (r < clump) type = temp < 0.42 ? 0 : temp > 0.62 ? (r < clump * 0.35 ? 2 : 1) : (noise(x / 900, z / 900, 45) > 0 ? 0 : 1);
      if (type >= 0) trees[type].push(lx, h - 0.4, lz, 0.75 + hash(wx, wz, 4) * 0.8);
    }
  }
  return { pos, nor, col, minY, maxY, trees: trees.map((t) => new Float32Array(t)) };
}

export function buildShoreMap(cx, cz, extent, res) {
  const data = new Uint8Array(res * res * 4);
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const h = height(cx + (i / res - 0.5) * extent, cz + (j / res - 0.5) * extent, 5);
    const v = clamp(Math.round((h + 40) * 4), 0, 255);
    data.set([v, v, v, 255], (j * res + i) * 4);
  }
  return data;
}
