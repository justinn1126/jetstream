// The New York City map: land, water, elevation, parks and airfields.
// Shared by the main thread and the terrain worker, so it must not import Three.js.
import { SHAPES } from './nyc-data.js';

const LAT = 40.73, LON = -73.97, KX = Math.cos(LAT * Math.PI / 180) * 111320, KZ = 111132;
export const geo = (lat, lon) => [(lon - LON) * KX, -(lat - LAT) * KZ];

// ------------------------------------------------------------- distance field
const CELL = 40, X0 = -34000, Z0 = -32000, NX = 1700, NZ = 1700;
let sdf = null, boro = null;

function build() {
  boro = new Uint8Array(NX * NZ);
  const xs = [];
  // Later shapes never overwrite a borough, so the hand-traced neighbours cannot spill into the city.
  for (const code of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const rings = SHAPES.filter((s) => s.b === code);
    for (let j = 0; j < NZ; j++) {
      const z = Z0 + (j + 0.5) * CELL;
      xs.length = 0;
      // Even-odd fill over all rings of one borough handles holes.
      for (const { p } of rings) for (let i = 0, n = p.length; i < n; i += 2) {
        const ax = p[i], az = p[i + 1], bx = p[(i + 2) % n], bz = p[(i + 3) % n];
        if ((az > z) !== (bz > z)) xs.push(ax + (z - az) / (bz - az) * (bx - ax));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - X0) / CELL - 0.5)), i1 = Math.min(NX - 1, Math.floor((xs[k + 1] - X0) / CELL - 0.5));
        for (let i = i0; i <= i1; i++) if (!boro[j * NX + i]) boro[j * NX + i] = code;
      }
    }
  }
  // Two-pass chamfer distance to the coast, positive on land.
  const dist = (inside) => {
    const d = new Float32Array(NX * NZ);
    for (let k = 0; k < d.length; k++) d[k] = (boro[k] > 0) === inside ? 1e9 : 0;
    const relax = (k, o, w) => { if (d[o] + w < d[k]) d[k] = d[o] + w; };
    for (let j = 1; j < NZ; j++) for (let i = 1; i < NX - 1; i++) {
      const k = j * NX + i;
      relax(k, k - 1, 1); relax(k, k - NX, 1); relax(k, k - NX - 1, 1.414); relax(k, k - NX + 1, 1.414);
    }
    for (let j = NZ - 2; j >= 0; j--) for (let i = NX - 2; i > 0; i--) {
      const k = j * NX + i;
      relax(k, k + 1, 1); relax(k, k + NX, 1); relax(k, k + NX + 1, 1.414); relax(k, k + NX - 1, 1.414);
    }
    return d;
  };
  const a = dist(true), b = dist(false);
  sdf = new Float32Array(NX * NZ);
  for (let k = 0; k < sdf.length; k++) sdf[k] = (boro[k] ? a[k] - 0.5 : 0.5 - b[k]) * CELL;
}

/** Signed distance to the coast in metres, bilinear. Outside the grid the edge value carries on. */
export function coast(x, z) {
  if (!sdf) build();
  const fx = Math.min(NX - 1.001, Math.max(0, (x - X0) / CELL - 0.5)), fz = Math.min(NZ - 1.001, Math.max(0, (z - Z0) / CELL - 0.5));
  const i = Math.floor(fx), j = Math.floor(fz);
  const k = j * NX + i, tx = fx - i, tz = fz - j;
  return (sdf[k] * (1 - tx) + sdf[k + 1] * tx) * (1 - tz) + (sdf[k + NX] * (1 - tx) + sdf[k + NX + 1] * tx) * tz;
}
export function borough(x, z) {
  if (!boro) build();
  const i = Math.min(NX - 1, Math.max(0, Math.floor((x - X0) / CELL))), j = Math.min(NZ - 1, Math.max(0, Math.floor((z - Z0) / CELL)));
  return boro[j * NX + i];
}

// ------------------------------------------------------------------ elevation
// [lat, lon, peak metres, radius metres]
const HILLS = [
  [40.855, -73.937, 55, 1300], [40.897, -73.910, 60, 1600], [40.600, -74.108, 115, 2300], [40.625, -74.095, 60, 1800],
  [40.665, -73.975, 40, 1500], [40.730, -73.810, 35, 3000], [40.862, -73.968, 85, 800], [40.892, -73.953, 100, 900],
  [40.835, -73.988, 65, 800], [40.765, -74.035, 40, 1000], [40.790, -74.270, 150, 3500], [40.940, -73.860, 70, 3000],
].map(([a, o, h, r]) => [...geo(a, o), h, r]);

export function nycHeight(x, z) {
  const d = coast(x, z);
  if (d <= 0) return Math.max(-28, -2.5 + d * 0.06);
  let h = 3 + Math.min(1, d / 700) * 5, hills = 0;
  for (const [hx, hz, hh, r] of HILLS) {
    const q = ((x - hx) ** 2 + (z - hz) ** 2) / (r * r);
    if (q < 6) hills = Math.max(hills, hh * Math.exp(-q));
  }
  h += hills * Math.min(1, d / 250);
  return d < 25 ? -2.5 + (h + 2.5) * (d / 25) : h;
}

// ---------------------------------------------------------------------- parks
const PARKS = [
  [[40.7681, -73.9819], [40.7644, -73.9730], [40.7968, -73.9493], [40.8005, -73.9582]],  // Central Park
  [[40.6720, -73.9700], [40.6615, -73.9620], [40.6500, -73.9720], [40.6608, -73.9800]],  // Prospect Park
  [[40.7640, -73.8480], [40.7500, -73.8350], [40.7200, -73.8300], [40.7270, -73.8500], [40.7500, -73.8520]], // Flushing Meadows
  [[40.9100, -73.9000], [40.9100, -73.8800], [40.8830, -73.8800], [40.8830, -73.9000]],  // Van Cortlandt
  [[40.8850, -73.8150], [40.8780, -73.7850], [40.8500, -73.8050], [40.8620, -73.8200]],  // Pelham Bay
  [[40.8680, -73.8850], [40.8650, -73.8700], [40.8450, -73.8720], [40.8500, -73.8850]],  // Bronx Park
  [[40.7120, -73.8700], [40.7080, -73.8350], [40.6970, -73.8420], [40.7000, -73.8700]],  // Forest Park
  [[40.6050, -74.1500], [40.5980, -74.1050], [40.5650, -74.1150], [40.5700, -74.1550]],  // Staten Island Greenbelt
  [[40.7130, -74.0600], [40.7080, -74.0450], [40.6950, -74.0600], [40.7000, -74.0700]],  // Liberty State Park
  [[40.7045, -74.0180], [40.7035, -74.0130], [40.7005, -74.0145], [40.7020, -74.0185]],  // The Battery
  [[40.6915, -74.0480], [40.6915, -74.0420], [40.6875, -74.0420], [40.6875, -74.0480]],  // Liberty Island
].map((p) => p.map(([a, o]) => geo(a, o)));

export function inPark(x, z) {
  for (const p of PARKS) {
    let inside = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [ax, az] = p[i], [bx, bz] = p[j];
      if ((az > z) !== (bz > z) && x < ax + (z - az) / (bz - az) * (bx - ax)) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

// ------------------------------------------------------------------ airfields
// One main runway each, on its real true heading.
const field = (id, name, lat, lon, hdg, len, num) => {
  const [x, z] = geo(lat, lon);
  return { id, type: 'airport', name, x, z, heading: hdg * Math.PI / 180, len, width: 60, elev: 6, radius: 1900, nyc: true, num };
};
export const NYC_SITES = [
  field('jfk', 'John F. Kennedy Intl', 40.6440, -73.7790, 31, 3400, 4),
  field('lga', 'LaGuardia', 40.7760, -73.8720, 31, 2100, 4),
  field('ewr', 'Newark Liberty Intl', 40.6910, -74.1740, 26, 3000, 4),
];
