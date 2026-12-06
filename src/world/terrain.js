// Heightfield terrain: base landscape blended with the carved trail (berms,
// benches, cuts), creek channels, surface types, chunked LOD meshes and fast
// physics queries that match the rendered triangles exactly.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, Noise, hash2 } from '../core/math.js';
import { stdMat } from '../render/materials.js';

export const SURF = { GRASS: 0, DIRT: 1, ROCK: 2, SAND: 3, SNOW: 4, WOOD: 5, WATER: 6, LOAM: 7, PACK: 8 };

const CS = 1.25; // grid cell size (m)
const CHUNK = 40; // cells per chunk side
const STAMP_R = 14;

export class Terrain {
  constructor(trail, land, biome) {
    this.trail = trail;
    this.land = land;
    this.biome = biome;
    this.noise = new Noise(trail.def.seed * 3 + 5);
    this.overlays = [];
    this.ovGrid = new Map();
    const b = trail.bounds;
    const M = 125;
    const minX = Math.floor((b.minX - M) / (CS * CHUNK * 2)) * CS * CHUNK * 2;
    const maxX = Math.ceil((b.maxX + M) / (CS * CHUNK * 2)) * CS * CHUNK * 2;
    const minZ = Math.floor((b.minZ - 90) / (CS * CHUNK * 2)) * CS * CHUNK * 2;
    const maxZ = Math.ceil((b.maxZ + 90) / (CS * CHUNK * 2)) * CS * CHUNK * 2;
    this.ox = minX;
    this.oz = minZ;
    this.cw = Math.round((maxX - minX) / CS); // cells
    this.ch = Math.round((maxZ - minZ) / CS);
    this.nx = this.cw + 1;
    this.nz = this.ch + 1;
    this.maxX = maxX;
    this.maxZ = maxZ;
    const N = this.nx * this.nz;
    this.H = new Float32Array(N);
    this.D1 = new Float32Array(N).fill(1e4);
    this.S1 = new Float32Array(N);
    this.T1 = new Float32Array(N);
    this.D2 = new Float32Array(N).fill(1e4);
    this.S2 = new Float32Array(N);
    this.T2 = new Float32Array(N);
    this.surf = new Uint8Array(N);
    this.canopy = new Float32Array(N);
    this.creekMask = new Float32Array(N);
    this.buildHeights();
  }

  idx(i, j) {
    return j * this.nx + i;
  }

  buildHeights() {
    const { nx, nz, ox, oz, H, land } = this;
    for (let j = 0; j < nz; j++) {
      const z = oz + j * CS;
      for (let i = 0; i < nx; i++) H[j * nx + i] = land.h(ox + i * CS, z);
    }
    this.stampTrail();
    this.blendTrail();
    this.buildCreeks();
    this.classify();
  }

  stampTrail() {
    const tr = this.trail;
    const { nx, nz, ox, oz, D1, S1, T1, D2, S2, T2 } = this;
    const SEP = 22;
    const rc = Math.ceil(STAMP_R / CS);
    for (let s = 0; s < tr.n - 1; s += 0.5) {
      const p = tr.pointAt(s);
      const rx = -Math.cos(p.a), rz = Math.sin(p.a);
      const ci = Math.round((p.x - ox) / CS), cj = Math.round((p.z - oz) / CS);
      for (let j = Math.max(0, cj - rc); j <= Math.min(nz - 1, cj + rc); j++) {
        const z = oz + j * CS;
        for (let i = Math.max(0, ci - rc); i <= Math.min(nx - 1, ci + rc); i++) {
          const x = ox + i * CS;
          const dx = x - p.x, dz = z - p.z;
          const d = Math.sqrt(dx * dx + dz * dz);
          if (d > STAMP_R) continue;
          const k = j * nx + i;
          const t = dx * rx + dz * rz;
          if (d < D1[k]) {
            if (Math.abs(s - S1[k]) > SEP && D1[k] < 1e3) {
              D2[k] = D1[k]; S2[k] = S1[k]; T2[k] = T1[k];
            } else if (Math.abs(s - S2[k]) <= SEP) {
              D2[k] = 1e4;
            }
            D1[k] = d; S1[k] = s; T1[k] = t;
          } else if (d < D2[k] && Math.abs(s - S1[k]) > SEP) {
            D2[k] = d; S2[k] = s; T2[k] = t;
          }
        }
      }
    }
  }

  trailHeightAt(s, t) {
    const p = this.trail.pointAt(s);
    const tc = clamp(t, -(p.hw + 2.5), p.hw + 2.5);
    const at = Math.abs(t);
    let h = p.h + p.bank * tc;
    h -= 0.1 * (1 - smoothstep(p.hw * 0.5, p.hw + 0.6, at));
    return { h, hw: p.hw };
  }

  blendTrail() {
    const { H, D1, S1, T1, D2, S2, T2 } = this;
    const N = H.length;
    for (let k = 0; k < N; k++) {
      const d1 = D1[k];
      if (d1 > STAMP_R) continue;
      const a = this.trailHeightAt(S1[k], T1[k]);
      const shoulder = 8.5 + 2.5 * this.noise.noise2(S1[k] * 0.05, 1.3);
      let w1 = 1 - smoothstep(a.hw + 1.1, a.hw + shoulder, d1);
      let ht = a.h;
      let blend = w1;
      if (D2[k] < STAMP_R) {
        const b = this.trailHeightAt(S2[k], T2[k]);
        const w2 = 1 - smoothstep(b.hw + 1.1, b.hw + shoulder, D2[k]);
        if (w1 + w2 > 1e-4) ht = (a.h * w1 + b.h * w2) / (w1 + w2);
        blend = Math.max(w1, w2);
      }
      H[k] = lerp(H[k], ht, blend);
    }
  }

  // Creeks crossing the trail at bridge features (and wherever else they cross).
  buildCreeks() {
    const tr = this.trail;
    const bridges = tr.features.filter((f) => f.type === 'bridge');
    for (const f of bridges) {
      const sc = f.s0 + 7;
      const p = tr.pointAt(sc);
      const pts = [];
      const nz = new Noise(tr.def.seed + Math.floor(sc));
      // walk upstream then downstream along the fall line with meanders
      const up = [];
      let x = p.x, z = p.z;
      for (let i = 0; i < 80; i++) {
        const a = Math.PI + nz.noise2(i * 0.03, 1) * 0.6;
        x += Math.sin(a); z += Math.cos(a);
        up.push([x, z]);
      }
      up.reverse();
      for (const q of up) pts.push(q);
      x = p.x; z = p.z;
      pts.push([x, z]);
      for (let i = 0; i < 200; i++) {
        const a = nz.noise2(i * 0.03, 5) * 0.65;
        x += Math.sin(a); z += Math.cos(a);
        if (z > this.maxZ - 10 || x < this.ox + 10 || x > this.maxX - 10) break;
        pts.push([x, z]);
      }
      // bed profile from current heights
      const n = pts.length;
      const bed = new Float32Array(n);
      for (let i = 0; i < n; i++) bed[i] = this.heightAt(pts[i][0], pts[i][1]) - 1.1;
      // smooth
      for (let it = 0; it < 3; it++) for (let i = 1; i < n - 1; i++) bed[i] = (bed[i - 1] + bed[i] * 2 + bed[i + 1]) / 4;
      // find trail crossings
      const crossings = [];
      let inC = false, bestI = -1, bestD = 1e9;
      for (let i = 0; i < n; i++) {
        const q = this.nearestTrail(pts[i][0], pts[i][1]);
        if (q.d < q.hw + 1.0) {
          if (!inC) { inC = true; bestD = 1e9; }
          if (q.d < bestD) { bestD = q.d; bestI = i; }
        } else if (inC) {
          inC = false;
          crossings.push(bestI);
        }
      }
      if (inC) crossings.push(bestI);
      for (const ci of crossings) {
        const q = this.nearestTrail(pts[ci][0], pts[ci][1]);
        const th = tr.pointAt(q.s).h;
        for (let i = Math.max(0, ci - 6); i < Math.min(n, ci + 7); i++) bed[i] = Math.min(bed[i], th - 1.35);
        // the gully is longer along the trail when the creek crosses at a
        // shallow angle: size the bridge span so it always covers it
        const ia = Math.max(0, ci - 3), ib = Math.min(n - 1, ci + 3);
        const ca = Math.atan2(pts[ib][0] - pts[ia][0], pts[ib][1] - pts[ia][1]);
        const sinT = Math.abs(Math.sin(ca - tr.pointAt(q.s).a));
        const half = clamp(4.4 / Math.max(sinT, 0.28) + 1.4, 6.5, 17);
        const need0 = Math.max(8, q.s - half), need1 = Math.min(tr.n - 8, q.s + half);
        // a boardwalk already spans the gully
        if (tr.features.some((g) => g.type === 'boardwalk' && g.s0 + 1 < need1 && g.s0 + g.len + 3 > need0)) continue;
        const br = tr.features.find((g) => g.type === 'bridge' && (g.sB ?? g.s0 + 13.5) > need0 - 4 && (g.sA ?? g.s0 + 0.5) < need1 + 4);
        if (br) {
          br.sA = Math.min(br.sA ?? br.s0 + 0.5, need0);
          br.sB = Math.max(br.sB ?? br.s0 + 13.5, need1);
          br.s0 = Math.floor(br.sA) - 1;
          br.s1 = Math.ceil(br.sB) + 1;
        } else {
          tr.features.push({ type: 'bridge', sA: need0, sB: need1, s0: Math.floor(need0) - 1, s1: Math.ceil(need1) + 1, extra: true });
        }
      }
      // monotonic descent downstream
      for (let i = 1; i < n; i++) bed[i] = Math.min(bed[i], bed[i - 1] - 0.01);
      const water = new Float32Array(n);
      for (let i = 0; i < n; i++) water[i] = bed[i] + 0.42;
      // carve
      const R = 5.5;
      const rc = Math.ceil(R / CS) + 1;
      for (let i = 0; i < n; i++) {
        const [px, pz] = pts[i];
        const ci = Math.round((px - this.ox) / CS), cj = Math.round((pz - this.oz) / CS);
        for (let j = Math.max(0, cj - rc); j <= Math.min(this.nz - 1, cj + rc); j++) {
          for (let ii = Math.max(0, ci - rc); ii <= Math.min(this.nx - 1, ci + rc); ii++) {
            const gx = this.ox + ii * CS, gz = this.oz + j * CS;
            const d = Math.hypot(gx - px, gz - pz);
            if (d > R) continue;
            const k = j * this.nx + ii;
            let target = bed[i] + (d < 1.6 ? 0 : (d - 1.6) * 0.75) + Math.max(0, d - 3.6) * 0.6;
            // keep the riding line intact where the creek runs beside the
            // trail: only bridges may span the gully
            target = Math.max(target, this.creekBankFloor(k));
            if (this.H[k] > target) this.H[k] = target;
            this.creekMask[k] = Math.max(this.creekMask[k], 1 - smoothstep(1.4, 3.2, d));
          }
        }
      }
      this.creeks.push({ pts, bed, water });
    }
    // creek crossings can add or stretch bridges onto a log or rock garden:
    // drop those obstacles
    const spans = tr.features.filter((f) => f.type === 'bridge');
    for (let i = tr.features.length - 1; i >= 0; i--) {
      const f = tr.features[i];
      if ((f.type === 'log' || f.type === 'rockgarden') && spans.some((b) => f.s1 + 10 > b.s0 && f.s0 - 10 < b.s1)) tr.features.splice(i, 1);
    }
    tr.features.sort((a, b) => a.s0 - b.s0);
  }

  // Lowest height the creek may carve cell k to without undercutting the
  // trail bed (outside bridge spans).
  creekBankFloor(k) {
    let floor = -1e9;
    const tr = this.trail;
    const legs = [[this.D1[k], this.S1[k], this.T1[k]], [this.D2[k], this.S2[k], this.T2[k]]];
    for (const [d, s, t] of legs) {
      if (d > 9) continue;
      const onBridge = tr.features.some((f) => (f.type === 'bridge' && s > (f.sA ?? f.s0 + 0.5) + 1.4 && s < (f.sB ?? f.s0 + 13.5) - 1.4) ||
        (f.type === 'boardwalk' && s > f.s0 + 3 && s < f.s0 + f.len + 1));
      if (onBridge) continue;
      const a = this.trailHeightAt(s, t);
      floor = Math.max(floor, a.h - 0.05 - Math.max(0, d - (a.hw + 0.6)) * 0.95);
    }
    return floor;
  }

  get creeks() {
    if (!this._creeks) this._creeks = [];
    return this._creeks;
  }

  nearestTrail(x, z) {
    const i = clamp(Math.round((x - this.ox) / CS), 0, this.nx - 1);
    const j = clamp(Math.round((z - this.oz) / CS), 0, this.nz - 1);
    const k = j * this.nx + i;
    const s = this.S1[k];
    const d = this.D1[k];
    if (d > 1e3) return { d: 1e4, s: 0, hw: 1.5, t: 0 };
    // refine with true distance
    let best = d, bs = s;
    for (let q = Math.max(0, s - 3); q <= Math.min(this.trail.n - 1, s + 3); q += 0.25) {
      const p = this.trail.pointAt(q);
      const dd = Math.hypot(p.x - x, p.z - z);
      if (dd < best) { best = dd; bs = q; }
    }
    const p = this.trail.pointAt(bs);
    const t = (x - p.x) * -Math.cos(p.a) + (z - p.z) * Math.sin(p.a);
    return { d: best, s: bs, hw: p.hw, t };
  }

  classify() {
    const { nx, nz, H, D1, S1, surf, creekMask } = this;
    const bid = this.biome.id;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const p = D1[k] < 1e3 ? this.trail.hw[Math.min(this.trail.n - 1, Math.round(S1[k]))] : 0;
        let s = bid === 'ember' ? SURF.SAND : bid === 'frost' ? SURF.SNOW : bid === 'fogwood' ? SURF.LOAM : SURF.GRASS;
        const i1 = Math.min(nx - 1, i + 1), j1 = Math.min(nz - 1, j + 1);
        const gx = (H[j * nx + i1] - H[k]) / CS, gz = (H[j1 * nx + i] - H[k]) / CS;
        const slope = Math.sqrt(gx * gx + gz * gz);
        if (slope > 0.95) s = SURF.ROCK;
        if (D1[k] < p + 0.15) s = bid === 'frost' ? SURF.PACK : SURF.DIRT;
        if (creekMask[k] > 0.6) s = SURF.WATER;
        surf[k] = s;
      }
    }
  }

  // ---------------- queries ----------------
  heightAt(x, z) {
    const fx = (x - this.ox) / CS, fz = (z - this.oz) / CS;
    if (fx < 0 || fz < 0 || fx >= this.cw || fz >= this.ch) return this.land.h(x, z) - 1.5;
    const i = Math.floor(fx), j = Math.floor(fz);
    const u = fx - i, v = fz - j;
    const nx = this.nx, H = this.H;
    const k = j * nx + i;
    const h00 = H[k], h10 = H[k + 1], h01 = H[k + nx], h11 = H[k + nx + 1];
    if (((i + j) & 1) === 0) {
      // diagonal 00-11
      if (u > v) return h00 + (h10 - h00) * u + (h11 - h10) * v;
      return h00 + (h11 - h01) * u + (h01 - h00) * v;
    }
    // diagonal 10-01
    if (u + v < 1) return h00 + (h10 - h00) * u + (h01 - h00) * v;
    return h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
  }

  surfaceAt(x, z) {
    const i = clamp(Math.round((x - this.ox) / CS), 0, this.nx - 1);
    const j = clamp(Math.round((z - this.oz) / CS), 0, this.nz - 1);
    return this.surf[j * this.nx + i];
  }

  trailInfoAt(x, z) {
    const i = clamp(Math.round((x - this.ox) / CS), 0, this.nx - 1);
    const j = clamp(Math.round((z - this.oz) / CS), 0, this.nz - 1);
    const k = j * this.nx + i;
    return { d: this.D1[k], s: this.S1[k] };
  }

  // Trail coordinate of the leg near s=sc covering this point (switchback
  // aware: checks both stamped candidates), or null.
  trailSNear(x, z, sc, win) {
    const i = clamp(Math.round((x - this.ox) / CS), 0, this.nx - 1);
    const j = clamp(Math.round((z - this.oz) / CS), 0, this.nz - 1);
    const k = j * this.nx + i;
    if (this.D1[k] < 1e3 && Math.abs(this.S1[k] - sc) < win) return this.S1[k];
    if (this.D2[k] < 1e3 && Math.abs(this.S2[k] - sc) < win) return this.S2[k];
    return null;
  }

  addOverlay(o) {
    this.overlays.push(o);
    const c = 8;
    const r = o.r;
    for (let gx = Math.floor((o.x - r) / c); gx <= Math.floor((o.x + r) / c); gx++) {
      for (let gz = Math.floor((o.z - r) / c); gz <= Math.floor((o.z + r) / c); gz++) {
        const key = gx * 100003 + gz;
        let arr = this.ovGrid.get(key);
        if (!arr) { arr = []; this.ovGrid.set(key, arr); }
        arr.push(o);
      }
    }
  }

  // Full ground query including overlays (ramps, bridges, rocks, logs).
  groundAt(x, z, out) {
    let h = this.heightAt(x, z);
    let surf = -1;
    const arr = this.ovGrid.get(Math.floor(x / 8) * 100003 + Math.floor(z / 8));
    let add = 0;
    if (arr) {
      for (let i = 0; i < arr.length; i++) {
        const o = arr[i];
        const v = o.fn(x, z);
        if (v === null) continue;
        if (o.kind === 'add') {
          if (v > add) { add = v; if (v > 0.04) surf = o.surf; }
        } else if (v > h + add) {
          h = v;
          add = 0;
          surf = o.surf;
        }
      }
    }
    out.h = h + add;
    out.surf = surf >= 0 ? surf : this.surfaceAt(x, z);
    return out;
  }

  groundNormal(x, z, out, tmp) {
    const e = 0.2;
    const hl = this.groundAt(x - e, z, tmp).h;
    const hr = this.groundAt(x + e, z, tmp).h;
    const hd = this.groundAt(x, z - e, tmp).h;
    const hu = this.groundAt(x, z + e, tmp).h;
    out.set(hl - hr, 2 * e, hd - hu).normalize();
    return out;
  }

  // ---------------- meshing ----------------
  buildMeshes(scene, quality) {
    const group = new THREE.Group();
    group.name = 'terrain';
    const mat = stdMat({ rough: 0.96, env: 0.6 });
    const ccx = this.cw / CHUNK, ccz = this.ch / CHUNK;
    // chunk LOD by distance to trail
    const lod = [];
    for (let cz = 0; cz < ccz; cz++) {
      for (let cx = 0; cx < ccx; cx++) {
        const x0 = this.ox + cx * CHUNK * CS, z0 = this.oz + cz * CHUNK * CS;
        const x1 = x0 + CHUNK * CS, z1 = z0 + CHUNK * CS;
        let best = 1e9;
        const tr = this.trail;
        for (let i = 0; i < tr.n; i += 3) {
          const dx = Math.max(x0 - tr.x[i], 0, tr.x[i] - x1);
          const dz = Math.max(z0 - tr.z[i], 0, tr.z[i] - z1);
          best = Math.min(best, dx * dx + dz * dz);
        }
        best = Math.sqrt(best);
        lod.push(best < 38 ? 1 : best < 85 ? 2 : 4);
      }
    }
    this.chunkLod = lod;
    this.chunks = [];
    const getLod = (cx, cz) => (cx < 0 || cz < 0 || cx >= ccx || cz >= ccz ? 16 : lod[cz * ccx + cx]);
    for (let cz = 0; cz < ccz; cz++) {
      for (let cx = 0; cx < ccx; cx++) {
        const step = lod[cz * ccx + cx];
        const geo = this.buildChunk(cx, cz, step, getLod);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.receiveShadow = true;
        mesh.castShadow = quality.terrainShadows && step <= 2;
        mesh.matrixAutoUpdate = false;
        mesh.userData.center = geo.boundingSphere.center.clone();
        group.add(mesh);
        this.chunks.push(mesh);
      }
    }
    group.add(this.buildBackdrop(mat));
    scene.add(group);
    this.group = group;
    return group;
  }

  vertexH(i, j, cx, cz, step, getLod) {
    // Snap edge vertices to the coarser neighbour to avoid cracks (global indices).
    const li = i - cx * CHUNK, lj = j - cz * CHUNK;
    const nx = this.nx;
    let h = this.H[j * nx + i];
    if (li === 0 || li === CHUNK) {
      const nl = getLod(li === 0 ? cx - 1 : cx + 1, cz);
      const st = Math.max(step, nl);
      if (st > step && j % st !== 0) {
        const j0 = j - (j % st), j1 = j0 + st;
        const t = (j - j0) / st;
        h = lerp(this.H[j0 * nx + i], this.H[Math.min(this.nz - 1, j1) * nx + i], t);
      }
    }
    if (lj === 0 || lj === CHUNK) {
      const nl = getLod(cx, lj === 0 ? cz - 1 : cz + 1);
      const st = Math.max(step, nl);
      if (st > step && i % st !== 0) {
        const i0 = i - (i % st), i1 = i0 + st;
        const t = (i - i0) / st;
        h = lerp(this.H[j * nx + i0], this.H[j * nx + Math.min(this.nx - 1, i1)], t);
      }
    }
    return h;
  }

  faceColor(x, z, h, ny, out) {
    const pal = this.biome.palette;
    const bid = this.biome.id;
    const nz = this.noise;
    const i = clamp(Math.round((x - this.ox) / CS), 0, this.nx - 1);
    const j = clamp(Math.round((z - this.oz) / CS), 0, this.nz - 1);
    const k = j * this.nx + i;
    const d1 = this.D1[k];
    const p1 = nz.fbm(x * 0.03, z * 0.03, 2) * 0.5 + 0.5;
    const p2 = nz.fbm(x * 0.09 + 11, z * 0.09, 2) * 0.5 + 0.5;
    const g = pal.grass;
    const c = out;
    c.setHex(g[0]).lerp(_c1.setHex(g[1]), smoothstep(0.3, 0.7, p1));
    c.lerp(_c1.setHex(g[2]), smoothstep(0.55, 0.85, p2) * 0.7);
    c.lerp(_c1.setHex(g[3]), smoothstep(0.6, 0.9, 1 - p2) * 0.5);
    const dry = nz.fbm(x * 0.012 + 40, z * 0.012, 2);
    c.lerp(_c1.setHex(pal.grassDry), smoothstep(0.15, 0.6, dry) * 0.55);
    // worn edge near trail
    if (d1 < 1e3) {
      const hw = this.trail.hw[Math.min(this.trail.n - 1, Math.round(this.S1[k]))];
      const e = 1 - smoothstep(hw - 0.2, hw + 1.8 + p2 * 1.2, d1);
      c.lerp(_c1.setHex(pal.dirtEdge), e * 0.85);
      if (d1 < hw + 0.3) c.lerp(_c1.setHex(pal.dirt[1]), 0.7);
    }
    // creek beds
    const cm = this.creekMask[k];
    if (cm > 0.05) c.lerp(_c1.setHex(pal.rock[1]), cm * 0.8).multiplyScalar(1 - cm * 0.25);
    // slopes -> rock/cliff
    const rockT = smoothstep(0.86, 0.62, ny);
    if (rockT > 0) {
      const cl = pal.cliff;
      let rc = _c2.setHex(cl[0]);
      if (bid === 'ember') {
        const band = Math.sin(h * 1.3 + nz.noise2(x * 0.02, z * 0.02) * 2.0);
        rc.lerp(_c1.setHex(cl[band > 0.3 ? 2 : band < -0.4 ? 1 : 0]), 0.8);
      } else {
        rc.lerp(_c1.setHex(cl[1]), p2);
      }
      c.lerp(rc, rockT);
    }
    // snow caps on high flats
    if (bid === 'frost') {
      if (ny > 0.75) c.lerp(_c1.setHex(pal.snow), 0.25 * smoothstep(0.75, 0.95, ny));
    }
    // ambient occlusion: cavity + canopy
    let ao = 1 - this.canopy[k] * 0.38;
    const nx = this.nx;
    if (i > 2 && j > 2 && i < nx - 3 && j < this.nz - 3) {
      const H = this.H;
      const avg = (H[k - 3] + H[k + 3] + H[k - 3 * nx] + H[k + 3 * nx]) * 0.25;
      ao *= clamp(1 - (avg - H[k]) * 0.07, 0.72, 1.06);
    }
    c.multiplyScalar(ao);
    return c;
  }

  buildChunk(cx, cz, step, getLod) {
    const pos = [], col = [];
    const nx = this.nx;
    const i0 = cx * CHUNK, j0 = cz * CHUNK;
    const cells = CHUNK / step;
    const vx = [], vz = [], vh = [];
    for (let b = 0; b <= cells; b++) {
      for (let a = 0; a <= cells; a++) {
        const i = i0 + a * step, j = j0 + b * step;
        vx.push(this.ox + i * CS);
        vz.push(this.oz + j * CS);
        vh.push(this.vertexH(i, j, cx, cz, step, getLod));
      }
    }
    const W = cells + 1;
    const color = _c3;
    const pushTri = (ia, ib, ic) => {
      const ax = vx[ia], ay = vh[ia], az = vz[ia];
      const bx = vx[ib], by = vh[ib], bz = vz[ib];
      const cxp = vx[ic], cy = vh[ic], czp = vz[ic];
      pos.push(ax, ay, az, bx, by, bz, cxp, cy, czp);
      // face normal y
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const wx = cxp - ax, wy = cy - ay, wz = czp - az;
      const nxx = uy * wz - uz * wy, nyy = uz * wx - ux * wz, nzz = ux * wy - uy * wx;
      const ny = Math.abs(nyy) / Math.sqrt(nxx * nxx + nyy * nyy + nzz * nzz);
      const fx = (ax + bx + cxp) / 3, fz = (az + bz + czp) / 3, fh = (ay + by + cy) / 3;
      this.faceColor(fx, fz, fh, ny, color);
      const jit = 1 + (hash2(Math.floor(fx * 7.1), Math.floor(fz * 7.3), 3) - 0.5) * 0.09;
      const r = color.r * jit, g = color.g * jit, bb = color.b * jit;
      col.push(r, g, bb, r, g, bb, r, g, bb);
    };
    for (let b = 0; b < cells; b++) {
      for (let a = 0; a < cells; a++) {
        const v00 = b * W + a, v10 = v00 + 1, v01 = v00 + W, v11 = v01 + 1;
        const gi = (i0 / step + a), gj = (j0 / step + b);
        // consistent with heightAt when step==1 (diagonal parity)
        const par = step === 1 ? ((i0 + a + j0 + b) & 1) : ((gi + gj) & 1);
        if (par === 0) {
          pushTri(v00, v11, v10);
          pushTri(v00, v01, v11);
        } else {
          pushTri(v00, v01, v10);
          pushTri(v10, v01, v11);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  buildBackdrop(mat) {
    // Coarse surrounding terrain out to the horizon; inner edge matches the grid border.
    const step = 16 * CS; // 20m, aligned with grid origin
    const ext = 900;
    const x0 = this.ox - Math.ceil(ext / step) * step, x1 = this.maxX + Math.ceil(ext / step) * step;
    const z0 = this.oz - Math.ceil(ext / step) * step, z1 = this.maxZ + Math.ceil(ext / step) * step;
    const nxv = Math.round((x1 - x0) / step) + 1, nzv = Math.round((z1 - z0) / step) + 1;
    const hgt = new Float32Array(nxv * nzv);
    for (let j = 0; j < nzv; j++) {
      for (let i = 0; i < nxv; i++) {
        const x = x0 + i * step, z = z0 + j * step;
        const inside = x >= this.ox - 0.01 && x <= this.maxX + 0.01 && z >= this.oz - 0.01 && z <= this.maxZ + 0.01;
        let h;
        if (inside) {
          const gi = clamp(Math.round((x - this.ox) / CS), 0, this.nx - 1);
          const gj = clamp(Math.round((z - this.oz) / CS), 0, this.nz - 1);
          h = this.H[gj * this.nx + gi];
        } else {
          h = this.land.h(x, z);
          // distant mountains rise around the valley
          const ddx = Math.max(this.ox - x, 0, x - this.maxX);
          const ddz = Math.max(this.oz - z, 0, z - this.maxZ) * (z < this.oz ? 1 : 0.35);
          const dd = Math.sqrt(ddx * ddx + ddz * ddz);
          h += dd * 0.18 + this.noise.ridged(x * 0.004, z * 0.004, 4) * dd * 0.25;
        }
        hgt[j * nxv + i] = h;
      }
    }
    const pos = [], col = [];
    const c = new THREE.Color();
    const pal = this.biome.palette;
    for (let j = 0; j < nzv - 1; j++) {
      for (let i = 0; i < nxv - 1; i++) {
        const xa = x0 + i * step, za = z0 + j * step;
        const xb = xa + step, zb = za + step;
        if (xa >= this.ox - 0.01 && xb <= this.maxX + 0.01 && za >= this.oz - 0.01 && zb <= this.maxZ + 0.01) continue;
        const h00 = hgt[j * nxv + i], h10 = hgt[j * nxv + i + 1], h01 = hgt[(j + 1) * nxv + i], h11 = hgt[(j + 1) * nxv + i + 1];
        const tris = [
          [xa, h00, za, xb, h11, zb, xb, h10, za],
          [xa, h00, za, xa, h01, zb, xb, h11, zb],
        ];
        for (const t of tris) {
          pos.push(...t);
          const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2];
          const wx = t[6] - t[0], wy = t[7] - t[1], wz = t[8] - t[2];
          const nyy = uz * wx - ux * wz;
          const nxx = uy * wz - uz * wy, nzz = ux * wy - uy * wx;
          const ny = Math.abs(nyy) / Math.hypot(nxx, nyy, nzz);
          const fh = (t[1] + t[4] + t[7]) / 3;
          const fx = (t[0] + t[3] + t[6]) / 3, fz = (t[2] + t[5] + t[8]) / 3;
          this.faceColor(fx, fz, fh, ny, c);
          // treeline darkening and snow caps on distant peaks
          if (this.biome.id !== 'ember') {
            const forest = smoothstep(0.2, 0.6, this.noise.fbm(fx * 0.006, fz * 0.006, 2) * 0.5 + 0.5) * (ny > 0.7 ? 1 : 0.4);
            c.lerp(_c1.setHex(this.biome.id === 'fogwood' ? 0x7a5a2a : 0x2f4a30), forest * 0.55);
          }
          const rel = fh - this.H[0];
          if (rel > 60 + this.noise.noise2(fx * 0.01, fz * 0.01) * 20 && ny > 0.55) c.lerp(_c1.setHex(pal.snow), 0.85);
          col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.frustumCulled = false;
    return m;
  }

  // Trail surface ribbon: worn dirt with tire ruts, sitting just above the grid.
  buildTrailRibbon(scene) {
    const tr = this.trail;
    const pal = this.biome.palette;
    const skip = tr.features.filter((f) => f.type === 'bridge' || f.type === 'boardwalk').map((f) => [f.s0 + (f.type === 'bridge' ? 1 : 2), f.s1 - (f.type === 'bridge' ? 1 : 2)]);
    const offs = [-1.22, -1.0, -0.62, -0.3, 0, 0.3, 0.62, 1.0, 1.22];
    const pos = [], col = [];
    const rows = [];
    const ds = 0.8;
    for (let s = 0; s < tr.n - 1; s += ds) {
      const p = tr.pointAt(s);
      const rx = -Math.cos(p.a), rz = Math.sin(p.a);
      const row = [];
      for (let o = 0; o < offs.length; o++) {
        let t = offs[o] * p.hw;
        if (o === 0 || o === offs.length - 1) t += (hash2(Math.floor(s * 3), o, 7) - 0.5) * 0.5;
        const x = p.x + rx * t, z = p.z + rz * t;
        const lift = o === 0 || o === offs.length - 1 ? 0.0 : 0.035;
        row.push([x, this.heightAt(x, z) + lift + 0.012, z]);
      }
      rows.push({ s, row });
    }
    const c = new THREE.Color();
    const dirt = pal.dirt;
    for (let r = 0; r < rows.length - 1; r++) {
      const s = rows[r].s;
      if (skip.some(([a, b]) => s > a && s < b)) continue;
      const A = rows[r].row, B = rows[r + 1].row;
      for (let o = 0; o < offs.length - 1; o++) {
        const outer = o === 0 || o === offs.length - 2;
        const rut = o === 2 || o === 5;
        const h = hash2(r, o, 11);
        c.setHex(dirt[0]).lerp(_c1.setHex(dirt[2]), h * 0.6);
        if (rut) c.lerp(_c1.setHex(dirt[1]), 0.65);
        if (outer) c.lerp(_c1.setHex(pal.dirtEdge), 0.55);
        const n = this.noise.noise2(s * 0.08, o * 0.7);
        c.multiplyScalar(0.94 + n * 0.08);
        const k = this.canopy[this.idx(clamp(Math.round((A[o][0] - this.ox) / CS), 0, this.nx - 1), clamp(Math.round((A[o][2] - this.oz) / CS), 0, this.nz - 1))];
        c.multiplyScalar(1 - k * 0.3);
        const tris = [[A[o], B[o], B[o + 1]], [A[o], B[o + 1], A[o + 1]]];
        for (const t of tris) {
          // winding: ensure up-facing
          const [p0, p1, p2] = t;
          const ux = p1[0] - p0[0], uz = p1[2] - p0[2], wx = p2[0] - p0[0], wz = p2[2] - p0[2];
          const ny = uz * wx - ux * wz;
          const ord = ny >= 0 ? [p0, p1, p2] : [p0, p2, p1];
          for (const v of ord) pos.push(v[0], v[1], v[2]);
          const jj = 1 + (hash2(r * 2 + (t === tris[0] ? 0 : 1), o, 5) - 0.5) * 0.1;
          for (let q = 0; q < 3; q++) col.push(c.r * jj, c.g * jj, c.b * jj);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, stdMat({ rough: 0.98, env: 0.5, polyOffset: -2 }));
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    return mesh;
  }
}

const _c1 = new THREE.Color();
const _c2 = new THREE.Color();
const _c3 = new THREE.Color();
