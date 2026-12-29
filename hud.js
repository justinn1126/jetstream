// Canvas HUD, mini-map and world map rendering.
import { MAP, height, surfaceColor, sitesNear, clamp, toLocal } from './terrain.js';
import { MODE_LABEL } from './physics.js';
import { CAMERA_LABEL } from './camera.js';
import { WEATHER } from './environment.js';
import { NYC_LABELS } from './city-nyc.js';

const GREEN = '#8dffc0', DIM = 'rgba(141,255,192,0.65)', AMBER = '#ffc857', RED = '#ff5a5a';

function mapColor(x, z, h) {
  if (h < 0) { const t = clamp(-h / 80, 0, 1); return [28 - t * 20, 110 - t * 75, 150 - t * 70]; }
  const c = surfaceColor(x, z, h, 1 - clamp((h - 500) / 3000, 0, 0.3));
  const shade = clamp(0.95 + (height(x - 150, z - 150, 4) - h) / -900, 0.6, 1.3);
  return c.map((v) => Math.pow(v, 1 / 2.2) * 255 * shade);
}

// Incrementally rasterises a square map region so it never stalls a frame.
export class MapRaster {
  constructor(res) {
    this.res = res;
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = res;
    this.g = this.canvas.getContext('2d');
    this.back = document.createElement('canvas'); this.back.width = this.back.height = res;
    this.bg = this.back.getContext('2d');
    this.img = this.bg.createImageData(res, res);
    this.row = -1; this.view = null; this.pending = null;
  }
  request(cx, cz, extent) { this.pending = { cx, cz, extent }; this.row = 0; }
  step(budgetMs) {
    if (this.row < 0) return;
    const { cx, cz, extent } = this.pending, n = this.res, t0 = performance.now();
    while (this.row < n && performance.now() - t0 < budgetMs) {
      const z = cz + ((this.row + 0.5) / n - 0.5) * extent;
      for (let i = 0; i < n; i++) {
        const x = cx + ((i + 0.5) / n - 0.5) * extent, c = mapColor(x, z, height(x, z, 4));
        this.img.data.set([c[0], c[1], c[2], 255], (this.row * n + i) * 4);
      }
      this.row++;
    }
    if (this.row >= n) {
      this.row = -1;
      this.bg.putImageData(this.img, 0, 0);
      this.g.drawImage(this.back, 0, 0);
      this.view = this.pending;
    }
  }
}

export class Hud {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.mini = new MapRaster(96);
    this.resize();
  }
  resize() {
    this.canvas.width = Math.min(innerWidth, 1920);
    this.canvas.height = Math.round(this.canvas.width * innerHeight / innerWidth);
  }
  clear() { this.g.clearRect(0, 0, this.canvas.width, this.canvas.height); }

  text(t, x, y, size = 16, color = GREEN, align = 'center', bold = false) {
    const g = this.g;
    g.font = `${bold ? 'bold ' : ''}${size}px "Consolas", "Segoe UI", monospace`;
    g.textAlign = align; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillText(t, x + 1, y + 1);
    g.fillStyle = color; g.fillText(t, x, y);
  }

  tape(x, y, h, value, step, pxPerUnit, side, label, unit) {
    const g = this.g;
    g.fillStyle = 'rgba(4,16,20,0.38)'; g.fillRect(x - 46, y - h / 2, 92, h);
    g.save(); g.beginPath(); g.rect(x - 46, y - h / 2, 92, h); g.clip();
    g.strokeStyle = DIM; g.lineWidth = 1.5;
    const first = Math.floor((value - h / 2 / pxPerUnit) / step) * step;
    for (let v = first; v <= value + h / 2 / pxPerUnit; v += step) {
      const yy = y - (v - value) * pxPerUnit, edge = x + side * 46;
      g.beginPath(); g.moveTo(edge, yy); g.lineTo(edge - side * 10, yy); g.stroke();
      if (v >= 0 || label === 'ALT') this.text(Math.round(v), x, yy, 13, DIM);
    }
    g.restore();
    g.fillStyle = 'rgba(0,0,0,0.75)'; g.fillRect(x - 48, y - 17, 96, 34);
    g.strokeStyle = GREEN; g.strokeRect(x - 48, y - 17, 96, 34);
    this.text(Math.round(value), x, y, 22, GREEN, 'center', true);
    this.text(`${label} ${unit}`, x, y - h / 2 - 14, 13, DIM);
  }

  // Projects an absolute world position to HUD pixels.
  project(camera, origin, v, x, y, z) {
    v.set(x - origin.x, y, z - origin.z).applyMatrix4(camera.matrixWorldInverse);
    const behind = v.z > 0;
    v.applyMatrix4(camera.projectionMatrix);
    return { x: (v.x * 0.5 + 0.5) * this.canvas.width, y: (-v.y * 0.5 + 0.5) * this.canvas.height, behind };
  }

  draw(s) {
    const g = this.g, W = this.canvas.width, H = this.canvas.height;
    const { flight: f, camera, origin, rig, env, missions, fps, vec } = s;
    g.clearRect(0, 0, W, H);
    const k = clamp(H / 900, 0.55, 1.4);
    g.save(); g.scale(k, k);
    const w = W / k, h = H / k, mx = w * 0.045 + 10, my = h * 0.045 + 6, cx = w / 2, cy = h / 2;

    // Compass tape
    const hdg = f.heading;
    g.fillStyle = 'rgba(4,16,20,0.38)'; g.fillRect(cx - 220, my, 440, 36);
    g.save(); g.beginPath(); g.rect(cx - 220, my, 440, 36); g.clip();
    g.strokeStyle = DIM;
    for (let d = Math.floor((hdg - 50) / 5) * 5; d <= hdg + 50; d += 5) {
      const x = cx + (d - hdg) * 4.4, n = (d + 360) % 360;
      g.beginPath(); g.moveTo(x, my); g.lineTo(x, my + (n % 15 === 0 ? 10 : 5)); g.stroke();
      if (n % 15 === 0) this.text({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[n] ?? String(n / 10 | 0).padStart(2, '0'), x, my + 23, 15, n % 90 === 0 ? GREEN : DIM);
    }
    g.restore();
    g.fillStyle = GREEN; g.beginPath(); g.moveTo(cx - 7, my + 36); g.lineTo(cx + 7, my + 36); g.lineTo(cx, my + 27); g.fill();
    this.text('HDG ' + String(Math.round(hdg) % 360).padStart(3, '0') + '°', cx, my + 52, 17, GREEN, 'center', true);

    // Attitude ladder and flight path marker (chase and cockpit views)
    if (rig.mode === 'chase' || rig.mode === 'cockpit') {
      const pa = f.pitchAngle * 180 / Math.PI, bank = f.bankAngle;
      g.save(); g.translate(cx, cy); g.rotate(-bank);
      g.strokeStyle = 'rgba(141,255,192,0.5)'; g.lineWidth = 1.5;
      for (let d = -80; d <= 80; d += 10) {
        const y = (pa - d) * 6;
        if (Math.abs(y) > 130) continue;
        g.beginPath();
        if (d === 0) { g.moveTo(-190, y); g.lineTo(-60, y); g.moveTo(60, y); g.lineTo(190, y); }
        else { g.setLineDash(d < 0 ? [6, 5] : []); g.moveTo(-90, y); g.lineTo(-45, y); g.moveTo(45, y); g.lineTo(90, y); }
        g.stroke(); g.setLineDash([]);
        if (d) this.text(d, -106, y, 12, DIM);
      }
      g.restore();
      g.strokeStyle = GREEN; g.lineWidth = 2;
      g.beginPath(); g.moveTo(cx - 34, cy); g.lineTo(cx - 12, cy); g.lineTo(cx, cy + 9); g.lineTo(cx + 12, cy); g.lineTo(cx + 34, cy); g.stroke();
    }

    const kt = f.speed * 1.944 * Math.sqrt(Math.exp(-Math.max(0, f.pos.y) / 14000));
    const ft = f.pos.y * 3.281;
    this.tape(mx + 130, cy, 300, kt, 20, 1.6, 1, 'IAS', 'KT');
    this.tape(w - mx - 130, cy, 300, ft, 200, 0.16, -1, 'ALT', 'FT');
    this.text(`GS ${Math.round(Math.hypot(f.vel.x, f.vel.z) * 1.944)} KT   M ${(f.speed / 340).toFixed(2)}`, mx + 130, cy + 170, 14, DIM);
    this.text(`RADAR ${Math.max(0, Math.round((f.agl ?? 0) * 3.281))} FT`, w - mx - 130, cy + 170, 14, f.agl < 100 && !f.onGround ? AMBER : DIM);

    // Vertical speed
    const fpm = f.vel.y * 196.85, vx = w - mx - 55;
    g.fillStyle = 'rgba(4,16,20,0.38)'; g.fillRect(vx, cy - 110, 14, 220);
    const bar = clamp(Math.sign(fpm) * Math.sqrt(Math.abs(fpm) / 6000), -1, 1) * 108;
    g.fillStyle = fpm < -2000 ? AMBER : GREEN; g.fillRect(vx + 3, bar > 0 ? cy - bar : cy, 8, Math.abs(bar));
    this.text('V/S', vx + 7, cy - 126, 13, DIM);
    this.text(Math.round(fpm / 10) * 10, vx + 7, cy + 128, 15, GREEN);

    // Throttle and engine status (bottom left)
    const bx = mx, by = h - my - 150;
    g.fillStyle = 'rgba(4,16,20,0.45)'; g.fillRect(bx, by, 290, 150);
    g.fillStyle = 'rgba(255,255,255,0.1)'; g.fillRect(bx + 14, by + 14, 22, 122);
    g.fillStyle = f.boost > 0.5 ? AMBER : GREEN; g.fillRect(bx + 14, by + 136 - f.throttle * 122, 22, f.throttle * 122);
    this.text(`THR ${Math.round(f.throttle * 100)}%`, bx + 50, by + 22, 20, GREEN, 'left', true);
    this.text(f.crashed ? 'ENG OFFLINE' : f.boost > 0.5 ? 'ENG AFTERBURNER' : f.throttle < 0.05 ? 'ENG IDLE' : 'ENG NOMINAL', bx + 50, by + 48, 15, f.crashed ? RED : f.boost > 0.5 ? AMBER : GREEN, 'left');
    this.text(`GEAR ${f.gearPos > 0.98 ? 'DOWN' : f.gearPos < 0.02 ? 'UP' : 'MOVING'}`, bx + 50, by + 72, 15, f.gearDown ? GREEN : DIM, 'left');
    this.text(`MODE ${MODE_LABEL[f.mode]}`, bx + 50, by + 96, 15, f.mode === 'manual' ? AMBER : GREEN, 'left');
    this.text(`G ${f.g.toFixed(1)}   CAM ${CAMERA_LABEL[rig.mode]}`, bx + 50, by + 120, 14, DIM, 'left');

    this.minimap(s, w - mx - 100, h - my - 100, 100);

    // Status lines
    const hh = Math.floor(env.time), mm = Math.floor((env.time % 1) * 60);
    this.text(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}  ${WEATHER[env.weatherKey].label.toUpperCase()}`, mx, my + 10, 16, GREEN, 'left');
    this.text(`FLOWN ${(missions.save.distance / 1000).toFixed(1)} KM`, mx, my + 34, 14, DIM, 'left');
    this.text(`${missions.rank.toUpperCase()}  ${missions.save.score} PTS`, mx, my + 56, 14, DIM, 'left');
    if (s.showFps) this.text(`${fps.value} FPS`, w - mx, my + 10, 16, fps.value < 28 ? AMBER : GREEN, 'right');
    const status = missions.status();
    if (status) this.text(status, cx, my + 80, 16, AMBER);
    else this.text('FREE FLIGHT', cx, my + 76, 13, DIM);

    // Warnings
    const blink = performance.now() % 600 < 380;
    if (f.stalled && blink) this.text('STALL — NOSE DOWN, ADD POWER', cx, cy + 190, 26, RED, 'center', true);
    else if (!f.onGround && f.vel.y < -25 && f.agl < -f.vel.y * 7 && blink) this.text('PULL UP', cx, cy + 190, 34, RED, 'center', true);
    else if (!f.onGround && !f.gearDown && f.agl < 150 && f.speed < f.spec.vstall * 1.7 && f.vel.y < -1 && blink) this.text('GEAR UP — PRESS X', cx, cy + 190, 24, AMBER, 'center', true);
    if (s.hint) this.text(s.hint, cx, h - my - 176, 18, '#ffffff');
    g.restore();

    // Navigation markers in screen pixels
    const marks = [];
    const t = missions.target();
    if (t) marks.push({ ...t, color: AMBER, main: true });
    if (s.waypoint) marks.push({ ...s.waypoint, color: '#ff7ad9', main: true });
    for (const site of s.nearSites) {
      if (site.type === 'city' || t?.label === 'TOUCHDOWN ZONE') continue;
      marks.push({ x: site.x, y: site.elev + 60, z: site.z, label: site.name, color: 'rgba(160,210,255,0.9)' });
    }
    for (const m of marks) {
      const d = Math.hypot(m.x - f.pos.x, m.z - f.pos.z);
      if (!m.main && (d < 2500 || d > 30000)) continue;
      const p = this.project(camera, origin, vec, m.x, m.y, m.z);
      const off = p.behind || p.x < 60 || p.x > W - 60 || p.y < 60 || p.y > H - 60;
      if (off) {
        if (!m.main) continue;
        let dx = p.x - W / 2, dy = p.y - H / 2;
        if (p.behind) { dx = -dx; dy = -dy; }
        const a = Math.atan2(dy, dx), r = Math.min(W, H) * 0.3;
        g.save(); g.translate(W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r); g.rotate(a);
        g.fillStyle = m.color; g.beginPath(); g.moveTo(14, 0); g.lineTo(-8, -9); g.lineTo(-8, 9); g.fill(); g.restore();
        continue;
      }
      g.strokeStyle = m.color; g.lineWidth = 2;
      g.beginPath(); g.moveTo(p.x, p.y - 9); g.lineTo(p.x + 9, p.y); g.lineTo(p.x, p.y + 9); g.lineTo(p.x - 9, p.y); g.closePath(); g.stroke();
      this.text(`${m.label}  ${(d / 1000).toFixed(1)} km`, p.x, p.y - 20, 13 * k + 2, m.color);
    }
  }

  minimap(s, x, y, r) {
    const g = this.g, f = s.flight, extent = 12000;
    const v = this.mini.view;
    if (this.mini.row < 0 && (!v || Math.hypot(v.cx - f.pos.x, v.cz - f.pos.z) > 1500)) this.mini.request(f.pos.x, f.pos.z, extent * 1.8);
    g.save();
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = 'rgba(4,16,20,0.7)'; g.fill(); g.clip();
    const hdg = f.heading * Math.PI / 180, scale = 2 * r / extent;
    g.translate(x, y); g.rotate(-hdg);
    if (v) {
      const size = v.extent * scale;
      g.globalAlpha = 0.85;
      g.drawImage(this.mini.canvas, (v.cx - f.pos.x) * scale - size / 2, (v.cz - f.pos.z) * scale - size / 2, size, size);
      g.globalAlpha = 1;
    }
    const dot = (wx, wz, color, rad) => { g.fillStyle = color; g.beginPath(); g.arc((wx - f.pos.x) * scale, (wz - f.pos.z) * scale, rad, 0, 7); g.fill(); };
    for (const site of s.nearSites) {
      if (site.type === 'city') { dot(site.x, site.z, 'rgba(220,220,230,0.8)', 1800 * scale); continue; }
      g.save(); g.translate((site.x - f.pos.x) * scale, (site.z - f.pos.z) * scale); g.rotate(site.heading);
      g.fillStyle = '#fff'; g.fillRect(-2, -site.len * scale / 2, 4, site.len * scale); g.restore();
    }
    for (const ring of s.missions.rings.values()) dot(ring.x, ring.z, AMBER, 3);
    const t = s.missions.target();
    for (const m of [t, s.waypoint]) if (m) {
      let dx = (m.x - f.pos.x) * scale, dz = (m.z - f.pos.z) * scale;
      const l = Math.hypot(dx, dz); if (l > r - 6) { dx *= (r - 6) / l; dz *= (r - 6) / l; }
      g.strokeStyle = '#ff7ad9'; g.lineWidth = 2; g.strokeRect(dx - 4, dz - 4, 8, 8);
    }
    g.restore();
    g.strokeStyle = DIM; g.lineWidth = 2; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(x, y - 9); g.lineTo(x + 6, y + 7); g.lineTo(x, y + 3); g.lineTo(x - 6, y + 7); g.fill();
    this.text('N', x + Math.sin(-hdg) * (r - 12), y - Math.cos(-hdg) * (r - 12), 14, '#fff', 'center', true);
  }
}

export class WorldMap {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.raster = new MapRaster(320);
    this.cx = 0; this.cz = 0; this.extent = 80000;
    this.dirty = 0;
  }
  open(x, z) {
    this.cx = x; this.cz = z;
    this.canvas.width = Math.min(innerWidth, 1600); this.canvas.height = Math.round(this.canvas.width * innerHeight / innerWidth);
    this.raster.request(this.cx, this.cz, this.extent * 1.3);
  }
  pan(dx, dz, dt) {
    if (!dx && !dz) return;
    this.cx += dx * this.extent * 0.45 * dt; this.cz += dz * this.extent * 0.45 * dt; this.dirty = 0.25;
  }
  zoom(f) { this.extent = clamp(this.extent * f, 12000, 320000); this.raster.request(this.cx, this.cz, this.extent * 1.3); }

  // Nearest point of interest to the crosshair.
  picked() {
    let best = null, bd = this.extent * 0.025;
    for (const s of sitesNear(this.cx, this.cz, bd)) {
      const d = Math.hypot(s.x - this.cx, s.z - this.cz);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  draw(dt, flight, waypoint, visited) {
    const g = this.g, W = this.canvas.width, H = this.canvas.height, span = Math.max(W, H);
    if (this.dirty > 0) { this.dirty -= dt; if (this.dirty <= 0) this.raster.request(this.cx, this.cz, this.extent * 1.3); }
    this.raster.step(12);
    g.fillStyle = '#06141c'; g.fillRect(0, 0, W, H);
    const scale = span / this.extent, sx = (x) => W / 2 + (x - this.cx) * scale, sy = (z) => H / 2 + (z - this.cz) * scale;
    const v = this.raster.view;
    if (v) {
      const size = v.extent * scale;
      g.drawImage(this.raster.canvas, sx(v.cx) - size / 2, sy(v.cz) - size / 2, size, size);
    }
    g.font = `${Math.max(12, H / 55)}px "Segoe UI", sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle';
    const label = (t, x, y) => { g.fillStyle = 'rgba(0,0,0,0.75)'; g.fillText(t, x + 1, y + 1); g.fillStyle = '#fff'; g.fillText(t, x, y); };
    if (this.extent < 200000) for (const s of sitesNear(this.cx, this.cz, this.extent * 0.75)) {
      const x = sx(s.x), y = sy(s.z);
      g.fillStyle = s.type === 'city' ? '#ffd166' : s.type === 'airbase' ? '#ff6b6b' : '#6bd6ff';
      if (s.type === 'city') { g.fillRect(x - 5, y - 5, 10, 10); }
      else { g.save(); g.translate(x, y); g.rotate(s.heading); g.fillRect(-2.5, -9, 5, 18); g.restore(); g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
      if (this.extent < 90000 || s.id.startsWith('home')) label(s.name + (visited[s.id] ? ' ✓' : ''), x + 10, y);
    }
    if (MAP === 'nyc') for (const m of NYC_LABELS) {
      if (!m.big && this.extent > 45000) continue;
      g.textAlign = 'center';
      label(m.t, sx(m.x), sy(m.z));
      g.textAlign = 'left';
    }
    if (waypoint) { g.strokeStyle = '#ff7ad9'; g.lineWidth = 3; g.beginPath(); g.arc(sx(waypoint.x), sy(waypoint.z), 10, 0, 7); g.stroke(); }
    if (flight) {
      g.save(); g.translate(sx(flight.pos.x), sy(flight.pos.z)); g.rotate(flight.heading * Math.PI / 180);
      g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.fill(); g.stroke(); g.restore();
    }
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(W / 2 - 18, H / 2); g.lineTo(W / 2 - 5, H / 2); g.moveTo(W / 2 + 5, H / 2); g.lineTo(W / 2 + 18, H / 2);
    g.moveTo(W / 2, H / 2 - 18); g.lineTo(W / 2, H / 2 - 5); g.moveTo(W / 2, H / 2 + 5); g.lineTo(W / 2, H / 2 + 18); g.stroke();
  }

  worldAt(px, py) {
    const scale = Math.max(this.canvas.width, this.canvas.height) / this.extent;
    return { x: this.cx + (px - this.canvas.width / 2) * scale ** -1, z: this.cz + (py - this.canvas.height / 2) / scale };
  }
}
export { toLocal };
