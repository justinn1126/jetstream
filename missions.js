// Rings, checkpoints, challenges, exploration rewards and saved progress.
import * as THREE from './three.module.min.js';
import { MAP, height, hash, sitesNear, fromLocal, clamp } from './terrain.js';

const RING_CELL = 3200;

export const CHALLENGES = [
  { id: 'land-home', kind: 'landing', name: 'First Landing', desc: 'Land at Haven International from a 5 km final approach.', site: 'home', dist: 5000, side: 0, weather: 'clear', time: 10 },
  { id: 'land-night', kind: 'landing', name: 'Night Rain Landing', desc: 'Follow the runway lights down through rain at night.', site: 'home', dist: 6000, side: 0, weather: 'rain', time: 22 },
  { id: 'land-base', kind: 'landing', name: 'Offset Approach', desc: 'Start off the centreline and line up at Ironwood Air Base.', site: 'homebase', dist: 6000, side: 700, weather: 'scattered', time: 17.6 },
  { id: 'gates-city', kind: 'gates', name: 'Downtown Dash', desc: 'Timed run: 10 gates around Port Haven.', center: [5200, -3200], radius: 2300, alt: 420, count: 10, par: 110 },
  { id: 'gates-coast', kind: 'gates', name: 'Grand Circuit', desc: 'Timed run: 14 gates on a long loop through open country.', center: [-3000, -6000], radius: 7000, alt: 500, count: 14, par: 240 },
  { id: 'gates-low', kind: 'gates', name: 'Terrain Hugger', desc: 'Timed run: 12 low gates that follow the ground.', center: [-9000, -2000], radius: 4000, alt: 110, count: 12, par: 150 },
];

const DEFAULT_SAVE = () => ({ distance: 0, score: 0, rings: {}, visited: {}, best: {} });

export class Missions {
  constructor(scene, hooks) {
    this.scene = scene;
    this.hooks = hooks;
    this.save = DEFAULT_SAVE();
    try { Object.assign(this.save, JSON.parse(localStorage.getItem('jetstream-save') || '{}')); } catch { /* storage unavailable */ }
    this.rings = new Map();
    this.ringGeo = new THREE.TorusGeometry(1, 0.09, 10, 40);
    this.ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.9, 0.25) });
    this.gateMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 2.4, 3.2) });
    this.nextMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.7, 0.9), transparent: true, opacity: 0.4 });
    this.active = null;
    this.timer = 0;
    this.dirty = 0;
    this.scan = 0;
  }

  persist() { try { localStorage.setItem('jetstream-save', JSON.stringify(this.save)); } catch { /* storage unavailable */ } }
  resetProgress() { this.save = DEFAULT_SAVE(); this.clearRings(); this.persist(); }
  clearRings() { for (const r of this.rings.values()) this.scene.remove(r.mesh); this.rings.clear(); }

  get rank() {
    const s = this.save.score;
    return s >= 20000 ? 'Legend' : s >= 9000 ? 'Ace' : s >= 4000 ? 'Captain' : s >= 1500 ? 'Aviator' : 'Cadet';
  }

  ringAt(cx, cz) {
    // A practice line of rings lies off the home runway.
    const id = cx + ',' + cz;
    if (hash(cx, cz, 900) > 0.55) return null;
    const x = (cx + 0.2 + hash(cx, cz, 901) * 0.6) * RING_CELL, z = (cz + 0.2 + hash(cx, cz, 902) * 0.6) * RING_CELL;
    const y = Math.max(height(x, z), 0) + 90 + hash(cx, cz, 903) * 500;
    return { id, x, y, z, yaw: hash(cx, cz, 904) * Math.PI };
  }

  updateRings(px, pz) {
    if (MAP !== 'original') { if (this.rings.size) this.clearRings(); return; }
    const want = new Set(), span = 3;
    const add = (r) => {
      want.add(r.id);
      if (this.rings.has(r.id) || this.save.rings[r.id]) return;
      const mesh = new THREE.Mesh(this.ringGeo, this.ringMat);
      mesh.scale.setScalar(28);
      mesh.rotation.y = r.yaw;
      this.scene.add(mesh);
      this.rings.set(r.id, { ...r, mesh });
    };
    for (let i = 0; i < 5; i++) add({ id: 'home' + i, x: 0, y: height(0, 0) + 140 + i * 45, z: -2300 - i * 650, yaw: 0 });
    const cx = Math.floor(px / RING_CELL), cz = Math.floor(pz / RING_CELL);
    for (let j = -span; j <= span; j++) for (let i = -span; i <= span; i++) { const r = this.ringAt(cx + i, cz + j); if (r) add(r); }
    for (const [id, r] of this.rings) if (!want.has(id)) { this.scene.remove(r.mesh); this.rings.delete(id); }
  }

  award(points, title, sub) {
    this.save.score += points;
    this.hooks.toast(title, sub || `+${points} points`);
    this.persist();
  }

  // ---------------------------------------------------------------- challenges
  start(id) {
    const c = CHALLENGES.find((x) => x.id === id);
    if (!c) return null;
    this.stop();
    this.active = { ...c, time0: 0, index: 0, gates: [], done: false };
    this.timer = 0;
    if (c.kind === 'gates') {
      for (let i = 0; i < c.count; i++) {
        const a = -Math.PI / 2 + i / c.count * Math.PI * 2;
        const wob = 1 + (hash(i, c.count, 3) - 0.5) * 0.35;
        const x = c.center[0] + Math.cos(a) * c.radius * wob, z = c.center[1] + Math.sin(a) * c.radius * wob;
        this.active.gates.push({ x, z, y: 0 });
      }
      this.active.gates.forEach((g, i) => {
        let top = 0;
        for (let k = -2; k <= 2; k++) for (let l = -2; l <= 2; l++) top = Math.max(top, height(g.x + k * 130, g.z + l * 130));
        g.y = top + c.alt + hash(i, c.count, 4) * 60;
        const mesh = new THREE.Mesh(this.ringGeo, this.gateMat);
        mesh.scale.setScalar(70);
        g.mesh = mesh; this.scene.add(mesh);
      });
      this.active.gates.forEach((g, i) => {
        const n = this.active.gates[(i + 1) % c.count], p = this.active.gates[(i + c.count - 1) % c.count];
        g.mesh.rotation.y = Math.atan2(n.x - p.x, n.z - p.z);
      });
      const first = this.active.gates[0], second = this.active.gates[1];
      const dx = second.x - first.x, dz = second.z - first.z, l = Math.hypot(dx, dz);
      return { x: first.x - dx / l * 1500, y: first.y, z: first.z - dz / l * 1500, heading: Math.atan2(dx, -dz), approach: false };
    }
    const site = sitesNear(0, 0, 20000).find((s) => s.id === c.site);
    const p = fromLocal(site, c.side, -site.len / 2 - c.dist);
    this.active.siteObj = site;
    return { x: p.x, y: site.elev + (c.dist + 320) * Math.tan(3.3 * Math.PI / 180), z: p.z, heading: site.heading, approach: true, weather: c.weather, time: c.time };
  }

  stop() {
    this.active?.gates.forEach((g) => this.scene.remove(g.mesh));
    this.active = null;
  }

  // Current navigation target for the HUD, or null.
  target() {
    const a = this.active;
    if (!a || a.done) return null;
    if (a.kind === 'gates') { const g = a.gates[a.index]; return { x: g.x, y: g.y, z: g.z, label: `GATE ${a.index + 1}/${a.gates.length}` }; }
    const s = a.siteObj, p = fromLocal(s, 0, -s.len / 2 + 300);
    return { x: p.x, y: s.elev, z: p.z, label: 'TOUCHDOWN ZONE' };
  }

  status() {
    const a = this.active;
    if (!a) return null;
    if (a.kind === 'gates') return `${a.name}  ${this.timer.toFixed(1)}s  •  par ${a.par}s  •  gate ${Math.min(a.index + 1, a.gates.length)}/${a.gates.length}`;
    return `${a.name}  •  gear down, aim for under 400 fpm on the runway`;
  }

  onFlightEvent(ev, flight) {
    const a = this.active;
    if (ev.type === 'crash' && a) { a.done = true; this.hooks.result(a, false, 'Challenge failed', ev.reason); }
    if (ev.type !== 'touchdown') return;
    const fpm = Math.round(ev.sink * 196.85);
    const grade = fpm < 150 ? 'Butter smooth' : fpm < 350 ? 'Good landing' : fpm < 700 ? 'Firm landing' : 'Very hard landing';
    if (!ev.runway) { this.hooks.toast(grade + ' — off runway', `${fpm} fpm`); return; }
    const l = ev.runway;
    const score = Math.round(clamp(1000 - Math.max(0, fpm - 80) * 1.1 - Math.abs(l.u) * 6 - Math.abs(l.v + l.site.len / 2 - 350) * 0.25 - ev.bank * 500, 50, 1000));
    if (a && a.kind === 'landing' && !a.done) {
      if (l.site.id !== a.site) { this.hooks.toast('Wrong airfield', l.site.name); return; }
      a.pending = { score, grade, fpm };
    } else this.award(Math.round(score / 4), grade, `${fpm} fpm at ${l.site.name}  •  +${Math.round(score / 4)}`);
  }

  update(dt, flight, origin) {
    const p = flight.pos;
    this.scan -= dt;
    if (this.scan <= 0) {
      this.scan = 0.7;
      this.updateRings(p.x, p.z);
      for (const s of sitesNear(p.x, p.z, 2200)) {
        if (this.save.visited[s.id] || p.y - s.elev > 1500) continue;
        this.save.visited[s.id] = s.name;
        this.award(s.type === 'city' ? 250 : 300, 'Discovered ' + s.name, `Exploration reward  •  ${Object.keys(this.save.visited).length} places found`);
        this.hooks.sound('fanfare');
      }
    }
    const step = flight.speed * dt;
    this.save.distance += step;
    this.dirty += dt;
    if (this.dirty > 10) { this.dirty = 0; this.persist(); }

    // Swept test so fast aircraft cannot skip through a ring.
    const hit = (o, r) => {
      const ax = p.x - flight.vel.x * dt, ay = p.y - flight.vel.y * dt, az = p.z - flight.vel.z * dt;
      const bx = p.x - ax, by = p.y - ay, bz = p.z - az, l2 = bx * bx + by * by + bz * bz;
      const t = l2 > 0 ? clamp(((o.x - ax) * bx + (o.y - ay) * by + (o.z - az) * bz) / l2, 0, 1) : 0;
      return Math.hypot(ax + bx * t - o.x, ay + by * t - o.y, az + bz * t - o.z) < r + flight.spec.span * 0.25;
    };
    const pulse = performance.now() / 1000;
    for (const [id, r] of this.rings) {
      r.mesh.position.set(r.x - origin.x, r.y, r.z - origin.z);
      r.mesh.rotation.z = pulse * 0.6;
      if (hit(r, 30)) {
        this.scene.remove(r.mesh); this.rings.delete(id);
        this.save.rings[id] = 1;
        this.award(100, 'Flight ring collected', `+100  •  ${Object.keys(this.save.rings).length} total`);
        this.hooks.sound('chime');
      }
    }

    const a = this.active;
    if (!a) return;
    a.gates.forEach((g, i) => {
      g.mesh.position.set(g.x - origin.x, g.y, g.z - origin.z);
      g.mesh.visible = i >= a.index && !a.done;
      g.mesh.material = i === a.index ? this.gateMat : this.nextMat;
    });
    if (a.done) return;
    if (a.kind === 'gates') {
      if (a.index > 0) this.timer += dt;
      if (hit(a.gates[a.index], 75)) {
        a.index++;
        this.hooks.sound('chime');
        if (a.index === a.gates.length) {
          a.done = true;
          const t = this.timer, best = this.save.best[a.id];
          const medal = t <= a.par * 0.8 ? 'GOLD' : t <= a.par ? 'SILVER' : 'BRONZE';
          if (!best || t < best) this.save.best[a.id] = t;
          const pts = medal === 'GOLD' ? 1500 : medal === 'SILVER' ? 1000 : 500;
          this.save.score += pts; this.persist();
          this.hooks.result(a, true, `${medal} medal`, `Time ${t.toFixed(1)}s${best ? `  •  previous best ${best.toFixed(1)}s` : ''}  •  +${pts}`);
        }
      }
    } else if (a.pending && flight.speed < 8 && flight.onGround) {
      a.done = true;
      const { score, grade, fpm } = a.pending;
      const best = this.save.best[a.id];
      if (!best || score > best) this.save.best[a.id] = score;
      this.save.score += score; this.persist();
      this.hooks.result(a, true, `${grade}: ${score}/1000`, `Touchdown ${fpm} fpm${best ? `  •  previous best ${best}` : ''}`);
    }
  }
}
