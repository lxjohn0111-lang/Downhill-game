// Visual effects: soft particles (dust, splash, smoke), sparkles, physical
// debris (clods, leaves, confetti), ambient motes/snow/leaves, tire tracks,
// birds and butterflies.
import * as THREE from 'three';
import { G } from '../render/materials.js';
import { mulberry32 } from '../core/math.js';

const P_VERT = /* glsl */ `
attribute float size;
attribute vec4 pcol;
uniform float uScale;
varying vec4 vC;
varying vec3 vW;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vec4 mv = viewMatrix * w;
  gl_PointSize = clamp(size * uScale / max(-mv.z, 0.1), 1.0, 256.0);
  gl_Position = projectionMatrix * mv;
  vC = pcol;
}`;
const P_FRAG = /* glsl */ `
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uSoft;
varying vec4 vC;
varying vec3 vW;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  if (d > 1.0) discard;
  float a = (1.0 - smoothstep(uSoft, 1.0, d)) * vC.a;
  float dist = length(vW - cameraPosition);
  float fog = 1.0 - exp(-dist * uFogDensity);
  vec3 col = mix(vC.rgb, uFogColor, fog);
  gl_FragColor = vec4(col, a * (1.0 - fog * 0.6));
}`;

export class Particles {
  constructor(scene, cap, additive = false, soft = 0.2) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap).fill(1);
    this.s0 = new Float32Array(cap);
    this.s1 = new Float32Array(cap);
    this.col = new Float32Array(cap * 4);
    this.a0 = new Float32Array(cap);
    this.grav = new Float32Array(cap);
    this.drag = new Float32Array(cap);
    this.next = 0;
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('size', this.aSize);
    g.setAttribute('pcol', this.aCol);
    this.uniforms = { uScale: { value: 600 }, uFogColor: G.uFogColor, uFogDensity: { value: 0.002 }, uSoft: { value: soft } };
    this.mat = new THREE.ShaderMaterial({
      vertexShader: P_VERT,
      fragmentShader: P_FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
    scene.add(this.points);
    this.alive = 0;
  }
  emit(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, grav = 0, drag = 1) {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = life; this.maxLife[i] = life;
    this.s0[i] = s0; this.s1[i] = s1;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b; this.a0[i] = a;
    this.grav[i] = grav; this.drag[i] = drag;
  }
  update(dt) {
    const P = this.aPos.array, S = this.aSize.array, Cc = this.aCol.array;
    let n = 0;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) continue;
      const k = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= k; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.grav[i] * dt; this.vel[i * 3 + 2] *= k;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const t = 1 - this.life[i] / this.maxLife[i];
      P[n * 3] = this.pos[i * 3]; P[n * 3 + 1] = this.pos[i * 3 + 1]; P[n * 3 + 2] = this.pos[i * 3 + 2];
      S[n] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      Cc[n * 4] = this.col[i * 4]; Cc[n * 4 + 1] = this.col[i * 4 + 1]; Cc[n * 4 + 2] = this.col[i * 4 + 2];
      Cc[n * 4 + 3] = this.a0[i] * Math.min(1, t * 8) * (1 - t) * (1 - t * 0.3);
      n++;
    }
    this.alive = n;
    this.points.geometry.setDrawRange(0, n);
    this.aPos.needsUpdate = true;
    this.aSize.needsUpdate = true;
    this.aCol.needsUpdate = true;
  }
  clear() {
    this.life.fill(0);
  }
}

// Physical debris: clods, leaves, confetti, snow chunks.
export class Debris {
  constructor(scene, terrain, cap = 400) {
    this.terrain = terrain;
    this.cap = cap;
    const geo = new THREE.BufferGeometry();
    const v = [0, 0.5, 0, -0.45, -0.3, 0.3, 0.45, -0.3, 0.3, 0, -0.3, -0.5];
    const ix = [0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2];
    const p = [];
    for (const i of ix) p.push(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.computeVertexNormals();
    const flat = new THREE.PlaneGeometry(1, 0.6);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), cap);
    this.flat = new THREE.InstancedMesh(flat, new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide }), cap);
    for (const m of [this.mesh, this.flat]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      m.frustumCulled = false;
      m.count = 0;
      m.castShadow = true;
      scene.add(m);
    }
    this.items = [];
  }
  emit(x, y, z, vx, vy, vz, size, color, life, flat = false, flutter = 0) {
    if (this.items.length >= this.cap * 2) this.items.shift();
    this.items.push({ x, y, z, vx, vy, vz, rx: Math.random() * 6, ry: Math.random() * 6, rz: Math.random() * 6, wx: (Math.random() - 0.5) * 14, wy: (Math.random() - 0.5) * 14, wz: (Math.random() - 0.5) * 14, size, color: new THREE.Color(color), life, flat, flutter, rest: false });
  }
  update(dt) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), pv = new THREE.Vector3();
    let n0 = 0, n1 = 0;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const d = this.items[i];
      d.life -= dt;
      if (d.life <= 0) { this.items.splice(i, 1); continue; }
      if (!d.rest) {
        if (d.flutter) {
          d.vx += Math.sin(d.life * 3 + d.rx) * d.flutter * dt;
          d.vz += Math.cos(d.life * 2.3 + d.rz) * d.flutter * dt;
          const k = Math.exp(-2.5 * dt);
          d.vx *= k; d.vz *= k; d.vy = d.vy * k - 9.8 * dt * 0.25;
        } else {
          d.vy -= 9.8 * dt;
        }
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        d.rx += d.wx * dt; d.ry += d.wy * dt; d.rz += d.wz * dt;
        const g = this.terrain.heightAt(d.x, d.z) + d.size * 0.3;
        if (d.y < g) {
          d.y = g;
          if (Math.abs(d.vy) < 1.2 || d.flutter) { d.rest = true; d.vx = d.vz = d.vy = 0; if (d.flat) { d.rx = -Math.PI / 2; d.rz = 0; } }
          else { d.vy = -d.vy * 0.3; d.vx *= 0.5; d.vz *= 0.5; d.wx *= 0.5; d.wz *= 0.5; }
        }
      }
      const fade = Math.min(1, d.life * 2);
      e.set(d.rx, d.ry, d.rz);
      q.setFromEuler(e);
      m.compose(pv.set(d.x, d.y, d.z), q, s.setScalar(d.size * fade));
      const target = d.flat ? this.flat : this.mesh;
      const n = d.flat ? n1++ : n0++;
      if (n >= this.cap) continue;
      target.setMatrixAt(n, m);
      target.setColorAt(n, d.color);
    }
    this.mesh.count = Math.min(n0, this.cap);
    this.flat.count = Math.min(n1, this.cap);
    for (const t of [this.mesh, this.flat]) {
      t.instanceMatrix.needsUpdate = true;
      t.instanceColor.needsUpdate = true;
    }
  }
  clear() {
    this.items.length = 0;
  }
}

// Tire marks laid on soft surfaces.
export class TireTracks {
  constructor(scene, cap = 600) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 6 * 3);
    this.alpha = new Float32Array(cap * 6);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('alpha', this.aAlpha);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: `attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 uCol; varying float vA; void main(){ gl_FragColor = vec4(uCol, vA); }`,
      uniforms: { uCol: { value: new THREE.Color(0x2a1a10) } },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
    this.next = 0;
    this.last = [null, null];
  }
  setColor(c) { this.mat.uniforms.uCol.value.set(c); }
  add(wheel, x, y, z, rx, rz, strength) {
    const last = this.last[wheel];
    const cur = { x, y: y + 0.03, z, rx, rz };
    if (!last) { this.last[wheel] = cur; return; }
    const d = Math.hypot(x - last.x, z - last.z);
    if (d < 0.35) return;
    if (d > 2) { this.last[wheel] = cur; return; }
    const w = 0.055;
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    const P = this.pos;
    const a = [last.x + last.rx * w, last.y, last.z + last.rz * w], b = [last.x - last.rx * w, last.y, last.z - last.rz * w];
    const c = [x + rx * w, cur.y, z + rz * w], dd = [x - rx * w, cur.y, z - rz * w];
    const verts = [a, b, c, b, dd, c];
    for (let k = 0; k < 6; k++) {
      P[(i * 6 + k) * 3] = verts[k][0];
      P[(i * 6 + k) * 3 + 1] = verts[k][1];
      P[(i * 6 + k) * 3 + 2] = verts[k][2];
      this.alpha[i * 6 + k] = 0.38 * strength;
    }
    this.aPos.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.last[wheel] = cur;
  }
  break() { this.last = [null, null]; }
  update(dt) {
    // slow fade
    let dirty = false;
    for (let i = 0; i < this.alpha.length; i++) {
      if (this.alpha[i] > 0) { this.alpha[i] = Math.max(0, this.alpha[i] - dt * 0.012); dirty = true; }
    }
    if (dirty) this.aAlpha.needsUpdate = true;
  }
  clear() { this.alpha.fill(0); this.aAlpha.needsUpdate = true; this.break(); }
}

// Ambient motes around the camera (pollen, dust, snow).
export class Ambient {
  constructor(scene, type, count = 700) {
    this.type = type;
    this.count = count;
    this.box = new THREE.Vector3(70, 34, 70);
    this.pts = new Float32Array(count * 3);
    this.seed = new Float32Array(count);
    const rng = mulberry32(5);
    for (let i = 0; i < count; i++) {
      this.pts[i * 3] = (rng() - 0.5) * this.box.x;
      this.pts[i * 3 + 1] = (rng() - 0.5) * this.box.y;
      this.pts[i * 3 + 2] = (rng() - 0.5) * this.box.z;
      this.seed[i] = rng() * 100;
    }
    const additive = type === 'pollen';
    this.p = new Particles(scene, count, additive, type === 'snow' ? 0.35 : 0.0);
    this.p.uniforms.uFogDensity.value = 0.012;
    this.center = new THREE.Vector3();
    this.t = 0;
  }
  update(dt, focus) {
    this.t += dt;
    const P = this.p.aPos.array, S = this.p.aSize.array, Cc = this.p.aCol.array;
    const bx = this.box.x, by = this.box.y, bz = this.box.z;
    for (let i = 0; i < this.count; i++) {
      const s = this.seed[i];
      let x = this.pts[i * 3], y = this.pts[i * 3 + 1], z = this.pts[i * 3 + 2];
      if (this.type === 'snow') {
        y -= dt * (1.4 + (s % 1) * 0.8);
        x += Math.sin(this.t * 0.8 + s) * dt * 0.6 + dt * 0.8;
        z += Math.cos(this.t * 0.6 + s) * dt * 0.4;
      } else if (this.type === 'dust') {
        x += dt * (2.2 + (s % 1));
        y += Math.sin(this.t * 0.4 + s) * dt * 0.2;
        z += Math.cos(this.t * 0.3 + s) * dt * 0.4;
      } else {
        x += Math.sin(this.t * 0.3 + s) * dt * 0.35 + dt * 0.25;
        y += Math.sin(this.t * 0.5 + s * 1.7) * dt * 0.2;
        z += Math.cos(this.t * 0.27 + s) * dt * 0.35;
      }
      this.pts[i * 3] = x; this.pts[i * 3 + 1] = y; this.pts[i * 3 + 2] = z;
      // wrap relative to focus
      const wx = ((((x - focus.x) % bx) + bx * 1.5) % bx) - bx / 2;
      const wy = ((((y - focus.y) % by) + by * 1.5) % by) - by / 2;
      const wz = ((((z - focus.z) % bz) + bz * 1.5) % bz) - bz / 2;
      P[i * 3] = focus.x + wx; P[i * 3 + 1] = focus.y + wy + 4; P[i * 3 + 2] = focus.z + wz;
      const tw = 0.6 + 0.4 * Math.sin(this.t * 2 + s * 3);
      if (this.type === 'snow') {
        S[i] = 0.09 + (s % 1) * 0.07;
        Cc[i * 4] = 1; Cc[i * 4 + 1] = 1; Cc[i * 4 + 2] = 1.05; Cc[i * 4 + 3] = 0.85;
      } else if (this.type === 'dust') {
        S[i] = 0.12 + (s % 1) * 0.1;
        Cc[i * 4] = 1.0; Cc[i * 4 + 1] = 0.78; Cc[i * 4 + 2] = 0.55; Cc[i * 4 + 3] = 0.22;
      } else {
        S[i] = 0.05 + (s % 1) * 0.05;
        Cc[i * 4] = 2.4; Cc[i * 4 + 1] = 1.9; Cc[i * 4 + 2] = 1.1; Cc[i * 4 + 3] = 0.55 * tw;
      }
    }
    this.p.points.geometry.setDrawRange(0, this.count);
    this.p.aPos.needsUpdate = true;
    this.p.aSize.needsUpdate = true;
    this.p.aCol.needsUpdate = true;
  }
}

// Gently falling leaves around the rider (autumn forest).
export class FallingLeaves {
  constructor(scene, colors, count = 140) {
    this.count = count;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.09, -0.06, 0, 0, 0, 0, -0.09, 0, 0, 0.09, 0, 0, -0.09, 0.06, 0.01, 0], 3));
    geo.computeVertexNormals();
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 }), count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    const rng = mulberry32(17);
    this.items = [];
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      this.items.push({ x: (rng() - 0.5) * 50, y: rng() * 20, z: (rng() - 0.5) * 50, s: rng() * 100, sc: 1.4 + rng() * 1.6 });
      this.mesh.setColorAt(i, c.set(colors[i % colors.length]).multiplyScalar(0.85 + rng() * 0.3));
    }
    scene.add(this.mesh);
    this.t = 0;
  }
  update(dt, focus, terrain) {
    this.t += dt;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
    for (let i = 0; i < this.count; i++) {
      const it = this.items[i];
      it.y -= dt * 0.8;
      it.x += Math.sin(this.t * 1.3 + it.s) * dt * 0.9 + dt * 0.4;
      it.z += Math.cos(this.t * 1.1 + it.s) * dt * 0.7;
      let wx = ((((it.x - focus.x) % 50) + 75) % 50) - 25;
      let wz = ((((it.z - focus.z) % 50) + 75) % 50) - 25;
      const gx = focus.x + wx, gz = focus.z + wz;
      const g = terrain.heightAt(gx, gz);
      if (it.y + focus.y < g || it.y > 22) it.y = g - focus.y + 18 + Math.random() * 4;
      e.set(this.t * 2 + it.s, it.s, Math.sin(this.t * 3 + it.s) * 1.2);
      q.setFromEuler(e);
      m.compose(p.set(gx, focus.y + it.y, gz), q, s.setScalar(it.sc));
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// Flocks of birds circling high above.
export class Birds {
  constructor(scene, count = 9) {
    this.group = new THREE.Group();
    this.birds = [];
    const mat = new THREE.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.9, side: THREE.DoubleSide, flatShading: true });
    const wingGeo = new THREE.BufferGeometry();
    wingGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.15, 0, 0, -0.12, 0.7, 0.0, -0.05], 3));
    wingGeo.computeVertexNormals();
    const bodyGeo = new THREE.ConeGeometry(0.08, 0.5, 4);
    bodyGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const b = new THREE.Group();
      b.add(new THREE.Mesh(bodyGeo, mat));
      const l = new THREE.Mesh(wingGeo, mat), r = new THREE.Mesh(wingGeo, mat);
      r.scale.x = -1;
      b.add(l, r);
      b.userData = { l, r, off: new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 10), ph: Math.random() * 6 };
      b.scale.setScalar(1.6);
      this.group.add(b);
      this.birds.push(b);
    }
    scene.add(this.group);
    this.t = Math.random() * 100;
  }
  update(dt, focus) {
    this.t += dt;
    const R = 70;
    const cx = focus.x + Math.cos(this.t * 0.05) * 30, cz = focus.z + 40 + Math.sin(this.t * 0.04) * 30;
    for (const b of this.birds) {
      const u = b.userData;
      const a = this.t * 0.12 + u.off.x * 0.02;
      const x = cx + Math.cos(a) * R + u.off.x, z = cz + Math.sin(a) * R + u.off.z;
      const y = focus.y + 38 + u.off.y + Math.sin(this.t * 0.5 + u.ph) * 2;
      b.position.set(x, y, z);
      b.rotation.y = -a;
      const flap = Math.sin(this.t * 9 + u.ph);
      const glide = Math.sin(this.t * 0.7 + u.ph) > 0.3;
      u.l.rotation.z = glide ? 0.1 : flap * 0.7;
      u.r.rotation.z = glide ? -0.1 : -flap * 0.7;
    }
  }
}

export class Butterflies {
  constructor(scene, terrain, count = 14) {
    this.terrain = terrain;
    this.items = [];
    const colors = [0xf2c23a, 0xffffff, 0xe8703a, 0x6a9ae8, 0xd86ac8];
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.05, 0.11, 0, 0.08, 0.09, 0, -0.06, 0, 0, 0.05, 0.09, 0, -0.06, 0, 0, -0.04], 3));
    wing.computeVertexNormals();
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const m = new THREE.MeshStandardMaterial({ color: colors[i % colors.length], side: THREE.DoubleSide, roughness: 0.6, emissive: new THREE.Color(colors[i % colors.length]).multiplyScalar(0.15) });
      const l = new THREE.Mesh(wing, m), r = new THREE.Mesh(wing, m);
      r.scale.x = -1;
      g.add(l, r);
      g.scale.setScalar(1.3);
      scene.add(g);
      this.items.push({ g, l, r, p: new THREE.Vector3(), v: new THREE.Vector3(), ph: Math.random() * 6, init: false });
    }
    this.t = 0;
  }
  update(dt, focus) {
    this.t += dt;
    for (const b of this.items) {
      if (!b.init || b.p.distanceTo(focus) > 40) {
        b.p.set(focus.x + (Math.random() - 0.5) * 50, 0, focus.z + (Math.random() - 0.3) * 50);
        b.p.y = this.terrain.heightAt(b.p.x, b.p.z) + 0.6 + Math.random();
        b.init = true;
      }
      b.v.x += (Math.random() - 0.5) * 6 * dt;
      b.v.z += (Math.random() - 0.5) * 6 * dt;
      b.v.y += (Math.random() - 0.5) * 4 * dt;
      b.v.multiplyScalar(Math.exp(-1.2 * dt));
      // flee the rider
      const dx = b.p.x - focus.x, dz = b.p.z - focus.z;
      const d = Math.hypot(dx, dz);
      if (d < 5) { b.v.x += (dx / d) * 6 * dt; b.v.z += (dz / d) * 6 * dt; b.v.y += 3 * dt; }
      b.p.addScaledVector(b.v, dt);
      const g = this.terrain.heightAt(b.p.x, b.p.z);
      if (b.p.y < g + 0.3) b.v.y += 4 * dt;
      if (b.p.y > g + 2.5) b.v.y -= 2 * dt;
      b.g.position.copy(b.p);
      b.g.rotation.y = Math.atan2(b.v.x, b.v.z);
      const f = Math.sin(this.t * 22 + b.ph);
      b.l.rotation.z = f * 1.1;
      b.r.rotation.z = -f * 1.1;
    }
  }
}
