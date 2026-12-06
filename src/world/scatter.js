// Vegetation & natural prop scattering with dynamic, culled instancing.
import * as THREE from 'three';
import { stdMat, windDepthMat } from '../render/materials.js';
import { mulberry32, Noise, smoothstep, clamp } from '../core/math.js';
import * as F from './flora.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const _sphere = new THREE.Sphere();

// A pool of instances of one geometry (optionally with a far LOD), culled per
// spatial cell each update and written into InstancedMesh buffers.
export class InstancePool {
  constructor(name, geoNear, geoFar, material, o = {}) {
    this.name = name;
    this.geoNear = geoNear;
    this.geoFar = geoFar;
    this.material = material;
    this.o = Object.assign({ nearDist: 110, farDist: 320, cell: 24, castShadow: true, shadowDist: 70, radius: 6, depthKind: null }, o);
    this.mats = [];
    this.cols = [];
    this.pos = [];
    this.cells = new Map();
  }
  add(x, y, z, yaw, scale, tilt, color, sy = 1) {
    _e.set(tilt[0], yaw, tilt[1], 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _s.set(scale, scale * sy, scale));
    const i = this.pos.length / 3;
    for (let k = 0; k < 16; k++) this.mats.push(_m.elements[k]);
    this.cols.push(color.r, color.g, color.b);
    this.pos.push(x, y, z);
    const key = Math.floor(x / this.o.cell) * 73856093 + Math.floor(z / this.o.cell);
    let c = this.cells.get(key);
    if (!c) {
      c = { idx: [], cx: (Math.floor(x / this.o.cell) + 0.5) * this.o.cell, cz: (Math.floor(z / this.o.cell) + 0.5) * this.o.cell, y: y };
      this.cells.set(key, c);
    }
    c.idx.push(i);
    c.y = (c.y * (c.idx.length - 1) + y) / c.idx.length;
    return i;
  }
  get count() {
    return this.pos.length / 3;
  }
  finalize(scene) {
    const n = this.count;
    if (!n) return;
    this.matsArr = new Float32Array(this.mats);
    this.colsArr = new Float32Array(this.cols);
    this.posArr = new Float32Array(this.pos);
    this.mats = this.cols = null;
    this.cellList = [...this.cells.values()];
    const mk = (geo) => {
      const im = new THREE.InstancedMesh(geo, this.material, n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      im.instanceColor.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.castShadow = this.o.castShadow;
      im.receiveShadow = true;
      im.count = 0;
      if (this.o.depthKind) im.customDepthMaterial = windDepthMat(this.o.depthKind);
      scene.add(im);
      return im;
    };
    this.near = mk(this.geoNear);
    if (this.geoFar) this.far = mk(this.geoFar);
  }
  update(cam, frustum, focus, distScale = 1) {
    if (!this.near) return;
    const o = this.o;
    const nearD = o.nearDist * distScale, farD = (this.geoFar ? o.farDist : o.nearDist) * distScale;
    const nearD2 = nearD * nearD, farD2 = farD * farD;
    const sh2 = o.shadowDist * o.shadowDist;
    const half = o.cell * 0.75 + o.radius;
    let nn = 0, nf = 0;
    const NA = this.near.instanceMatrix.array, NC = this.near.instanceColor.array;
    const FA = this.far ? this.far.instanceMatrix.array : null, FC = this.far ? this.far.instanceColor.array : null;
    const M = this.matsArr, Cc = this.colsArr, P = this.posArr;
    for (let ci = 0; ci < this.cellList.length; ci++) {
      const c = this.cellList[ci];
      const dx = c.cx - cam.x, dz = c.cz - cam.z;
      const d2 = dx * dx + dz * dz;
      const fdx = c.cx - focus.x, fdz = c.cz - focus.z;
      const nearFocus = fdx * fdx + fdz * fdz < (o.shadowDist + half) * (o.shadowDist + half);
      if (d2 > (farD + half) * (farD + half) && !nearFocus) continue;
      _sphere.center.set(c.cx, c.y, c.cz);
      _sphere.radius = half + 8;
      const inView = frustum.intersectsSphere(_sphere);
      if (!inView && !nearFocus) continue;
      const idx = c.idx;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        const px = P[i * 3] - cam.x, pz = P[i * 3 + 2] - cam.z;
        const id2 = px * px + pz * pz;
        if (!inView) {
          const qx = P[i * 3] - focus.x, qz = P[i * 3 + 2] - focus.z;
          if (qx * qx + qz * qz > sh2) continue;
        }
        if (id2 < nearD2 || !this.far) {
          if (id2 > farD2 && inView) continue;
          NA.set(M.subarray(i * 16, i * 16 + 16), nn * 16);
          NC[nn * 3] = Cc[i * 3]; NC[nn * 3 + 1] = Cc[i * 3 + 1]; NC[nn * 3 + 2] = Cc[i * 3 + 2];
          nn++;
        } else if (id2 < farD2) {
          FA.set(M.subarray(i * 16, i * 16 + 16), nf * 16);
          FC[nf * 3] = Cc[i * 3]; FC[nf * 3 + 1] = Cc[i * 3 + 1]; FC[nf * 3 + 2] = Cc[i * 3 + 2];
          nf++;
        }
      }
    }
    this.near.count = nn;
    this.near.instanceMatrix.clearUpdateRanges();
    this.near.instanceMatrix.addUpdateRange(0, nn * 16);
    this.near.instanceMatrix.needsUpdate = true;
    this.near.instanceColor.clearUpdateRanges();
    this.near.instanceColor.addUpdateRange(0, nn * 3);
    this.near.instanceColor.needsUpdate = true;
    if (this.far) {
      this.far.count = nf;
      this.far.instanceMatrix.clearUpdateRanges();
      this.far.instanceMatrix.addUpdateRange(0, nf * 16);
      this.far.instanceMatrix.needsUpdate = true;
      this.far.instanceColor.clearUpdateRanges();
      this.far.instanceColor.addUpdateRange(0, nf * 3);
      this.far.instanceColor.needsUpdate = true;
    }
  }
}

// Spatial hash of circular colliders (tree trunks, boulders, buildings).
export class Colliders {
  constructor(cell = 6) {
    this.cell = cell;
    this.map = new Map();
    this.list = [];
  }
  add(c) {
    this.list.push(c);
    const cs = this.cell;
    for (let gx = Math.floor((c.x - c.r) / cs); gx <= Math.floor((c.x + c.r) / cs); gx++) {
      for (let gz = Math.floor((c.z - c.r) / cs); gz <= Math.floor((c.z + c.r) / cs); gz++) {
        const k = gx * 92837111 + gz;
        let a = this.map.get(k);
        if (!a) { a = []; this.map.set(k, a); }
        a.push(c);
      }
    }
  }
  query(x, z) {
    return this.map.get(Math.floor(x / this.cell) * 92837111 + Math.floor(z / this.cell)) || EMPTY;
  }
  nearest(x, z, r) {
    let best = null, bd = 1e9;
    const cs = this.cell;
    for (let gx = Math.floor((x - r) / cs); gx <= Math.floor((x + r) / cs); gx++)
      for (let gz = Math.floor((z - r) / cs); gz <= Math.floor((z + r) / cs); gz++) {
        const a = this.map.get(gx * 92837111 + gz);
        if (!a) continue;
        for (const c of a) {
          const d = Math.hypot(c.x - x, c.z - z) - c.r;
          if (d < bd) { bd = d; best = c; }
        }
      }
    return best ? { c: best, d: bd } : null;
  }
}
const EMPTY = [];

// Species definitions per biome
function makeSpecies(biome, quality) {
  const fl = biome.flora;
  const snowy = !!fl.snowy;
  const autumn = !!fl.autumn;
  const sp = [];
  const treeMat = stdMat({ wind: 'tree', fade: true, rough: 0.9, env: 0.7 });
  const bushMat = stdMat({ wind: 'bush', fade: true, rough: 0.9, env: 0.7 });
  const grassMat = stdMat({ wind: 'grass', side: THREE.DoubleSide, rough: 0.95, env: 0.6 });
  const rockMat = stdMat({ fade: true, rough: 0.88, env: 0.8 });
  const v = (fn, n, seed, opts) => Array.from({ length: n }, (_, i) => fn(seed + i * 101, opts));
  const autumnLeaves = [[0xb8501f, 0xf09a3a], [0xc8862a, 0xf2c84a], [0x9a2f1f, 0xd8603a], [0x8a7a2a, 0xc8b84a]];
  if (fl.pine) sp.push({ id: 'pine', kind: 'tree', w: fl.pine, vars: v(F.pineTree, 3, 11, { snow: snowy, dark: snowy ? 0x1d3a2c : 0x1f4a2c, light: snowy ? 0x3f6a4a : 0x557f3a }), mat: treeMat, wind: 'tree', scale: [0.75, 1.35], trunk: 0.32, canopy: 2.6 });
  if (fl.fir) sp.push({ id: 'fir', kind: 'tree', w: fl.fir, vars: v(F.pineTree, 3, 77, { narrow: 0.62, snow: snowy, dark: snowy ? 0x183428 : 0x1a3d2a, light: snowy ? 0x355f45 : 0x3f6a3a }), mat: treeMat, wind: 'tree', scale: [0.9, 1.5], trunk: 0.3, canopy: 1.8 });
  if (fl.birch) sp.push({ id: 'birch', kind: 'tree', w: fl.birch, vars: v(F.birchTree, 3, 31, autumn ? { leaves: [0xc8a02a, 0xf2d24a] } : {}), mat: treeMat, wind: 'tree', scale: [0.8, 1.15], trunk: 0.2, canopy: 1.6 });
  if (fl.oak) sp.push({ id: 'oak', kind: 'tree', w: fl.oak, vars: [0, 1, 2, 3].map((i) => F.broadleafTree(41 + i * 13, { leaves: autumn ? autumnLeaves[i] : [0x3f6a2a, 0x7a9f42], moss: 0x5a7a2c, scale: 1.1 })), mat: treeMat, wind: 'tree', scale: [0.85, 1.25], trunk: 0.45, canopy: 3.2 });
  if (fl.aspen) sp.push({ id: 'aspen', kind: 'tree', w: fl.aspen, vars: v(F.birchTree, 2, 91, { leaves: autumn ? [0xd8a02a, 0xf8d860] : [0x8aaa3a, 0xc8d06a] }), mat: treeMat, wind: 'tree', scale: [0.7, 1.0], trunk: 0.2, canopy: 1.5 });
  if (fl.deadTree) sp.push({ id: 'dead', kind: 'tree', w: fl.deadTree, vars: v(F.deadTree, 2, 51, { color: biome.id === 'ember' ? 0x9a8a78 : 0x7d7468 }), mat: treeMat, wind: 'tree', scale: [0.8, 1.2], trunk: 0.32, canopy: 1.0 });
  if (fl.juniper) sp.push({ id: 'juniper', kind: 'tree', w: fl.juniper, vars: v(F.juniper, 3, 61), mat: treeMat, wind: 'tree', scale: [0.8, 1.4], trunk: 0.3, canopy: 2.2 });
  if (fl.cactus) sp.push({ id: 'cactus', kind: 'tree', w: fl.cactus, vars: v(F.cactus, 3, 71), mat: rockMat, wind: null, scale: [0.8, 1.3], trunk: 0.42, canopy: 0.6 });
  sp.forEach((s) => (s.cat = 'tree'));
  const under = [];
  if (fl.bush) under.push({ id: 'bush', w: fl.bush, vars: [0, 1, 2].map((i) => F.bush(201 + i * 7, { leaves: autumn ? autumnLeaves[i] : biome.id === 'ember' ? [0x5a6a3a, 0x8a9a5a] : snowy ? [0x2f4a3a, 0x5a7a5a] : [0x3f6a2a, 0x7a9f42], berries: i === 1 && !snowy ? 0xc8303a : null })), mat: bushMat, wind: 'bush', scale: [0.7, 1.3] });
  if (fl.fern) under.push({ id: 'fern', w: fl.fern, vars: [0, 1].map((i) => F.fern(301 + i, { color: autumn ? (i ? 0xa8862a : 0x5a8a34) : 0x4f8a34 })), mat: grassMat, wind: 'grass', scale: [0.8, 1.4], shade: true });
  if (fl.mushroom) under.push({ id: 'mush', w: fl.mushroom, vars: [0, 1, 2].map((i) => F.mushrooms(401 + i)), mat: grassMat, wind: null, scale: [0.8, 1.5], shade: true, small: true });
  if (biome.id === 'ember') {
    under.push({ id: 'shrub', w: 0.8, vars: [0, 1].map((i) => F.dryShrub(501 + i)), mat: grassMat, wind: 'grass', scale: [0.8, 1.4] });
    under.push({ id: 'pear', w: 0.5, vars: [0, 1].map((i) => F.pricklyPear(601 + i)), mat: rockMat, wind: null, scale: [0.8, 1.3] });
  }
  const rocks = { id: 'rock', vars: [0, 1, 2, 3].map((i) => F.rock(700 + i * 5, { colors: biome.palette.rock, top: snowy ? 0xf2f5fb : autumn || biome.id === 'pinecrest' ? 0x5f7c33 : null, strata: biome.id === 'ember' })), mat: rockMat };
  const hoodoos = fl.hoodoo ? { id: 'hoodoo', vars: [0, 1, 2].map((i) => F.hoodoo(800 + i * 3, { colors: [...biome.palette.cliff, 0xe0a070] })), mat: rockMat } : null;
  const grassCols = biome.palette.grass;
  const grass = { id: 'grass', vars: [0, 1, 2, 3].map((i) => F.grassTuft(901 + i, { base: snowy ? 0x8a9a7a : new THREE.Color(grassCols[2]).multiplyScalar(0.7).getHex(), tip: snowy ? 0xd8dcc8 : biome.id === 'ember' ? 0xd8c080 : autumn ? 0xc8b85a : 0xb8c860, height: biome.id === 'ember' ? 1.2 : 1 })), mat: grassMat };
  const flowers = fl.flowers ? { id: 'flowers', vars: [0, 1, 2, 3, 4].map((i) => F.flowers(1001 + i * 3)), mat: grassMat } : null;
  const pebbles = { id: 'pebbles', vars: [0, 1].map((i) => F.pebbles(1101 + i, { colors: biome.palette.rock })), mat: rockMat };
  const logs = { id: 'logs', vars: [F.fallenLog(1201, { moss: autumn || biome.id === 'pinecrest' ? 0x5f7c33 : null, snow: snowy }), F.stump(1202), F.stump(1203)], mat: rockMat };
  return { trees: sp, under, rocks, hoodoos, grass, flowers, pebbles, logs };
}

export function scatterLevel(ctx) {
  const { terrain, trail, biome, scene, quality, colliders } = ctx;
  const rng = mulberry32(trail.def.seed * 7 + 1);
  const noise = new Noise(trail.def.seed * 5 + 3);
  const S = makeSpecies(biome, quality);
  const pools = [];
  const dens = quality.vegDensity;
  const tint = (base, amt) => _c.setRGB(1 + (rng() - 0.5) * amt, 1 + (rng() - 0.5) * amt * 0.8, 1 + (rng() - 0.5) * amt).multiplyScalar(base);

  const makePools = (spec, o) => spec.vars.map((v, i) => {
    const p = new InstancePool(`${spec.id}${i}`, v.lod0, v.lod1 || null, spec.mat, Object.assign({ depthKind: spec.wind || null }, o));
    pools.push(p);
    return p;
  });

  const exclusions = [];
  const excl = (x, z, r) => exclusions.push({ x, z, r });
  for (const c of ctx.colliders.list) excl(c.x, c.z, c.r + 1.5);
  if (trail.relic) excl(trail.relic.x, trail.relic.z, 3.5);
  const isExcluded = (x, z, pad) => {
    for (let i = 0; i < exclusions.length; i++) {
      const e = exclusions[i];
      const dx = x - e.x, dz = z - e.z;
      const r = e.r + pad;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  };
  // exclusions near start & finish
  const st = trail.pointAt(0), fin = trail.pointAt(trail.L);
  excl(st.x, st.z, 10);
  excl(fin.x, fin.z, 16);
  for (const cp of trail.checkpoints) {
    const p = trail.pointAt(cp.s);
    excl(p.x, p.z, 4);
  }

  const forestAt = (x, z) => {
    const n = noise.fbm(x * 0.011, z * 0.011, 3) * 0.5 + 0.5;
    const f = biome.forest;
    return smoothstep(0.62 - f * 0.45, 0.85 - f * 0.25, n);
  };
  const slopeAt = (x, z) => {
    const e = 1.2;
    const gx = terrain.heightAt(x + e, z) - terrain.heightAt(x - e, z);
    const gz = terrain.heightAt(x, z + e) - terrain.heightAt(x, z - e);
    return Math.sqrt(gx * gx + gz * gz) / (2 * e);
  };
  const canopyStamp = (x, z, r) => {
    const CS = 1.25;
    const rc = Math.ceil((r * 1.4) / CS);
    const ci = Math.round((x - terrain.ox) / CS), cj = Math.round((z - terrain.oz) / CS);
    for (let j = Math.max(0, cj - rc); j <= Math.min(terrain.nz - 1, cj + rc); j++)
      for (let i = Math.max(0, ci - rc); i <= Math.min(terrain.nx - 1, ci + rc); i++) {
        const d = Math.hypot(terrain.ox + i * CS - x, terrain.oz + j * CS - z) / (r * 1.4);
        if (d < 1) {
          const k = j * terrain.nx + i;
          terrain.canopy[k] = Math.min(1, terrain.canopy[k] + (1 - d * d) * 0.55);
        }
      }
  };

  // ---------------- trees ----------------
  const treePools = S.trees.map((s) => makePools(s, { nearDist: 105, farDist: 420, cell: 30, shadowDist: 75, radius: 10 }));
  const totalW = S.trees.reduce((a, s) => a + s.w, 0);
  const pickTree = () => {
    let r = rng() * totalW;
    for (let i = 0; i < S.trees.length; i++) {
      r -= S.trees[i].w;
      if (r <= 0) return i;
    }
    return 0;
  };
  const tcell = 5.2 / Math.sqrt(dens);
  const x0 = terrain.ox + 4, x1 = terrain.maxX - 4, z0 = terrain.oz + 4, z1 = terrain.maxZ - 4;
  if (totalW > 0) {
    for (let z = z0; z < z1; z += tcell) {
      for (let x = x0; x < x1; x += tcell) {
        const px = x + rng() * tcell, pz = z + rng() * tcell;
        const ti = terrain.trailInfoAt(px, pz);
        const hw = ti.d < 1e3 ? trail.hw[Math.min(trail.n - 1, Math.round(ti.s))] : 2;
        const clear = hw + 2.0 + rng() * 1.5;
        if (ti.d < clear) continue;
        let p = forestAt(px, pz);
        if (ti.d < 9) p = Math.max(p, 0.25 * biome.forest);
        p = p * 0.85 + 0.05;
        if (rng() > p) continue;
        const sl = slopeAt(px, pz);
        if (sl > 1.1) continue;
        const k = terrain.creekMask[terrain.idx(clamp(Math.round((px - terrain.ox) / 1.25), 0, terrain.nx - 1), clamp(Math.round((pz - terrain.oz) / 1.25), 0, terrain.nz - 1))];
        if (k > 0.1) continue;
        if (isExcluded(px, pz, 1.0)) continue;
        const si = pickTree();
        const s = S.trees[si];
        const vi = Math.floor(rng() * s.vars.length);
        const sc = s.scale[0] + rng() * (s.scale[1] - s.scale[0]);
        const y = terrain.heightAt(px, pz) - 0.05;
        const tc = tint(0.92 + rng() * 0.16, 0.12);
        treePools[si][vi].add(px, y, pz, rng() * 6.28, sc, [(rng() - 0.5) * 0.08, (rng() - 0.5) * 0.08], tc);
        colliders.add({ x: px, z: pz, r: s.trunk * sc * 0.9 + 0.1, h: 6, kind: 'tree' });
        canopyStamp(px, pz, s.canopy * sc);
      }
    }
    // distant forest on the backdrop (far LOD only, no collision)
    const ring = 260;
    const fcell = 9 / Math.sqrt(dens);
    for (let z = terrain.oz - ring * 0.6; z < terrain.maxZ + ring; z += fcell) {
      for (let x = terrain.ox - ring; x < terrain.maxX + ring; x += fcell) {
        if (x > terrain.ox && x < terrain.maxX && z > terrain.oz && z < terrain.maxZ) continue;
        const px = x + rng() * fcell, pz = z + rng() * fcell;
        if (rng() > forestAt(px, pz) * 0.9) continue;
        const si = pickTree();
        const s = S.trees[si];
        const vi = Math.floor(rng() * s.vars.length);
        const sc = (s.scale[0] + rng() * (s.scale[1] - s.scale[0])) * 1.1;
        const y = terrain.heightAt(px, pz) - 0.3;
        treePools[si][vi].add(px, y, pz, rng() * 6.28, sc, [0, 0], tint(0.9, 0.12));
      }
    }
  }

  // ---------------- understory ----------------
  const underPools = S.under.map((s) => makePools(s, { nearDist: 85, cell: 20, shadowDist: 40, radius: 2, castShadow: !s.small }));
  const uw = S.under.reduce((a, s) => a + s.w, 0);
  const ucell = 3.6 / Math.sqrt(dens);
  if (uw > 0) {
    for (let z = z0; z < z1; z += ucell) {
      for (let x = x0; x < x1; x += ucell) {
        const px = x + rng() * ucell, pz = z + rng() * ucell;
        const ti = terrain.trailInfoAt(px, pz);
        if (ti.d > 70) continue;
        const hw = ti.d < 1e3 ? trail.hw[Math.min(trail.n - 1, Math.round(ti.s))] : 2;
        if (ti.d < hw + 0.7) continue;
        const k = terrain.idx(clamp(Math.round((px - terrain.ox) / 1.25), 0, terrain.nx - 1), clamp(Math.round((pz - terrain.oz) / 1.25), 0, terrain.nz - 1));
        if (terrain.creekMask[k] > 0.2) continue;
        const can = terrain.canopy[k];
        let r = rng() * uw;
        let si = 0;
        for (; si < S.under.length - 1; si++) { r -= S.under[si].w; if (r <= 0) break; }
        const s = S.under[si];
        const p = s.shade ? 0.15 + can * 0.8 : 0.25 + forestAt(px, pz) * 0.4;
        if (rng() > p) continue;
        if (isExcluded(px, pz, 0.3)) continue;
        const vi = Math.floor(rng() * s.vars.length);
        const sc = s.scale[0] + rng() * (s.scale[1] - s.scale[0]);
        underPools[si][vi].add(px, terrain.heightAt(px, pz) - 0.03, pz, rng() * 6.28, sc, [(rng() - 0.5) * 0.1, (rng() - 0.5) * 0.1], tint(0.95, 0.14));
      }
    }
  }

  // ---------------- grass & flowers (near trail corridor) ----------------
  const grassPools = makePools(S.grass, { nearDist: 62, cell: 14, shadowDist: 0, radius: 1, castShadow: false });
  const flowerPools = S.flowers ? makePools(S.flowers, { nearDist: 58, cell: 14, shadowDist: 0, radius: 1, castShadow: false }) : null;
  const gdens = quality.grassDensity * biome.flora.grass;
  const gcell = 1.05 / Math.sqrt(Math.max(0.05, gdens));
  for (let s = 0; s < trail.n - 1; s += gcell * 0.8) {
    const fr = trail.pointAt(s);
    const rx = -Math.cos(fr.a), rz = Math.sin(fr.a);
    const span = 26;
    for (let t = -span; t < span; t += gcell) {
      const tt = t + (rng() - 0.5) * gcell;
      if (Math.abs(tt) < fr.hw + 0.1) continue;
      const px = fr.x + rx * tt + (rng() - 0.5) * gcell, pz = fr.z + rz * tt + (rng() - 0.5) * gcell;
      const ti = terrain.trailInfoAt(px, pz);
      if (ti.d < fr.hw + 0.12 || Math.abs(ti.s - s) > 6) continue;
      const k = terrain.idx(clamp(Math.round((px - terrain.ox) / 1.25), 0, terrain.nx - 1), clamp(Math.round((pz - terrain.oz) / 1.25), 0, terrain.nz - 1));
      if (terrain.creekMask[k] > 0.35) continue;
      const gn = noise.fbm(px * 0.06, pz * 0.06, 2) * 0.5 + 0.5;
      const edgeBoost = Math.abs(tt) < fr.hw + 2.5 ? 0.35 : 0;
      if (rng() > gn * 0.9 + edgeBoost - terrain.canopy[k] * 0.4) continue;
      const y = terrain.heightAt(px, pz) - 0.02;
      const sl = slopeAt(px, pz);
      if (sl > 1.0) continue;
      const fn = noise.noise2(px * 0.03 + 50, pz * 0.03);
      if (flowerPools && fn > 0.35 && rng() < 0.35 * biome.flora.flowers) {
        const vi = Math.floor((fn * 10 + rng() * 2) % flowerPools.length);
        flowerPools[vi].add(px, y, pz, rng() * 6.28, 0.8 + rng() * 0.6, [0, 0], tint(1, 0.1));
      } else {
        const vi = Math.floor(rng() * grassPools.length);
        grassPools[vi].add(px, y, pz, rng() * 6.28, 0.7 + rng() * 0.7, [(rng() - 0.5) * 0.2, (rng() - 0.5) * 0.2], tint(0.85 + gn * 0.3, 0.16));
      }
    }
  }

  // ---------------- rocks, boulders, hoodoos, logs ----------------
  const rockPools = makePools(S.rocks, { nearDist: 140, farDist: 380, cell: 30, shadowDist: 70, radius: 4 });
  const bw = biome.flora.boulder;
  const rcell = 11 / Math.sqrt(dens);
  for (let z = z0; z < z1; z += rcell) {
    for (let x = x0; x < x1; x += rcell) {
      const px = x + rng() * rcell, pz = z + rng() * rcell;
      const ti = terrain.trailInfoAt(px, pz);
      const hw = ti.d < 1e3 ? trail.hw[Math.min(trail.n - 1, Math.round(ti.s))] : 2;
      const big = rng() < 0.35;
      const size = big ? 0.9 + rng() * 1.8 : 0.25 + rng() * 0.5;
      if (ti.d < hw + 1.2 + size) continue;
      const sl = slopeAt(px, pz);
      const p = (0.18 + sl * 0.5) * bw;
      if (rng() > p) continue;
      if (isExcluded(px, pz, size)) continue;
      const vi = Math.floor(rng() * S.rocks.vars.length);
      rockPools[vi].add(px, terrain.heightAt(px, pz) - size * 0.25, pz, rng() * 6.28, size, [(rng() - 0.5) * 0.3, (rng() - 0.5) * 0.3], tint(0.95, 0.1));
      if (size > 0.6) colliders.add({ x: px, z: pz, r: size * 0.85, h: size * 1.2, kind: 'rock' });
    }
  }
  // trail-edge rocks & pebbles
  const pebPools = makePools(S.pebbles, { nearDist: 50, cell: 14, shadowDist: 0, radius: 1, castShadow: false });
  for (let s = 0; s < trail.n - 1; s += 1.6) {
    const fr = trail.pointAt(s);
    if (rng() > 0.7) continue;
    const side = rng() < 0.5 ? -1 : 1;
    const t = side * (fr.hw * (0.4 + rng() * 0.8));
    const rx = -Math.cos(fr.a), rz = Math.sin(fr.a);
    const px = fr.x + rx * t, pz = fr.z + rz * t;
    pebPools[Math.floor(rng() * 2)].add(px, terrain.heightAt(px, pz) + 0.02, pz, rng() * 6.28, 0.8 + rng() * 0.5, [0, 0], tint(1, 0.1));
  }
  if (S.hoodoos) {
    const hp = makePools(S.hoodoos, { nearDist: 200, farDist: 600, cell: 40, shadowDist: 90, radius: 14 });
    for (let i = 0; i < 70 * dens; i++) {
      const px = x0 + rng() * (x1 - x0), pz = z0 + rng() * (z1 - z0);
      const ti = terrain.trailInfoAt(px, pz);
      if (ti.d < 9) continue;
      if (isExcluded(px, pz, 3)) continue;
      const sc = 0.8 + rng() * 0.8;
      hp[Math.floor(rng() * hp.length)].add(px, terrain.heightAt(px, pz) - 0.6, pz, rng() * 6.28, sc, [0, 0], tint(1, 0.08));
      colliders.add({ x: px, z: pz, r: 1.7 * sc, h: 12, kind: 'rock' });
    }
  }
  const logPools = makePools(S.logs, { nearDist: 90, cell: 24, shadowDist: 50, radius: 3 });
  for (let i = 0; i < 90 * dens; i++) {
    const s = rng() * trail.n;
    const fr = trail.pointAt(s);
    const t = (rng() < 0.5 ? -1 : 1) * (fr.hw + 3 + rng() * 14);
    const px = fr.x - Math.cos(fr.a) * t, pz = fr.z + Math.sin(fr.a) * t;
    const ti = terrain.trailInfoAt(px, pz);
    if (ti.d < fr.hw + 2.5 || isExcluded(px, pz, 1)) continue;
    const vi = rng() < 0.45 ? 0 : 1 + Math.floor(rng() * 2);
    logPools[vi].add(px, terrain.heightAt(px, pz) - 0.08, pz, rng() * 6.28, 0.9 + rng() * 0.3, [0, 0], tint(1, 0.1));
    colliders.add({ x: px, z: pz, r: vi === 0 ? 0.6 : 0.45, h: 0.6, kind: 'log' });
  }

  pools.forEach((p) => p.finalize(scene));
  return pools.filter((p) => p.count > 0);
}
