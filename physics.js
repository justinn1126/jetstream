// Flight model. Positions are absolute world coordinates in double precision.
import * as THREE from './three.module.min.js';
import { height, clamp, lerp, sitesNear, toLocal } from './terrain.js';

const G = 9.81, CLMAX = 1.45, ALPHA_CRIT = 0.31, ALPHA0 = -0.035;
export const MODES = ['assisted', 'manual', 'arcade'];
export const MODE_LABEL = { assisted: 'ASSISTED', manual: 'ASSIST OFF', arcade: 'ARCADE' };

const V = () => new THREE.Vector3();
const fwd = V(), up = V(), right = V(), vel = V(), acc = V(), liftDir = V(), tmp = V();
const dq = new THREE.Quaternion(), euler = new THREE.Euler();

export class Flight {
  constructor(spec, world) {
    this.spec = spec;
    this.world = world;
    this.pos = V(); this.vel = V(); this.rates = V(); // pitch, yaw, roll
    this.quat = new THREE.Quaternion();
    this.mode = 'assisted';
    this.reset(0, 100, 0, 0, 0, 0);
  }

  reset(x, y, z, heading, speed, throttle) {
    this.pos.set(x, y, z);
    this.quat.setFromEuler(euler.set(0, -heading, 0, 'YXZ'));
    this.vel.set(Math.sin(heading), 0, -Math.cos(heading)).multiplyScalar(speed);
    this.rates.set(0, 0, 0);
    this.throttle = throttle;
    this.onGround = y - this.spec.gear - height(x, z) < 1;
    this.gearDown = speed < this.spec.vstall * 1.6;
    this.gearPos = this.gearDown ? 1 : 0;
    this.boost = 0; this.alpha = 0; this.beta = 0; this.g = 1;
    this.crashed = false; this.stalled = false;
    this.airTime = 0;
    this.input = { pitch: 0, roll: 0, yaw: 0 };
    this.events = [];
  }

  groundAt(x, z) { return height(x, z); }
  get speed() { return this.vel.length(); }
  get heading() { fwd.set(0, 0, -1).applyQuaternion(this.quat); return (Math.atan2(fwd.x, -fwd.z) * 180 / Math.PI + 360) % 360; }
  get pitchAngle() { fwd.set(0, 0, -1).applyQuaternion(this.quat); return Math.asin(clamp(fwd.y, -1, 1)); }
  get bankAngle() {
    right.set(1, 0, 0).applyQuaternion(this.quat); up.set(0, 1, 0).applyQuaternion(this.quat);
    return Math.atan2(-right.y, up.y);
  }

  update(dt, input, gust) {
    if (this.crashed) return;
    const s = this.spec;
    this.input = input;
    this.gearPos = clamp(this.gearPos + (this.gearDown ? dt : -dt) / 2.2, 0, 1);
    this.throttle = clamp(this.throttle + input.throttle * dt * 0.55, 0, 1);
    this.boost = clamp(this.boost + (input.boost ? dt * 3 : -dt * 3), 0, 1);

    fwd.set(0, 0, -1).applyQuaternion(this.quat);
    up.set(0, 1, 0).applyQuaternion(this.quat);
    right.set(1, 0, 0).applyQuaternion(this.quat);

    const rho = Math.exp(-Math.max(0, this.pos.y) / 14000);
    const thin = 1 - clamp((this.pos.y - 24000) / 8000, 0, 0.7); // engines fade very high up
    const speed = this.vel.length();
    const fs = this.vel.dot(fwd), us = this.vel.dot(up), rs = this.vel.dot(right);
    this.alpha = speed > 3 ? Math.atan2(-us, Math.max(fs, 0.1)) : 0;
    this.beta = speed > 3 ? Math.asin(clamp(rs / speed, -1, 1)) : 0;

    // Full thrust with afterburner balances drag at vmax.
    const thrust = (this.throttle * s.thrust + this.boost * (s.boost - s.thrust * this.throttle)) * thin;
    if (this.mode === 'arcade') this.arcade(dt, input, thrust, speed);
    else this.aero(dt, input, thrust, speed, rho, gust);

    this.pos.addScaledVector(this.vel, dt);
    this.collide(dt);
    if (!this.onGround) this.airTime += dt;
  }

  aero(dt, input, thrust, speed, rho, gust) {
    const s = this.spec, assist = this.mode === 'assisted';
    const flaps = this.gearPos > 0.5 ? 1.18 : 1;
    const kl = G / (CLMAX * s.vstall * s.vstall);
    const q = speed * speed * rho;
    // Lift curve with a soft stall.
    const slope = CLMAX / (ALPHA_CRIT - ALPHA0);
    let cl = (this.alpha - ALPHA0) * slope;
    if (this.alpha > ALPHA_CRIT) cl = CLMAX - Math.min(1, (this.alpha - ALPHA_CRIT) / 0.2) * 0.75;
    else if (this.alpha < -ALPHA_CRIT) cl = -0.9;
    let liftA = kl * cl * flaps * q;
    liftA = clamp(liftA, -s.maxG * G * 0.6, s.maxG * G);
    this.g = this.onGround ? 1 : liftA / G;
    this.stalled = !this.onGround && speed > 1 && (this.alpha > ALPHA_CRIT * 0.98 || speed * Math.sqrt(rho) < s.vstall * 0.82);

    const kd = s.boost / (s.vmax * s.vmax) * 0.97;
    let drag = kd * q * (1 + this.gearPos * 1.6 + Math.abs(this.beta) * 3) + 0.055 * cl * cl * kl * q;
    if (this.stalled) drag += kl * q * 0.35;
    if (this.input.brake && !this.onGround) drag += kd * q * 2 + 2;

    acc.set(0, -G, 0).addScaledVector(fwd, thrust);
    if (speed > 1) {
      vel.copy(this.vel).divideScalar(speed);
      liftDir.crossVectors(right, vel).normalize();
      acc.addScaledVector(liftDir, liftA);
      acc.addScaledVector(vel, -Math.min(drag, speed / dt * 0.5));
      acc.addScaledVector(right, -this.beta * kl * q * 2.2);
    }
    this.vel.addScaledVector(acc, dt);
    // Wind gusts now influence aircraft momentum instead of translating the
    // aircraft position directly, so crosswinds build gradually and feel physical.
    if (!this.onGround && gust) this.vel.addScaledVector(gust, dt * 0.22);

    // Control authority follows dynamic pressure.
    const eff = clamp(q / (s.vstall * s.vstall * 2.2), 0.08, 1);
    const hiSpeed = 1 / (1 + Math.max(0, speed - s.vmax * 0.55) / s.vmax);
    let pitch, roll = input.roll * s.roll * eff, yaw = input.yaw * s.yaw * eff;
    const gravityTurn = speed > 20 ? clamp((liftA - G * up.y) / speed, -s.pitch, s.pitch) : 0;
    if (assist) {
      const bank = this.bankAngle, gamma = speed > 5 ? Math.asin(clamp(this.vel.y / speed, -1, 1)) : 0;
      // Angle of attack needed to hold the current flight path at this bank.
      const nNeeded = Math.cos(gamma) / Math.max(0.35, Math.cos(clamp(bank, -1.25, 1.25)));
      const trim = clamp(ALPHA0 + nNeeded * G / Math.max(1, kl * flaps * q) / slope, -0.1, ALPHA_CRIT * 0.8);
      // Stick deflection asks for angle of attack, limited by stall and G.
      const gAlpha = ALPHA0 + s.maxG * G / Math.max(1, kl * flaps * q) / slope;
      const hi = Math.min(ALPHA_CRIT * 0.93, gAlpha), lo = -0.12;
      const cmd = input.pitch >= 0 ? trim + input.pitch * Math.max(0, hi - trim) : trim + input.pitch * (trim - lo);
      pitch = clamp(gravityTurn + (cmd - this.alpha) * Math.max(2.2, s.response * 0.9), -s.pitch, s.pitch) * (this.onGround ? 0 : 1);
      // Hands-off wings levelling and a bank limit.
      if (!this.onGround) {
        if (Math.abs(input.roll) < 0.06 && Math.abs(bank) < 1.4 && up.y > 0) roll = -bank * 1.1 * eff;
        const limit = 1.35;
        if (Math.abs(bank) > limit && Math.sign(input.roll) === Math.sign(bank) && Math.abs(input.pitch) < 0.3) roll = -(bank - Math.sign(bank) * limit) * 2;
      }
      yaw += this.beta * 2.5 * eff;
    } else {
      pitch = input.pitch * s.pitch * eff * hiSpeed;
      // Natural pitch stability around the 1 g trim angle for the current speed.
      const trim1g = clamp(ALPHA0 + G / Math.max(1, kl * flaps * q) / slope, 0, 0.2);
      pitch += clamp((trim1g - this.alpha) * 2.2, -0.8, 0.8) * eff + (this.onGround ? 0 : gravityTurn * 0.6);
      yaw += this.beta * 1.6 * eff;
    }
    if (this.stalled) {
      // Nose drops and a wing may fall away.
      pitch -= (assist ? 0.12 : 0.55) * (up.y > 0 ? 1 : -1);
      if (!assist) roll += Math.sin(this.airTime * 2.3) * 0.7 + input.roll * -0.3;
    }
    if (this.onGround) {
      // Nose-wheel steering on the ground, rotation once fast enough.
      const gs = Math.min(speed, 80);
      yaw = (input.yaw + input.roll * 0.7) * clamp(gs / 12, 0, 1) * (0.55 - Math.min(0.42, gs / 190));
      roll = 0;
      const canRotate = speed > s.vstall * 0.98;
      pitch = canRotate && input.pitch > 0.05 ? input.pitch * s.pitch * 0.35 : (this.pitchAngle > 0.005 ? -0.25 : 0);
      if (this.pitchAngle > 0.22 && pitch > 0) pitch = 0;
    }
    this.integrate(dt, pitch, -yaw, -roll, s.response);
  }

  // Simplified handling: the aircraft goes where it points and cannot stall.
  arcade(dt, input, thrust, speed) {
    const s = this.spec;
    const bank = this.bankAngle, pa = this.pitchAngle;
    const target = this.throttle * s.vmax * 0.75 + this.boost * s.vmax * 0.25;
    let v = speed + clamp(target - speed, -s.thrust * 1.5, s.boost * 1.2) * dt - fwd.y * G * 0.3 * dt;
    if (this.input.brake) v -= 12 * dt;
    v = Math.max(0, v);
    const flying = !this.onGround;
    let pitch = input.pitch * s.pitch * 0.8;
    let roll = input.roll * s.roll * 0.75;
    let yaw = input.yaw * s.yaw * 1.4;
    if (flying) {
      if (Math.abs(input.roll) < 0.06) roll = -bank * 2;
      else if (Math.abs(bank) > 1.2 && Math.sign(roll) === Math.sign(bank)) roll = 0;
      if (Math.abs(input.pitch) < 0.06) pitch = -pa * 0.6;
      if (Math.abs(pa) > 1.25 && Math.sign(pitch) === Math.sign(pa)) pitch = 0;
      yaw += bank * s.pitch * 0.55; // banking turns the aircraft
    } else {
      yaw = (input.yaw + input.roll * 0.7) * clamp(speed / 12, 0, 1) * 0.45;
      roll = 0;
      pitch = v > s.vstall * 0.9 && input.pitch > 0.05 ? input.pitch * 0.4 : (pa > 0.005 ? -0.3 : 0);
    }
    this.integrate(dt, pitch, 0, -roll, 7);
    // Yaw around the world vertical keeps turns level.
    this.quat.premultiply(dq.setFromAxisAngle(tmp.set(0, 1, 0), -yaw * dt));
    fwd.set(0, 0, -1).applyQuaternion(this.quat);
    const sink = flying && v < s.vstall ? (s.vstall - v) * 0.5 : 0;
    this.vel.copy(fwd).multiplyScalar(v);
    this.vel.y -= sink;
    this.alpha = 0; this.stalled = false; this.g = 1 / Math.max(0.3, Math.cos(bank));
  }

  integrate(dt, pitch, yaw, roll, response) {
    const k = 1 - Math.exp(-dt * response);
    this.rates.x += (pitch - this.rates.x) * k;
    this.rates.y += (yaw - this.rates.y) * k;
    this.rates.z += (roll - this.rates.z) * k;
    dq.setFromEuler(euler.set(this.rates.x * dt, this.rates.y * dt, this.rates.z * dt, 'XYZ'));
    this.quat.multiply(dq).normalize();
  }

  onRunway() {
    for (const site of sitesNear(this.pos.x, this.pos.z, 2500)) {
      if (site.type === 'city') continue;
      const l = toLocal(site, this.pos.x, this.pos.z);
      if (Math.abs(l.u) < site.width / 2 + 4 && Math.abs(l.v) < site.len / 2 + 30) return { site, u: l.u, v: l.v };
    }
    return null;
  }

  collide(dt) {
    const s = this.spec, ground = height(this.pos.x, this.pos.z);
    const water = ground < 0, surface = Math.max(ground, 0) + (ground >= 0 ? 0.55 : 0);
    const clearance = this.gearPos > 0.95 ? s.gear : 1.4;
    this.agl = this.pos.y - surface - s.gear;
    if (this.world.buildingHit(this.pos.x, this.pos.y, this.pos.z, s.span * 0.3)) return this.crash('Hit a structure');

    if (this.onGround && this.vel.y > 0.4) {
      this.onGround = false;
      this.events.push({ type: 'takeoff' });
      return;
    }
    if (this.pos.y - clearance <= surface + (this.onGround ? 0.35 : 0)) {
      const sink = -this.vel.y;
      if (water) { if (this.pos.y - clearance <= surface) return this.crash('Ditched in the sea'); return; }
      if (!this.onGround) {
        const bank = Math.abs(this.bankAngle), pa = this.pitchAngle;
        if (this.gearPos < 0.95) return this.crash('Gear-up impact');
        if (sink > 9) return this.crash('Impact too hard');
        if (bank > 0.3) return this.crash('Wing strike');
        if (pa < -0.12) return this.crash('Nose-first impact');
        const hs = Math.hypot(this.vel.x, this.vel.z);
        const slopeHit = height(this.pos.x + this.vel.x * 0.3, this.pos.z + this.vel.z * 0.3) - ground;
        if (slopeHit > hs * 0.3 * 0.25 + 2) return this.crash('Flew into terrain');
        if (this.airTime > 3) this.events.push({ type: 'touchdown', sink, bank, runway: this.onRunway() });
        this.onGround = true;
      } else if (ground + s.gear + 0.55 - this.pos.y > Math.max(2, this.speed * dt * 0.7)) {
        return this.crash('Ran into terrain');
      }
      this.pos.y = surface + s.gear;
      if (this.vel.y < 0) this.vel.y = 0;
      // Tyres: kill sideways motion, apply rolling friction and brakes.
      fwd.set(0, 0, -1).applyQuaternion(this.quat); fwd.y = 0; fwd.normalize();
      const along = this.vel.x * fwd.x + this.vel.z * fwd.z;
      const rough = this.onRunway() ? 0.25 : 1.4;
      const decel = (rough + (this.input.brake ? 7 : 0)) * dt;
      const next = Math.sign(along) * Math.max(0, Math.abs(along) - decel);
      const grip = Math.exp(-dt * 7);
      const vy = this.vel.y;
      this.vel.set(fwd.x * next + (this.vel.x - fwd.x * along) * grip, vy, fwd.z * next + (this.vel.z - fwd.z * along) * grip);
      // Settle wings level.
      const bank = this.bankAngle;
      dq.setFromAxisAngle(tmp.set(0, 0, 1), bank * Math.min(1, dt * 4));
      this.quat.multiply(dq);
      if (this.pitchAngle < -0.005) this.quat.multiply(dq.setFromAxisAngle(tmp.set(1, 0, 0), -this.pitchAngle * Math.min(1, dt * 5)));
      this.airTime = 0;
    } else if (this.onGround && this.pos.y - s.gear > surface + 0.6) {
      this.onGround = false;
      this.events.push({ type: 'takeoff' });
    }
  }

  crash(reason) {
    this.crashed = true;
    this.vel.set(0, 0, 0);
    this.events.push({ type: 'crash', reason });
  }
}
