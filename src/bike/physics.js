// Bike dynamics: two suspended wheels on a heightfield (pitch + vertical),
// kinematic steering limited by tire grip (friction circle), surfaces,
// bunny hops, air control and crash detection.
import * as THREE from 'three';
import { clamp, lerp, wrapAngle } from '../core/math.js';
import { SURF } from '../world/terrain.js';
import { WHEEL_R, WHEELBASE } from './bikeModel.js';

const GRAV = 9.81;
export const SURFACES = {
  [SURF.GRASS]: { mu: 0.86, crr: 0.055, name: 'grass' },
  [SURF.DIRT]: { mu: 1.02, crr: 0.014, name: 'dirt' },
  [SURF.ROCK]: { mu: 0.92, crr: 0.02, name: 'rock' },
  [SURF.SAND]: { mu: 0.78, crr: 0.06, name: 'sand' },
  [SURF.SNOW]: { mu: 0.66, crr: 0.075, name: 'snow' },
  [SURF.WOOD]: { mu: 0.96, crr: 0.012, name: 'wood' },
  [SURF.WATER]: { mu: 0.6, crr: 0.3, name: 'water' },
  [SURF.LOAM]: { mu: 0.94, crr: 0.045, name: 'loam' },
  [SURF.PACK]: { mu: 0.86, crr: 0.02, name: 'pack' },
};

const _g = { h: 0, surf: 0 };
const _tmp = { h: 0, surf: 0 };
const _n = new THREE.Vector3();
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _w = new THREE.Vector3();
const _fp = new THREE.Vector3();
const _avgN = new THREE.Vector3();

export class BikePhysics {
  constructor(terrain, colliders, bikeDef) {
    this.terrain = terrain;
    this.colliders = colliders;
    this.setBike(bikeDef);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.groundN = new THREE.Vector3(0, 1, 0);
    this.ev = { landed: 0, hop: false, skid: 0, splash: 0, bump: 0, scrape: 0 };
    this.wheels = [
      { off: -WHEELBASE / 2, c: 0, cPrev: 0, contact: false, n: new THREE.Vector3(0, 1, 0), surf: SURF.DIRT, pos: new THREE.Vector3(), load: 0 },
      { off: WHEELBASE / 2, c: 0, cPrev: 0, contact: false, n: new THREE.Vector3(0, 1, 0), surf: SURF.DIRT, pos: new THREE.Vector3(), load: 0 },
    ];
    this.reset(0, 0, 0);
  }

  setBike(def) {
    this.def = def;
    const s = def.stats;
    this.travel = def.travel;
    this.k = (GRAV * 0.5) / (this.travel * 0.3);
    this.damp = 0.62 * Math.sqrt(this.k / 0.5) * (def.hardtail ? 0.8 : 1);
    this.accel = 5.2 * s.accel;
    this.vPedal = 11.5 * Math.sqrt(s.top);
    this.cd = 0.0085 / (s.top * s.top);
    this.grip = s.grip;
    this.landTol = s.landing;
    this.steerK = s.steer;
  }

  reset(x, z, yaw, speed = 0) {
    const t = this.terrain;
    this.yaw = yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const hr = t.groundAt(x - fx * WHEELBASE / 2, z - fz * WHEELBASE / 2, _g).h;
    const hf = t.groundAt(x + fx * WHEELBASE / 2, z + fz * WHEELBASE / 2, _g).h;
    this.pitch = Math.atan2(hf - hr, WHEELBASE);
    this.pitchVel = 0;
    this.pos.set(x, (hr + hf) / 2 + WHEEL_R + 0.02 - this.travel * 0.25, z);
    this.vel.set(fx * speed, 0, fz * speed);
    this.steer = 0;
    this.lean = 0;
    this.grounded = true;
    this.airTime = 0;
    this.crashed = false;
    this.crashReason = '';
    this.hopCharge = 0;
    this.hopLock = 0;
    this.slip = 0;
    this.speed = speed;
    this.fwdSpeed = speed;
    this.surface = SURF.DIRT;
    this.maxAir = 0;
    this.lastAirPeakY = this.pos.y;
    for (const w of this.wheels) { w.c = w.cPrev = this.travel * 0.25; w.contact = true; }
  }

  crash(reason) {
    if (this.crashed) return;
    this.crashed = true;
    this.crashReason = reason;
  }

  forward(out) {
    const cp = Math.cos(this.pitch);
    return out.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  step(dt, inp) {
    const sub = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / sub;
    this.ev.landed = 0;
    this.ev.hop = false;
    this.ev.skid = 0;
    this.ev.splash = 0;
    this.ev.bump = 0;
    this.ev.scrape = 0;
    // input smoothing
    const steerTarget = clamp(inp.steer, -1, 1);
    const rate = Math.abs(steerTarget) > Math.abs(this._steerIn || 0) ? 7 : 10;
    this._steerIn = lerp(this._steerIn || 0, steerTarget, 1 - Math.exp(-rate * dt));
    // hop charge
    if (inp.jumpHeld) this.hopCharge = Math.min(1, this.hopCharge + dt / 0.32);
    for (let i = 0; i < sub && !this.crashed; i++) this.substep(h, inp);
    if (inp.jumpReleased) this.hopCharge = 0;
    if (!inp.jumpHeld && !inp.jumpReleased) this.hopCharge = Math.max(0, this.hopCharge - dt * 3);
  }

  substep(dt, inp) {
    const t = this.terrain;
    const fwd = this.forward(_fp);
    let anyContact = false;
    let Nsum = 0;
    _avgN.set(0, 0, 0);
    const wasGrounded = this.grounded;
    const preVel = this.vel.clone();
    // ---- suspension ----
    for (let wi = 0; wi < 2; wi++) {
      const w = this.wheels[wi];
      w.pos.copy(this.pos).addScaledVector(fwd, w.off);
      t.groundAt(w.pos.x, w.pos.z, _g);
      w.surf = _g.surf;
      t.groundNormal(w.pos.x, w.pos.z, w.n, _tmp);
      const comp = _g.h + WHEEL_R - w.pos.y;
      w.cPrev = w.c;
      w.c = comp;
      if (comp > 0) {
        anyContact = true;
        const ce = Math.min(comp, this.travel);
        // compression speed is capped like a fork's high-speed blow-off
        // valve: square edges thump the bike instead of launching it
        const cdot = Math.min((w.c - w.cPrev) / dt, 3.2);
        let F = this.k * ce + this.damp * cdot;
        if (F < 0) F = 0;
        if (comp > this.travel) {
          // bottom-out: stiff bump stop, partial positional correction and
          // soak up the approach velocity at this wheel
          const over = comp - this.travel;
          // front wheel hitting a steep face at speed -> over the bars; a face
          // taller than the wheel is a wall for either wheel
          if (this.grounded && this.speed > 7 && ((over > 0.34 && wi === 1) || over > 0.6)) this.crash('Hit a ledge');
          this.pos.y += Math.min(over, 0.5) * 0.35;
          this.pitch += (wi === 1 ? 1 : -1) * Math.atan2(Math.min(over, 0.5) * 0.12, WHEELBASE / 2);
          const vn = this.vel.dot(w.n);
          if (vn < 0) {
            this.vel.addScaledVector(w.n, -vn * 0.35);
            this.ev.bump = Math.max(this.ev.bump, -vn);
          }
          // bounded bump-stop force: never a catapult
          F += this.k * Math.min(over, 0.25) * 2.0;
        }
        // a steep face (the side of a deck, a rock wall) pushes mostly up:
        // its sideways part would otherwise turn spring force into speed
        if (w.n.y < 0.7) {
          const hl = Math.hypot(w.n.x, w.n.z);
          const sc = Math.sqrt(1 - 0.49) / Math.max(hl, 1e-6);
          w.n.set(w.n.x * sc, 0.7, w.n.z * sc);
        }
        w.load = F;
        w.contact = true;
        Nsum += F;
        // weight by load, but never let the averaged normal collapse to zero
        // (a touching wheel with zero spring force still defines the surface)
        _avgN.addScaledVector(w.n, F + 0.05);
        // vertical / normal force
        this.vel.addScaledVector(w.n, F * dt);
        // pitch torque around center
        this.pitchVel += (wi === 1 ? 1 : -1) * F * (WHEELBASE / 2) * dt / 0.24;
      } else {
        w.load = 0;
        w.contact = false;
      }
    }
    // pitch damping when grounded
    if (anyContact) this.pitchVel *= Math.exp(-6 * dt);
    this.pitchVel = clamp(this.pitchVel, -9, 9);

    // gravity
    this.vel.y -= GRAV * dt;

    if (anyContact) {
      if (_avgN.lengthSq() < 1e-8) _avgN.set(0, 1, 0);
      _avgN.normalize();
      this.groundN.copy(_avgN);
      const n = _avgN;
      // dominant surface
      const ws = this.wheels[0].contact ? this.wheels[0].surf : this.wheels[1].surf;
      this.surface = ws;
      const S = SURFACES[ws] || SURFACES[SURF.DIRT];
      const mu = S.mu * this.grip;
      // heading basis on ground plane
      _f.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      _f.addScaledVector(n, -_f.dot(n)).normalize();
      _r.crossVectors(_f, n).normalize(); // right-hand side
      let vf = this.vel.dot(_f);
      let vl = this.vel.dot(_r);
      const vn = this.vel.dot(n);
      const speed = Math.abs(vf);
      // ---- steering ----
      const dmax = lerp(0.62, 0.14, clamp(speed / 19, 0, 1)) * this.steerK;
      const delta = this._steerIn * dmax;
      this.steer = delta;
      let yawRate = (vf * Math.tan(delta)) / WHEELBASE;
      const gripCap = (mu * Math.max(Nsum, 0.2) * 1.06) / Math.max(speed, 1.5);
      yawRate = clamp(yawRate, -gripCap, gripCap);
      this.yaw += yawRate * dt;
      // re-evaluate basis after yaw
      _f.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      _f.addScaledVector(n, -_f.dot(n)).normalize();
      _r.crossVectors(_f, n).normalize();
      const v0 = this.vel.clone().addScaledVector(n, -vn);
      vf = v0.dot(_f);
      vl = v0.dot(_r);
      // ---- longitudinal ----
      const rearC = this.wheels[0].contact;
      const muN = mu * Nsum;
      let along = 0;
      let brakeUse = 0;
      if (inp.throttle > 0 && rearC) {
        const a = this.accel * inp.throttle * Math.max(0, 1 - Math.max(vf, 0) / this.vPedal);
        along += Math.min(a, mu * this.wheels[0].load * 1.2);
      }
      if (inp.brake > 0) {
        const bmax = Math.min(8.5, muN * 0.95);
        const b = bmax * inp.brake;
        brakeUse = b;
        if (Math.abs(vf) > b * dt) along -= Math.sign(vf) * b;
        else { along = 0; vf = 0; }
      }
      // rolling resistance & aero
      const crr = S.crr * Nsum;
      if (Math.abs(vf) > 0.05) along -= Math.sign(vf) * crr;
      along -= Math.sign(vf) * this.cd * vf * vf;
      vf += along * dt;
      if (inp.brake > 0 && Math.abs(vf) < 0.25 && inp.throttle === 0) vf *= 0.9;
      // ---- lateral grip (friction circle) ----
      const latCap = Math.sqrt(Math.max(0, muN * muN - brakeUse * brakeUse * 0.6)) * 1.0;
      const dv = Math.min(Math.abs(vl), latCap * dt);
      vl -= Math.sign(vl) * dv;
      this.slip = Math.abs(vl);
      if (this.slip > 0.9) {
        this.ev.skid = Math.max(this.ev.skid, this.slip);
        vf -= Math.sign(vf) * Math.min(Math.abs(vf), this.slip * 1.2 * dt);
      }
      if (inp.brake > 0.5 && speed > 4 && muN < 9) this.ev.skid = Math.max(this.ev.skid, speed * 0.15);
      if (this.slip > 7 && Math.atan2(this.slip, Math.abs(vf)) > 0.8) this.crash('Washed out');
      this.vel.copy(_f).multiplyScalar(vf).addScaledVector(_r, vl).addScaledVector(n, vn);
      this.fwdSpeed = vf;
      if (ws === SURF.WATER && speed > 2) this.ev.splash = Math.max(this.ev.splash, speed);
      // ---- bunny hop ----
      this.hopLock = Math.max(0, this.hopLock - dt);
      if (inp.jumpReleased && this.hopLock <= 0 && this.hopCharge > 0.08) {
        const imp = 2.1 + 1.5 * this.hopCharge;
        this.vel.addScaledVector(n, imp * 0.75).y += imp * 0.25;
        this.pitchVel += 1.4 + this.hopCharge * 0.9;
        this.hopLock = 0.35;
        this.ev.hop = true;
        this.hopCharge = 0;
        inp.jumpReleased = false;
      }
      // landing evaluation
      if (!wasGrounded && this.airTime > 0.14) {
        const impact = Math.max(0, -preVel.dot(n));
        this.ev.landed = Math.max(this.ev.landed, impact);
        const hv = Math.hypot(preVel.x, preVel.z);
        const velYaw = Math.atan2(preVel.x, preVel.z);
        const yawErr = Math.abs(wrapAngle(velYaw - this.yaw));
        const gp = this.groundPitch();
        const pErr = Math.abs(this.pitch - gp);
        if (impact > this.landTol) this.crash('Hard landing');
        else if (hv > 5.5 && yawErr > 0.95 && yawErr < Math.PI - 0.6) this.crash('Landed sideways');
        else if (pErr > 0.9) this.crash(this.pitch < gp ? 'Nose dive' : 'Looped out');
        this.maxAir = Math.max(this.maxAir, this.airTime);
      }
      this.grounded = true;
      this.airTime = 0;
      // leaning visual from lateral acceleration
      const latAcc = yawRate * vf;
      this.leanTarget = clamp(Math.atan2(latAcc, GRAV) * 0.9, -0.7, 0.7);
      if (Math.abs(this.pitch - this.groundPitch()) > 1.35) this.crash('Flipped over');
    } else {
      // ---- airborne ----
      this.grounded = false;
      this.airTime += dt;
      this.steer = lerp(this.steer, this._steerIn * 0.3, 1 - Math.exp(-4 * dt));
      this.yaw += this._steerIn * 1.25 * dt;
      // a little air control over the flight line, so a landing on a gentle
      // bend can be lined up
      const turn = this._steerIn * 0.32 * dt;
      const tc = Math.cos(turn), ts = Math.sin(turn);
      const vx0 = this.vel.x, vz0 = this.vel.z;
      this.vel.x = vx0 * tc + vz0 * ts;
      this.vel.z = -vx0 * ts + vz0 * tc;
      // rider pitch control + gentle auto-align to trajectory
      const hv = Math.hypot(this.vel.x, this.vel.z);
      const traj = Math.atan2(this.vel.y, Math.max(hv, 0.1));
      this.pitchVel += inp.lean * 5.5 * dt;
      this.pitchVel += (traj * 0.7 - this.pitch) * 2.4 * dt;
      this.pitchVel *= Math.exp(-1.2 * dt);
      this.leanTarget = this._steerIn * 0.2;
      // slowly align velocity heading toward the bike when spinning in air (style)
      this.vel.x *= Math.exp(-0.01 * dt);
      this.vel.z *= Math.exp(-0.01 * dt);
    }
    this.pitch += this.pitchVel * dt;
    this.pos.addScaledVector(this.vel, dt);
    this.lean = lerp(this.lean, this.leanTarget || 0, 1 - Math.exp(-8 * dt));
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    // ---- obstacles ----
    this.collide(fwd);
  }

  groundPitch() {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const hr = this.terrain.groundAt(this.pos.x - fx * 0.6, this.pos.z - fz * 0.6, _tmp).h;
    const hf = this.terrain.groundAt(this.pos.x + fx * 0.6, this.pos.z + fz * 0.6, _tmp).h;
    return Math.atan2(hf - hr, 1.2);
  }

  collide(fwd) {
    const pts = [this.pos, _w.copy(this.pos).addScaledVector(fwd, WHEELBASE / 2 + 0.2)];
    for (let pi = 0; pi < pts.length; pi++) {
      const p = pts[pi];
      const list = this.colliders.query(p.x, p.z);
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const dx = p.x - c.x, dz = p.z - c.z;
        const rr = c.r + 0.22;
        const d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr) continue;
        const gh = this.terrain.heightAt(c.x, c.z);
        if (this.pos.y - WHEEL_R > gh + c.h) continue;
        const d = Math.sqrt(d2) || 1e-3;
        const nx = dx / d, nz = dz / d;
        const vn = -(this.vel.x * nx + this.vel.z * nz);
        const thresh = c.kind === 'log' ? 7.5 : c.kind === 'cairn' ? 6 : 5.0;
        if (vn > thresh) {
          this.crash(c.kind === 'tree' ? 'Hugged a tree' : c.kind === 'rock' ? 'Hit a rock' : c.kind === 'building' ? 'Crashed into a cabin' : 'Clipped an obstacle');
          return;
        }
        const pen = rr - d;
        this.pos.x += nx * pen;
        this.pos.z += nz * pen;
        if (vn > 0) {
          this.vel.x += nx * vn * 1.1;
          this.vel.z += nz * vn * 1.1;
          this.ev.scrape = Math.max(this.ev.scrape, vn);
        }
        this.vel.multiplyScalar(0.985);
      }
    }
  }

  get suspF() { return clamp(this.wheels[1].c, 0, this.travel); }
  get suspR() { return clamp(this.wheels[0].c, 0, this.travel); }
}
