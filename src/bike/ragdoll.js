// Verlet ragdoll for the rider and a tumbling rigid "bike body".
import * as THREE from 'three';
import { JOINTS } from './riderModel.js';

const RADII = { pelvis: 0.15, chest: 0.17, head: 0.15, haL: 0.06, haR: 0.06, ftL: 0.07, ftR: 0.07 };
const PAIRS = [
  ['pelvis', 'chest', 1], ['chest', 'head', 1], ['chest', 'shL', 1], ['chest', 'shR', 1], ['shL', 'shR', 1],
  ['shL', 'elL', 1], ['elL', 'haL', 1], ['shR', 'elR', 1], ['elR', 'haR', 1],
  ['pelvis', 'hipL', 1], ['pelvis', 'hipR', 1], ['hipL', 'hipR', 1],
  ['hipL', 'knL', 1], ['knL', 'ftL', 1], ['hipR', 'knR', 1], ['knR', 'ftR', 1],
  ['chest', 'hipL', 0.8], ['chest', 'hipR', 0.8], ['shL', 'pelvis', 0.6], ['shR', 'pelvis', 0.6],
  ['head', 'shL', 0.7], ['head', 'shR', 0.7],
];
const MINS = [['haL', 'shL', 0.24], ['haR', 'shR', 0.24], ['ftL', 'hipL', 0.36], ['ftR', 'hipR', 0.36], ['haL', 'chest', 0.22], ['haR', 'chest', 0.22], ['head', 'pelvis', 0.55]];

const _tmp = { h: 0, surf: 0 };

class VerletBody {
  constructor(terrain, colliders) {
    this.terrain = terrain;
    this.colliders = colliders;
    this.p = [];
    this.c = [];
  }
  addParticle(pos, vel, r, dt, friction = 0.6) {
    const prev = pos.clone().addScaledVector(vel, -dt);
    this.p.push({ x: pos.clone(), o: prev, r, friction, ground: false });
    return this.p.length - 1;
  }
  constrain(a, b, stiff = 1, min = false) {
    const rest = this.p[a].x.distanceTo(this.p[b].x);
    this.c.push({ a, b, rest: min ? min : rest, stiff, min: !!min });
  }
  step(dt, grav = 9.81) {
    const damp = 0.995;
    for (const q of this.p) {
      const vx = (q.x.x - q.o.x) * damp, vy = (q.x.y - q.o.y) * damp, vz = (q.x.z - q.o.z) * damp;
      q.o.copy(q.x);
      q.x.x += vx;
      q.x.y += vy - grav * dt * dt;
      q.x.z += vz;
    }
    for (let it = 0; it < 7; it++) {
      for (const c of this.c) {
        const A = this.p[c.a].x, B = this.p[c.b].x;
        const dx = B.x - A.x, dy = B.y - A.y, dz = B.z - A.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-5;
        if (c.min && d >= c.rest) continue;
        const k = ((d - c.rest) / d) * 0.5 * c.stiff;
        A.x += dx * k; A.y += dy * k; A.z += dz * k;
        B.x -= dx * k; B.y -= dy * k; B.z -= dz * k;
      }
      for (const q of this.p) {
        const g = this.terrain.groundAt(q.x.x, q.x.z, _tmp).h + q.r;
        q.ground = false;
        if (q.x.y < g) {
          q.x.y = g;
          q.ground = true;
          // friction: pull previous position toward current horizontally
          q.o.x += (q.x.x - q.o.x) * q.friction * 0.35;
          q.o.z += (q.x.z - q.o.z) * q.friction * 0.35;
          if (q.o.y < q.x.y - 0.001) q.o.y = q.x.y + (q.o.y - q.x.y) * -0.15;
        }
        const list = this.colliders.query(q.x.x, q.x.z);
        for (const col of list) {
          const dx = q.x.x - col.x, dz = q.x.z - col.z;
          const rr = col.r + q.r;
          const d2 = dx * dx + dz * dz;
          if (d2 < rr * rr) {
            const gh = this.terrain.heightAt(col.x, col.z);
            if (q.x.y > gh + col.h) continue;
            const d = Math.sqrt(d2) || 1e-3;
            q.x.x = col.x + (dx / d) * rr;
            q.x.z = col.z + (dz / d) * rr;
          }
        }
      }
    }
  }
  energy() {
    let e = 0;
    for (const q of this.p) e += q.x.distanceToSquared(q.o);
    return e;
  }
}

export class Ragdoll {
  constructor(terrain, colliders) {
    this.terrain = terrain;
    this.colliders = colliders;
    this.active = false;
  }

  start(joints, vel, bikeParts, bikeVel) {
    const dt = 1 / 120;
    this.body = new VerletBody(this.terrain, this.colliders);
    this.idx = {};
    const spin = new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 3);
    const center = joints.chest.clone();
    for (const n of JOINTS) {
      const pv = vel.clone().multiplyScalar(0.9);
      const rel = joints[n].clone().sub(center);
      pv.add(new THREE.Vector3().crossVectors(spin, rel));
      pv.y += 1.2 + Math.random() * 0.8;
      this.idx[n] = this.body.addParticle(joints[n], pv, RADII[n] || 0.08, dt, n === 'pelvis' || n === 'chest' ? 0.75 : 0.55);
    }
    for (const [a, b, s] of PAIRS) this.body.constrain(this.idx[a], this.idx[b], s);
    for (const [a, b, m] of MINS) this.body.constrain(this.idx[a], this.idx[b], 1, m);
    // bike body: rear axle, front axle, bar, saddle
    this.bike = new VerletBody(this.terrain, this.colliders);
    const bv = bikeVel.clone().multiplyScalar(0.8);
    const bspin = new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 6);
    const bc = bikeParts.rear.clone().add(bikeParts.front).multiplyScalar(0.5);
    const mk = (p, r) => {
      const v = bv.clone().add(new THREE.Vector3().crossVectors(bspin, p.clone().sub(bc)));
      return this.bike.addParticle(p, v, r, dt, 0.45);
    };
    const ir = mk(bikeParts.rear, 0.36), iF = mk(bikeParts.front, 0.36), ib = mk(bikeParts.bar, 0.08), is = mk(bikeParts.seat, 0.08);
    const ids = [ir, iF, ib, is];
    for (let i = 0; i < 4; i++) for (let k = i + 1; k < 4; k++) this.bike.constrain(ids[i], ids[k], 1);
    this.active = true;
    this.time = 0;
    this.acc = 0;
    this.restTime = 0;
  }

  step(dt) {
    if (!this.active) return;
    this.time += dt;
    this.acc += Math.min(dt, 0.05);
    const h = 1 / 120;
    while (this.acc >= h) {
      this.body.step(h);
      this.bike.step(h);
      this.acc -= h;
    }
    const e = this.body.energy();
    if (e < 0.0004) this.restTime += dt; else this.restTime = 0;
  }

  joints(out) {
    for (const n of JOINTS) out[n].copy(this.body.p[this.idx[n]].x);
  }

  // Returns basis for the tumbling bike
  bikePose(out) {
    const P = this.bike.p;
    const rear = P[0].x, front = P[1].x, bar = P[2].x, seat = P[3].x;
    out.pos.copy(rear).add(front).multiplyScalar(0.5);
    out.fwd.subVectors(front, rear).normalize();
    const up = new THREE.Vector3().subVectors(bar.clone().add(seat).multiplyScalar(0.5), out.pos);
    up.addScaledVector(out.fwd, -up.dot(out.fwd)).normalize();
    out.up.copy(up);
    return out;
  }

  get center() {
    return this.body.p[this.idx.chest].x;
  }
}
