// Trail features and man-made props with matching physics overlays.
import * as THREE from 'three';
import { GeoBuilder, jitterFn, shade } from '../render/geo.js';
import { stdMat, patchShader } from '../render/materials.js';
import { mulberry32, clamp, smoothstep } from '../core/math.js';
import { SURF } from './terrain.js';
import { rock as rockGeo, fallenLog } from './flora.js';

const C = (h) => new THREE.Color(h);
const WOOD = [0x8a6240, 0x9c7048, 0x7a5434, 0xa87a50];

// Groups static triangles into spatial cells so frustum culling stays effective.
export class StaticBatcher {
  constructor(cell = 90) {
    this.cell = cell;
    this.cells = new Map();
  }
  get(x, z, matKey = 'std') {
    const key = `${Math.floor(x / this.cell)}_${Math.floor(z / this.cell)}_${matKey}`;
    let b = this.cells.get(key);
    if (!b) {
      b = new GeoBuilder(this.cells.size + 1);
      b.matKey = matKey;
      this.cells.set(key, b);
    }
    return b;
  }
  build(scene, mats, castShadow = true) {
    const meshes = [];
    for (const [, b] of this.cells) {
      if (b.triCount === 0) continue;
      const geo = b.build();
      const mesh = new THREE.Mesh(geo, mats[b.matKey] || mats.std);
      mesh.castShadow = castShadow && b.matKey !== 'glow';
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      meshes.push(mesh);
    }
    return meshes;
  }
}

// Local trail frame helper
export function frameAt(trail, s) {
  const p = trail.pointAt(s);
  const fx = Math.sin(p.a), fz = Math.cos(p.a);
  const rx = -Math.cos(p.a), rz = Math.sin(p.a);
  return {
    p, fx, fz, rx, rz,
    toWorld(u, v) { return [p.x + fx * u + rx * v, p.z + fz * u + rz * v]; },
    toLocal(x, z) { const dx = x - p.x, dz = z - p.z; return [dx * fx + dz * fz, dx * rx + dz * rz]; },
  };
}

// Matrix that places a local (x=right, y=up, z=forward) model in the trail frame.
function frameMatrix(fr, u, v, y, extraYaw = 0) {
  const [x, z] = fr.toWorld(u, v);
  const m = new THREE.Matrix4();
  // local +Z -> forward, local +X -> left (three's convention), so yaw = heading
  m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, fr.p.a + extraYaw, 0)), new THREE.Vector3(1, 1, 1));
  return m;
}

// ------------------------------------------------------------------ jumps
export function buildKicker(ctx, f) {
  const { trail, terrain, batch } = ctx;
  const fr = frameAt(trail, f.lip);
  const H = f.H, len = f.len;
  const w = Math.min(trail.pointAt(f.lip).hw * 0.85, 1.25);
  const prof = (u) => {
    const q = clamp((u + len) / len, 0, 1);
    return H * Math.pow(q, 1.75);
  };
  terrain.addOverlay({
    x: fr.p.x, z: fr.p.z, r: len + 2, kind: 'add', surf: f.style === 'wood' ? SURF.WOOD : SURF.DIRT,
    fn: (x, z) => {
      const [u, v] = fr.toLocal(x, z);
      if (u < -len || u > 0.02 || Math.abs(v) > w + 0.35) return null;
      const side = 1 - smoothstep(w, w + 0.35, Math.abs(v));
      return prof(u) * side;
    },
  });
  const b = batch.get(fr.p.x, fr.p.z);
  const steps = 10;
  if (f.style === 'wood') {
    // plank deck following the transition + frame
    for (let i = 0; i < steps; i++) {
      const u0 = -len + (i / steps) * len, u1 = -len + ((i + 1) / steps) * len;
      const y0 = prof(u0), y1 = prof(u1);
      const um = (u0 + u1) / 2;
      const [x, z] = fr.toWorld(um, 0);
      const base = terrain.heightAt(x, z);
      const slope = Math.atan2(y1 - y0, u1 - u0);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(x, base + (y0 + y1) / 2 + 0.03, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-slope, fr.p.a, 0, 'YXZ')),
        new THREE.Vector3(1, 1, 1)
      );
      const g = new THREE.BoxGeometry(w * 2, 0.06, (u1 - u0) * 0.92);
      b.add(g, m, WOOD[i % WOOD.length]);
      g.dispose();
    }
    for (const sv of [-w + 0.1, 0, w - 0.1]) {
      for (const uu of [-len * 0.5, -0.15]) {
        const [x, z] = fr.toWorld(uu, sv);
        const base = terrain.heightAt(x, z);
        b.tube([x, base - 0.2, z], [x, base + prof(uu), z], 0.06, 0.06, 0x6a4a30, 4);
      }
    }
    const [lx, lz] = fr.toWorld(-0.05, 0);
    b.box([lx, terrain.heightAt(lx, lz) + H * 0.5, lz], [w * 2, H, 0.08], 0x6a4a30, [0, fr.p.a, 0]);
  } else {
    // sculpted dirt kicker
    const dirt = C(ctx.biome.palette.dirt[1]);
    const cols = 6;
    const grid = [];
    for (let i = 0; i <= steps; i++) {
      const u = -len - 1.2 + (i / steps) * (len + 1.2);
      const row = [];
      for (let j = 0; j <= cols; j++) {
        const v = -w - 0.6 + (j / cols) * (w + 0.6) * 2;
        const side = 1 - smoothstep(w, w + 0.6, Math.abs(v));
        const [x, z] = fr.toWorld(u, v);
        row.push([x, terrain.heightAt(x, z) + prof(u) * side + 0.02, z]);
      }
      grid.push(row);
    }
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < cols; j++) {
        const a = grid[i][j], bb = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
        const col = dirt.clone().multiplyScalar(0.88 + ((i * 7 + j * 3) % 5) * 0.04);
        b.tri(a, c, bb, col);
        b.tri(a, d, c, col);
      }
    }
    // vertical lip face
    for (let j = 0; j < cols; j++) {
      const t0 = grid[steps][j], t1 = grid[steps][j + 1];
      const b0 = [t0[0], terrain.heightAt(t0[0], t0[2]) - 0.1, t0[2]];
      const b1 = [t1[0], terrain.heightAt(t1[0], t1[2]) - 0.1, t1[2]];
      b.tri(t0, b0, b1, shade(dirt, 0.7));
      b.tri(t0, b1, t1, shade(dirt, 0.7));
    }
    // a few embedded stones and wooden lip board for detail
    const rng = mulberry32(Math.floor(f.lip * 13));
    for (let k = 0; k < 4; k++) {
      const [x, z] = fr.toWorld(-rng() * len, (rng() < 0.5 ? -1 : 1) * (w + rng() * 0.4));
      b.ico([x, terrain.heightAt(x, z) + 0.05, z], rng.range(0.12, 0.25), 0x8a8478, 0, [1, 0.6, 1]);
    }
  }
  // warning sign before the jump
  buildSign(ctx, f.lip - len - 12, trail.pointAt(f.lip).hw + 1.2, 'jump');
}

export function buildDrop(ctx, f) {
  const { trail, terrain, batch, biome } = ctx;
  const fr = frameAt(trail, f.lip);
  const hw = trail.pointAt(f.lip).hw;
  const topH = trail.pointAt(f.lip - 0.4).h + 0.12;
  const deckLen = 4.2;
  const w = hw + 0.25;
  terrain.addOverlay({
    x: fr.p.x, z: fr.p.z, r: deckLen + 2, kind: 'abs', surf: f.style === 'wood' ? SURF.WOOD : SURF.ROCK,
    fn: (x, z) => {
      const [u, v] = fr.toLocal(x, z);
      if (u < -deckLen || u > 0 || Math.abs(v) > w) return null;
      const ramp = smoothstep(-deckLen, -deckLen + 1.2, u);
      const base = trail.pointAt(f.lip + u).h;
      return base + (topH - base) * ramp + (u > -deckLen + 1.2 ? 0 : 0);
    },
  });
  const b = batch.get(fr.p.x, fr.p.z);
  if (f.style === 'wood') {
    for (let i = 0; i < 9; i++) {
      const u = -deckLen + 0.25 + i * (deckLen / 9);
      const [x, z] = fr.toWorld(u, 0);
      const base = trail.pointAt(f.lip + u).h;
      const y = base + (topH - base) * smoothstep(-deckLen, -deckLen + 1.2, u);
      b.box([x, y - 0.03, z], [w * 2, 0.07, deckLen / 9 * 0.9], WOOD[i % 4], [0, fr.p.a, 0]);
    }
    for (const sv of [-w + 0.08, w - 0.08]) {
      for (const uu of [-deckLen * 0.6, -0.1]) {
        const [x, z] = fr.toWorld(uu, sv);
        const g = terrain.heightAt(x, z);
        b.tube([x, g - 0.3, z], [x, topH, z], 0.08, 0.08, 0x5a3e28, 5);
      }
      const [x0, z0] = fr.toWorld(-deckLen + 1.2, sv), [x1, z1] = fr.toWorld(-0.05, sv);
      b.tube([x0, topH - 0.12, z0], [x1, topH - 0.12, z1], 0.07, 0.07, 0x5a3e28, 4);
    }
  } else {
    const cols = biome.palette.rock;
    const rng = mulberry32(Math.floor(f.lip * 17));
    // big slab rock with a crisp lip
    const g = new THREE.BoxGeometry(w * 2 + 0.6, 2.4, deckLen + 0.4, 3, 2, 3);
    const m = frameMatrix(fr, -deckLen / 2, 0, topH - 1.2);
    b.add(g, m, (c, n) => {
      const col = C(cols[Math.floor(Math.abs(c.y * 3)) % cols.length]).multiplyScalar(0.8 + Math.max(0, n.y) * 0.25);
      if (n.y > 0.8) col.lerp(C(biome.palette.dirt[1]), 0.25);
      return col;
    }, { displace: (v) => { if (v.y < 1.15) jitterFn(0.25, f.lip)(v); else { v.x += (rng() - 0.5) * 0.04; v.z += (rng() - 0.5) * 0.04; } } });
    g.dispose();
    for (let k = 0; k < 5; k++) {
      const [x, z] = fr.toWorld(rng.range(-deckLen, 2), (rng() < 0.5 ? -1 : 1) * (w + rng.range(0.4, 1.6)));
      b.ico([x, terrain.heightAt(x, z) + 0.2, z], rng.range(0.4, 0.9), cols[k % cols.length], 1, [1, 0.7, 1], { displace: jitterFn(0.2, k + f.lip) });
    }
  }
  buildSign(ctx, f.lip - 22, hw + 1.2, 'drop');
}

export function buildRockGarden(ctx, f) {
  const { trail, terrain, batch, biome } = ctx;
  const rng = mulberry32(f.s0 * 31 + 7);
  const n = Math.floor((f.s1 - f.s0) * 0.9);
  const cols = biome.palette.rock;
  const geos = [0, 1, 2].map((i) => rockGeo(f.s0 * 3 + i, { colors: cols, top: biome.id === 'frost' ? 0xf2f5fb : biome.flora.autumn ? 0x6a7a3a : null }).lod0);
  for (let i = 0; i < n; i++) {
    const s = f.s0 + rng() * (f.s1 - f.s0);
    const fr = frameAt(trail, s);
    const v = rng.range(-fr.p.hw * 1.05, fr.p.hw * 1.05);
    const [x, z] = fr.toWorld(0, v);
    const r = rng.range(0.22, 0.48);
    const hgt = rng.range(0.1, 0.26) * (r / 0.35);
    const base = terrain.heightAt(x, z);
    // the wheel centre rolls over a rock on a wider, rounder path than the
    // rock's own outline
    const re = r + 0.26;
    terrain.addOverlay({
      x, z, r: re + 0.1, kind: 'add', surf: SURF.ROCK,
      fn: (px, pz) => {
        const d = Math.sqrt((px - x) ** 2 + (pz - z) ** 2) / re;
        return d < 1 ? hgt * 0.5 * (1 + Math.cos(Math.PI * d)) : null;
      },
    });
    const b = batch.get(x, z);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, base - hgt * 0.25, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rng() * 6.28, 0)),
      new THREE.Vector3(r * 0.85, hgt * 1.5, r * 0.85)
    );
    b.merge(geoToBuilder(geos[i % 3]), m);
  }
  geos.forEach((g) => g.dispose());
}

function geoToBuilder(geo) {
  const b = new GeoBuilder();
  b.pos = Array.from(geo.attributes.position.array);
  b.col = Array.from(geo.attributes.color.array);
  return b;
}

export function buildLog(ctx, f) {
  const { trail, terrain, batch, biome } = ctx;
  const s = f.s0 + 4;
  const fr = frameAt(trail, s);
  const R = mulberry32(f.s0)() * 0.06 + 0.17;
  const len = fr.p.hw * 2 + 3;
  // The physics samples the ground under the wheel centre, so the overlay is
  // the path a 0.36 m wheel centre traces rolling over the log (log centre
  // sits 0.6R above the dirt): a firm, honest hit instead of a vertical wall.
  const Rw = R + 0.36, cy = 0.6 * R;
  terrain.addOverlay({
    x: fr.p.x, z: fr.p.z, r: len / 2 + 1.5, kind: 'add', surf: SURF.WOOD,
    fn: (x, z) => {
      const [u, v] = fr.toLocal(x, z);
      if (Math.abs(u) > Rw || Math.abs(v) > len / 2) return null;
      const e = Math.sqrt(Rw * Rw - u * u) + cy - 0.36;
      return e > 0 ? e : null;
    },
  });
  const geo = fallenLog(f.s0, { len, r: R, moss: biome.flora.autumn || biome.id === 'pinecrest' ? 0x5f7c33 : null, snow: biome.id === 'frost' }).lod0;
  const base = trail.pointAt(s).h;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(fr.p.x, base - 0.25 * R, fr.p.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, fr.p.a, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  batch.get(fr.p.x, fr.p.z).merge(geoToBuilder(geo), m);
  geo.dispose();
}

export function buildBridge(ctx, f) {
  // Deck follows the trail centerline (works on bends), with short ramps at
  // both ends so there is no ledge when rolling on and off.
  const { trail, terrain, batch } = ctx;
  const sA = f.sA ?? f.s0 + 0.5, sB = f.sB ?? f.s0 + 13.5;
  const sc = (sA + sB) / 2;
  const A = trail.pointAt(sA), B = trail.pointAt(sB);
  const hA = A.h + 0.14, hB = B.h + 0.14;
  let w = 0;
  for (let s = sA; s <= sB; s += 1) w = Math.max(w, trail.pointAt(s).hw);
  w += 0.4;
  const RAMP = 1.1;
  const deckH = (s) => hA + (hB - hA) * ((s - sA) / (sB - sA)) - 0.2 * (1 - smoothstep(0, RAMP, Math.min(s - sA, sB - s)));
  const mid = trail.pointAt(sc);
  terrain.addOverlay({
    x: mid.x, z: mid.z, r: (sB - sA) / 2 + w + 3, kind: 'abs', surf: SURF.WOOD,
    fn: (x, z) => {
      const sg = terrain.trailSNear(x, z, sc, (sB - sA) / 2 + 6);
      if (sg === null) return null;
      const pr = trail.project(x, z, sg);
      if (pr.s < sA || pr.s > sB || Math.abs(pr.v) > w) return null;
      // banked like the berm it sits in
      return deckH(pr.s) + trail.pointAt(pr.s).bank * pr.v;
    },
  });
  const b = batch.get(mid.x, mid.z);
  const pitch = Math.atan2(hB - hA, sB - sA);
  const step = 0.32;
  let i = 0;
  for (let s = sA + step / 2; s < sB; s += step, i++) {
    const p = trail.pointAt(s);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(p.x, deckH(s) - 0.04, p.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch + (i % 3 - 1) * 0.02, p.a, -Math.atan(p.bank) + (i % 2 ? 0.015 : -0.015), 'YXZ')),
      new THREE.Vector3(1, 1, 1)
    );
    const g = new THREE.BoxGeometry(w * 2 + (i % 2) * 0.12, 0.07, step * 0.86);
    b.add(g, m, WOOD[(i * 7) % 4]);
    g.dispose();
  }
  // stringers, posts and rails following the curve
  const segs = Math.max(4, Math.round((sB - sA) / 2.2));
  for (const side of [-1, 1]) {
    let prevS = null, prevTop = null;
    for (let k = 0; k <= segs; k++) {
      const s = sA + (k / segs) * (sB - sA);
      const fr = frameAt(trail, s);
      const y = deckH(s) + fr.p.bank * side * (w - 0.12);
      const [sx, sz] = fr.toWorld(0, side * (w - 0.12));
      const st = [sx, y - 0.2, sz];
      if (prevS) b.tube(prevS, st, 0.12, 0.12, 0x5a3e28, 5);
      prevS = st;
      const [px, pz] = fr.toWorld(0, side * (w + 0.05));
      const ground = Math.min(terrain.heightAt(px, pz), y - 0.3);
      b.tube([px, ground - 0.3, pz], [px, y + 0.95, pz], 0.07, 0.06, 0x6a4a30, 5);
      const top = [px, y + 0.92, pz];
      if (prevTop) {
        b.tube(prevTop, top, 0.05, 0.05, 0x7a5434, 4);
        b.tube([prevTop[0], prevTop[1] - 0.45, prevTop[2]], [top[0], top[1] - 0.45, top[2]], 0.035, 0.035, 0x7a5434, 4);
      }
      prevTop = top;
    }
  }
}

export function buildBoardwalk(ctx, f) {
  const { trail, terrain, batch } = ctx;
  const s0 = f.s0, len = f.len + 4;
  // as wide as the trail: the boardwalk carries the whole riding line
  let w = 0.95;
  for (let sv = s0; sv <= s0 + len; sv += 2) w = Math.max(w, trail.pointAt(sv).hw + 0.1);
  const segs = Math.ceil(len / 2);
  // deck height with short ramps at both ends (no ledge onto the planks)
  const deck = (sv) => {
    const t = sv - s0;
    const i0 = clamp(Math.floor(t), 0, f.base.length - 1), i1 = Math.min(f.base.length - 1, i0 + 1);
    const base = f.base[i0] + (f.base[i1] - f.base[i0]) * clamp(t - i0, 0, 1);
    const e = Math.min(t, len - t);
    return base + 0.2 - 0.3 * (1 - smoothstep(0, 2.2, e));
  };
  for (let k = 0; k < segs; k++) {
    const sa = s0 + (k * len) / segs, sb = s0 + ((k + 1) * len) / segs;
    const A = trail.pointAt(sa), B = trail.pointAt(sb);
    const hA = deck(sa), hB = deck(sb);
    const dx = B.x - A.x, dz = B.z - A.z;
    const L = Math.hypot(dx, dz);
    const fx = dx / L, fz = dz / L, rx = -fz, rz = fx;
    terrain.addOverlay({
      x: (A.x + B.x) / 2, z: (A.z + B.z) / 2, r: L / 2 + 1.5, kind: 'abs', surf: SURF.WOOD,
      fn: (x, z) => {
        const px = x - A.x, pz = z - A.z;
        const u = px * fx + pz * fz, v = px * rx + pz * rz;
        if (u < -0.05 || u > L + 0.05 || Math.abs(v) > w) return null;
        const t = clamp(u / L, 0, 1);
        return hA + (hB - hA) * t + (A.bank + (B.bank - A.bank) * t) * v;
      },
    });
    const bank = (A.bank + B.bank) / 2;
    const b = batch.get(A.x, A.z);
    const yaw = Math.atan2(fx, fz), pitch = Math.atan2(hB - hA, L);
    const planks = 6;
    for (let i = 0; i < planks; i++) {
      const u = (i + 0.5) * (L / planks);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(A.x + fx * u, hA + (hB - hA) * (u / L) - 0.035, A.z + fz * u),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch, yaw, -Math.atan(bank), 'YXZ')),
        new THREE.Vector3(1, 1, 1)
      );
      const g = new THREE.BoxGeometry(w * 2, 0.06, (L / planks) * 0.85);
      b.add(g, m, WOOD[(i + k) % 4]);
      g.dispose();
    }
    for (const sv of [-w + 0.1, w - 0.1]) {
      const yA = hA + A.bank * sv, yB = hB + B.bank * sv;
      b.tube([A.x + rx * sv, yA - 0.12, A.z + rz * sv], [B.x + rx * sv, yB - 0.12, B.z + rz * sv], 0.07, 0.07, 0x5a3e28, 4);
      const gx = A.x + rx * sv, gz = A.z + rz * sv;
      b.tube([gx, terrain.heightAt(gx, gz) - 0.3, gz], [gx, yA - 0.1, gz], 0.08, 0.08, 0x6a4a30, 5);
      // cross bracing
      if (k % 2 === 0) {
        const ox = A.x - rx * sv, oz = A.z - rz * sv;
        b.tube([gx, terrain.heightAt(gx, gz) + 0.2, gz], [ox, hA - A.bank * sv - 0.2, oz], 0.04, 0.04, 0x6a4a30, 4);
      }
    }
  }
}

// ------------------------------------------------------------------ signs
export function buildSign(ctx, s, offset, kind) {
  const { trail, terrain, batch } = ctx;
  if (s < 2 || s > trail.n - 2) return;
  const fr = frameAt(trail, s);
  const side = trail.k[Math.floor(s)] > 0 ? -1 : 1;
  const [x, z] = fr.toWorld(0, side * offset);
  const g = terrain.heightAt(x, z);
  const b = batch.get(x, z);
  b.tube([x, g - 0.2, z], [x, g + 1.5, z], 0.05, 0.05, 0x6a4a30, 5);
  const yaw = fr.p.a + Math.PI;
  if (kind === 'jump' || kind === 'drop') {
    // diamond warning board facing up-trail
    const geo = new THREE.BoxGeometry(0.5, 0.5, 0.04);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, g + 1.55, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, Math.PI / 4, 'YXZ')), new THREE.Vector3(1, 1, 1));
    b.add(geo, m, (c, n) => (Math.abs(n.z) > 0.5 || Math.abs(n.x) > 0.5 ? C(0xf2b83a) : C(0x2a2a2a)));
    geo.dispose();
    const g2 = new THREE.BoxGeometry(0.22, 0.08, 0.05);
    const m2 = new THREE.Matrix4().compose(new THREE.Vector3(x, g + 1.55, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, kind === 'jump' ? 0.5 : -0.5, 'YXZ')), new THREE.Vector3(1, 1, 1));
    b.add(g2, m2, 0x2a2a2a);
    g2.dispose();
  } else {
    // arrow board
    const dir = kind === 'left' ? 1 : -1;
    const geo = new THREE.BoxGeometry(0.7, 0.2, 0.05);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, g + 1.35, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(1, 1, 1));
    b.add(geo, m, 0x9c7048);
    geo.dispose();
    const [tx, tz] = [x + Math.cos(yaw) * 0.42 * dir, z - Math.sin(yaw) * 0.42 * dir];
    b.tri([tx, g + 1.5, tz], [tx, g + 1.2, tz], [x + Math.cos(yaw) * 0.62 * dir, g + 1.35, z - Math.sin(yaw) * 0.62 * dir], 0x9c7048);
  }
}

// Rope fence on the outside of tight corners
export function buildCornerFence(ctx, s0, s1, side) {
  const { trail, terrain, batch } = ctx;
  let prev = null;
  for (let s = s0; s <= s1; s += 2.4) {
    const fr = frameAt(trail, s);
    const [x, z] = fr.toWorld(0, side * (fr.p.hw + 1.1));
    const g = terrain.heightAt(x, z);
    const b = batch.get(x, z);
    b.tube([x, g - 0.2, z], [x, g + 0.9, z], 0.05, 0.045, 0x7a5434, 5);
    const top = [x, g + 0.82, z];
    if (prev) {
      // sagging rope in two segments
      const mid = [(prev[0] + top[0]) / 2, (prev[1] + top[1]) / 2 - 0.08, (prev[2] + top[2]) / 2];
      b.tube(prev, mid, 0.018, 0.018, 0xe8d8b0, 3);
      b.tube(mid, top, 0.018, 0.018, 0xe8d8b0, 3);
      // little trail-tape flag
      b.tri(mid, [mid[0], mid[1] - 0.18, mid[2]], [mid[0] + 0.12, mid[1] - 0.09, mid[2] + 0.05], (Math.floor(s) % 2) ? 0xe8503a : 0xf2f2f2);
    }
    prev = top;
  }
}

// --------------------------------------------------------------- canvas text
export function makeBannerTexture(text, sub, bg = '#2a3a2a', fg = '#f4ead8', accent = '#e8a03a') {
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 256;
  const g = cv.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 1024, 256);
  g.fillStyle = accent;
  g.fillRect(0, 0, 1024, 14);
  g.fillRect(0, 242, 1024, 14);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 104px "Trebuchet MS", "Segoe UI", sans-serif';
  g.fillText(text, 512, sub ? 112 : 128);
  if (sub) {
    g.font = '700 40px "Trebuchet MS", "Segoe UI", sans-serif';
    g.globalAlpha = 0.8;
    g.fillText(sub, 512, 196);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function checkerTexture() {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const g = cv.getContext('2d');
  for (let y = 0; y < 4; y++) for (let x = 0; x < 16; x++) {
    g.fillStyle = (x + y) % 2 ? '#1c1c1c' : '#f2f2f2';
    g.fillRect(x * 32, y * 32, 32, 32);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function bannerMesh(tex, w, h) {
  // two single-sided faces so the text reads correctly from both directions
  const m = patchShader(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }), { fog: true, fade: false, wind: null });
  const g = new THREE.Group();
  for (const side of [0, 1]) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h, 6, 2), m);
    mesh.rotation.y = side * Math.PI;
    mesh.position.z = side ? -0.012 : 0.012;
    mesh.castShadow = side === 0;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  return g;
}

// ----------------------------------------------------------- start & finish
export function buildStart(ctx) {
  const { trail, terrain, scene, batch, def } = ctx;
  const fr = frameAt(trail, 4);
  const hw = fr.p.hw;
  const b = batch.get(fr.p.x, fr.p.z);
  // wooden start deck
  const deckTop = trail.pointAt(2).h + 0.25;
  for (let i = 0; i < 10; i++) {
    const u = -4 + i * 0.5;
    const [x, z] = fr.toWorld(u, 0);
    b.box([x, deckTop - 0.04, z], [hw * 2 + 0.8, 0.08, 0.46], WOOD[i % 4], [0, fr.p.a, 0]);
  }
  // sloped run-off planks down to the dirt; steeper on steep starts so the
  // ramp always meets the trail bed
  let rampK = 0.32;
  for (let u = 4; u <= 9; u += 1) {
    const [x, z] = fr.toWorld(u, 0);
    rampK = Math.max(rampK, (deckTop - terrain.heightAt(x, z)) / (u - 0.6) + 0.03);
  }
  rampK = Math.min(rampK, 0.62);
  const rampPitch = Math.atan(rampK);
  for (let i = 0; i < 26; i++) {
    const u = 0.85 + i * 0.48;
    const y = deckTop - (u - 0.6) * rampK;
    const [x, z] = fr.toWorld(u, 0);
    if (y < terrain.heightAt(x, z) + 0.02) break;
    b.box([x, y - 0.04, z], [hw * 2 + 0.6, 0.07, 0.44], WOOD[(i + 2) % 4], [rampPitch, fr.p.a, 0, 'YXZ']);
  }
  terrain.addOverlay({
    x: fr.p.x, z: fr.p.z, r: 16, kind: 'abs', surf: SURF.WOOD,
    fn: (x, z) => {
      const [u, v] = fr.toLocal(x, z);
      if (u < -4.3 || u > 14 || Math.abs(v) > hw + 0.4) return null;
      // ramp off the deck; the overlay only wins while above the ground
      if (u > 0.6) return deckTop - (u - 0.6) * rampK;
      return deckTop;
    },
  });
  // arch
  const posts = [];
  for (const sv of [-hw - 0.9, hw + 0.9]) {
    const [x, z] = fr.toWorld(0, sv);
    const g = terrain.heightAt(x, z);
    b.tube([x, g - 0.3, z], [x, g + 3.6, z], 0.16, 0.13, 0x6a4a30, 6);
    posts.push([x, g + 3.6, z]);
    // lanterns
    b.ico([x, g + 3.1, z], 0.14, 0xffe0a0, 0);
  }
  b.tube(posts[0], posts[1], 0.12, 0.12, 0x5a3e28, 6);
  const tex = makeBannerTexture(def.name.toUpperCase(), ctx.biome.name.toUpperCase(), '#2f3f2c');
  const banner = bannerMesh(tex, 4.2, 1.05);
  banner.position.set((posts[0][0] + posts[1][0]) / 2, (posts[0][1] + posts[1][1]) / 2 - 0.62, (posts[0][2] + posts[1][2]) / 2);
  banner.rotation.y = fr.p.a + Math.PI;
  scene.add(banner);
  // flags on the posts
  ctx.flags.push(...posts.map((p, i) => ({ x: p[0], y: p[1] + 0.05, z: p[2], color: i ? 0xe8643a : 0xf2c23a, yaw: fr.p.a + Math.PI / 2 })));
  // start hut
  const [hx, hz] = fr.toWorld(-7, -hw - 4.5);
  buildCabin(ctx, hx, hz, fr.p.a + Math.PI / 2, 0.75);
}

export function buildFinish(ctx) {
  const { trail, terrain, scene, batch } = ctx;
  const sF = trail.L;
  const fr = frameAt(trail, sF);
  const hw = fr.p.hw;
  const posts = [];
  const b = batch.get(fr.p.x, fr.p.z);
  for (const sv of [-hw - 1.1, hw + 1.1]) {
    const [x, z] = fr.toWorld(0, sv);
    const g = terrain.heightAt(x, z);
    b.box([x, g + 2.0, z], [0.5, 4.4, 0.5], 0x2a2a2a, [0, fr.p.a, 0]);
    b.box([x, g + 0.2, z], [0.8, 0.4, 0.8], 0x5a5a5a, [0, fr.p.a, 0]);
    posts.push([x, g + 4.2, z]);
  }
  const tex = checkerTexture();
  const banner = bannerMesh(tex, Math.hypot(posts[1][0] - posts[0][0], posts[1][2] - posts[0][2]) + 0.5, 0.9);
  banner.position.set((posts[0][0] + posts[1][0]) / 2, (posts[0][1] + posts[1][1]) / 2 - 0.25, (posts[0][2] + posts[1][2]) / 2);
  banner.rotation.y = fr.p.a;
  scene.add(banner);
  const ftex = makeBannerTexture('FINISH', null, '#c8402a', '#fff6e0', '#f2c23a');
  const fb = bannerMesh(ftex, 3.2, 0.8);
  fb.position.copy(banner.position).add(new THREE.Vector3(0, 0.85, 0));
  fb.rotation.y = fr.p.a + Math.PI;
  scene.add(fb);
  // chute: hay bales and flags along both sides
  const rng = mulberry32(99);
  for (let s = sF - 30; s < sF + 22; s += 2.6) {
    for (const side of [-1, 1]) {
      const f2 = frameAt(trail, s);
      const [x, z] = f2.toWorld(0, side * (f2.p.hw + 1.4));
      const g = terrain.heightAt(x, z);
      const bb = batch.get(x, z);
      bb.box([x, g + 0.3, z], [0.7, 0.6, 1.4], 0xd8b860, [0, f2.p.a + rng.range(-0.08, 0.08), 0], { displace: jitterFn(0.03, s) });
      bb.box([x, g + 0.31, z], [0.72, 0.08, 1.42], 0xb89848, [0, f2.p.a, 0]);
      if (Math.floor(s) % 2 === 0) ctx.flags.push({ x, y: g + 1.6, z, color: rng.pick([0xe8643a, 0xf2c23a, 0x4a9fe8, 0x5cc46a]), yaw: f2.p.a, pole: true, ground: g });
    }
  }
  // spectators
  ctx.spectators.push(...spawnCrowd(ctx, sF - 26, sF + 6, rng));
  // pop-up tent
  const [tx, tz] = fr.toWorld(8, hw + 6);
  buildTent(ctx, tx, tz, fr.p.a, 0xe8643a);
  const [tx2, tz2] = fr.toWorld(12, -hw - 6.5);
  buildTent(ctx, tx2, tz2, fr.p.a + 0.3, 0x3a6fa8);
  ctx.finish = { s: sF, x: fr.p.x, z: fr.p.z, a: fr.p.a };
}

function buildTent(ctx, x, z, yaw, color) {
  const { terrain, batch } = ctx;
  const b = batch.get(x, z);
  const g = terrain.heightAt(x, z);
  const s = 1.5;
  const corners = [[-s, -s], [s, -s], [s, s], [-s, s]].map(([a, c]) => {
    const cx = x + Math.cos(yaw) * a + Math.sin(yaw) * c;
    const cz = z - Math.sin(yaw) * a + Math.cos(yaw) * c;
    return [cx, terrain.heightAt(cx, cz), cz];
  });
  for (const c of corners) b.tube([c[0], c[1], c[2]], [c[0], g + 2.2, c[2]], 0.04, 0.04, 0xcfcfcf, 4);
  const apex = [x, g + 3.0, z];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], c = corners[(i + 1) % 4];
    b.tri([a[0], g + 2.2, a[2]], apex, [c[0], g + 2.2, c[2]], i % 2 ? color : shade(color, 0.85));
    // valance
    b.quad([a[0], g + 2.2, a[2]], [c[0], g + 2.2, c[2]], [c[0], g + 1.95, c[2]], [a[0], g + 1.95, a[2]], 0xf2f2f2);
  }
  // table with drinks
  b.box([x, g + 0.75, z], [1.6, 0.06, 0.7], 0xe8e8e8, [0, yaw, 0]);
  b.tube([x - 0.6, g, z], [x - 0.6, g + 0.75, z], 0.03, 0.03, 0x888888, 4);
  b.tube([x + 0.6, g, z], [x + 0.6, g + 0.75, z], 0.03, 0.03, 0x888888, 4);
  for (let i = 0; i < 4; i++) b.tube([x - 0.4 + i * 0.25, g + 0.78, z], [x - 0.4 + i * 0.25, g + 0.95, z], 0.035, 0.035, [0x3a8ae8, 0xe8503a, 0x5cc46a, 0xf2c23a][i], 6);
}

// -------------------------------------------------------------- spectators
export function personGeo(seed, pose = 'cheer') {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  const shirt = rng.pick([0xe8643a, 0x3a6fa8, 0x5cc46a, 0xf2c23a, 0x8a3a6a, 0xf2f2f2, 0x2a2a2a, 0x46c0b4]);
  const pants = rng.pick([0x2f3a4a, 0x4a3a2a, 0x2a2a2a, 0x6a6a5a]);
  const skin = rng.pick([0xf0c8a0, 0xd8a078, 0xa8704a, 0x7a4a2a, 0xf2d0b0]);
  const hat = rng() < 0.5 ? rng.pick([0xe8643a, 0x2a2a2a, 0xf2f2f2, 0x3a6fa8]) : null;
  // legs
  b.tube([-0.11, 0, 0], [-0.1, 0.85, 0], 0.075, 0.09, pants, 6);
  b.tube([0.11, 0, 0], [0.1, 0.85, 0], 0.075, 0.09, pants, 6);
  b.box([-0.11, 0.04, 0.05], [0.12, 0.08, 0.26], 0x2a2a2a);
  b.box([0.11, 0.04, 0.05], [0.12, 0.08, 0.26], 0x2a2a2a);
  // torso
  b.tube([0, 0.82, 0], [0, 1.42, 0], 0.17, 0.2, shirt, 7, { sz: 0.7 });
  // arms (raised for cheer)
  const up = pose === 'cheer';
  for (const s of [-1, 1]) {
    const sh = [0.22 * s, 1.36, 0];
    const el = up ? [0.32 * s, 1.62, 0.05] : [0.3 * s, 1.08, 0.05];
    const ha = up ? [0.3 * s, 1.92, 0.08] : [0.26 * s, 0.86, 0.12];
    b.tube(sh, el, 0.06, 0.055, shirt, 5);
    b.tube(el, ha, 0.05, 0.045, skin, 5);
    b.ico(ha, 0.055, skin, 0);
  }
  b.tube([0, 1.42, 0], [0, 1.52, 0], 0.05, 0.05, skin, 5);
  b.ico([0, 1.64, 0], 0.13, skin, 1, [1, 1.1, 1]);
  b.sphere([0, 1.7, -0.02], 0.135, rng.pick([0x3a2a1a, 0x6a4a2a, 0x1a1a1a, 0xc8a060]), 7, 3, [1, 1, 1], { thetaLen: Math.PI * 0.55 });
  if (hat) {
    b.sphere([0, 1.73, 0], 0.14, hat, 7, 3, [1, 0.8, 1], { thetaLen: Math.PI / 2 });
    b.box([0, 1.73, 0.13], [0.2, 0.02, 0.14], hat);
  }
  if (pose === 'cheer' && rng() < 0.4) {
    // cowbell or small flag
    b.tri([0.3, 1.92, 0.08], [0.3, 2.3, 0.08], [0.6, 2.15, 0.08], rng.pick([0xe8643a, 0xf2c23a, 0x4a9fe8]));
  }
  return b.build();
}

function spawnCrowd(ctx, s0, s1, rng) {
  const { trail, terrain } = ctx;
  const out = [];
  for (let s = s0; s < s1; s += rng.range(1.1, 2.4)) {
    const side = rng() < 0.5 ? -1 : 1;
    const fr = frameAt(trail, s);
    const [x, z] = fr.toWorld(0, side * (fr.p.hw + rng.range(2.1, 3.4)));
    out.push({ x, y: terrain.heightAt(x, z), z, yaw: fr.p.a + (side > 0 ? -Math.PI / 2 : Math.PI / 2) + rng.range(-0.4, 0.4), seed: Math.floor(rng() * 9999), phase: rng() * 6.28 });
  }
  return out;
}

// --------------------------------------------------------------- buildings
export function buildCabin(ctx, x, z, yaw, scale = 1) {
  const { terrain, batch } = ctx;
  const g = terrain.heightAt(x, z);
  const b = batch.get(x, z);
  const W = 4.2 * scale, D = 3.4 * scale, H = 2.3 * scale;
  const rot = new THREE.Matrix4().makeRotationY(yaw);
  const local = new GeoBuilder(7);
  local.jitter = 0.05;
  // stone foundation
  local.box([0, 0.15, 0], [W + 0.3, 0.6, D + 0.3], 0x8a857c, null, { displace: jitterFn(0.05, 3) });
  // log walls
  const logs = Math.floor(H / 0.28);
  for (let i = 0; i < logs; i++) {
    const y = 0.5 + i * 0.28;
    const c = WOOD[i % 4];
    local.tube([-W / 2 - 0.25, y, D / 2], [W / 2 + 0.25, y, D / 2], 0.15, 0.15, c, 6);
    local.tube([-W / 2 - 0.25, y, -D / 2], [W / 2 + 0.25, y, -D / 2], 0.15, 0.15, c, 6);
    local.tube([W / 2, y + 0.14, -D / 2 - 0.25], [W / 2, y + 0.14, D / 2 + 0.25], 0.15, 0.15, shade(c, 0.95), 6);
    local.tube([-W / 2, y + 0.14, -D / 2 - 0.25], [-W / 2, y + 0.14, D / 2 + 0.25], 0.15, 0.15, shade(c, 0.95), 6);
  }
  const top = 0.5 + logs * 0.28;
  // gables
  local.tri([-W / 2, top, D / 2], [W / 2, top, D / 2], [0, top + 1.5 * scale, D / 2], 0x8a6240);
  local.tri([W / 2, top, -D / 2], [-W / 2, top, -D / 2], [0, top + 1.5 * scale, -D / 2], 0x8a6240);
  // roof with shingle rows
  const roofC = [0x5a4a42, 0x6a5248, 0x4a3e38];
  const rows = 6;
  for (const side of [-1, 1]) {
    for (let r = 0; r < rows; r++) {
      const t0 = r / rows, t1 = (r + 1) / rows;
      const x0 = side * (W / 2 + 0.45) * (1 - t0), x1 = side * (W / 2 + 0.45) * (1 - t1);
      const y0 = top - 0.25 + (1.5 * scale + 0.3) * t0, y1 = top - 0.25 + (1.5 * scale + 0.3) * t1;
      const a = [x0, y0, D / 2 + 0.5], bq = [x0, y0, -D / 2 - 0.5], c = [x1, y1 + 0.06, -D / 2 - 0.5], d = [x1, y1 + 0.06, D / 2 + 0.5];
      if (side > 0) local.quad(a, bq, c, d, roofC[r % 3]); else local.quad(bq, a, d, c, roofC[r % 3]);
      if (side > 0) local.quad(bq, a, [a[0], a[1] - 0.08, a[2]], [bq[0], bq[1] - 0.08, bq[2]], 0x3a302a);
    }
  }
  if (ctx.biome.id === 'frost') {
    for (const side of [-1, 1]) {
      const a = [side * (W / 2 + 0.45), top - 0.2, D / 2 + 0.5], bq = [side * (W / 2 + 0.45), top - 0.2, -D / 2 - 0.5];
      const c = [0, top + 1.5 * scale + 0.15, -D / 2 - 0.5], d = [0, top + 1.5 * scale + 0.15, D / 2 + 0.5];
      if (side > 0) local.quad(a, bq, c, d, 0xf4f6fa); else local.quad(bq, a, d, c, 0xf4f6fa);
    }
  }
  // chimney
  local.box([W * 0.28, top + 1.1, -D * 0.2], [0.5, 2.2, 0.5], 0x8a857c, null, { displace: jitterFn(0.04, 9) });
  // door + windows (window glow mesh is separate)
  local.box([0, 1.25, D / 2 + 0.17], [0.8, 1.5, 0.06], 0x5a3a24);
  local.ico([0.25, 1.25, D / 2 + 0.22], 0.04, 0xd8b040, 0);
  // porch
  local.box([0, 0.48, D / 2 + 0.9], [W * 0.8, 0.08, 1.2], 0x8a6240);
  for (const px of [-W * 0.38, W * 0.38]) local.tube([px, 0, D / 2 + 1.4], [px, top - 0.2, D / 2 + 1.4], 0.07, 0.07, 0x6a4a30, 5);
  local.quad([-W * 0.45, top - 0.1, D / 2 + 0.2], [W * 0.45, top - 0.1, D / 2 + 0.2], [W * 0.45, top - 0.5, D / 2 + 1.6], [-W * 0.45, top - 0.5, D / 2 + 1.6], 0x5a4a42);
  // woodpile
  for (let i = 0; i < 9; i++) {
    const row = Math.floor(i / 3), col = i % 3;
    local.tube([-W / 2 - 0.6, 0.15 + row * 0.24, -0.5 + col * 0.26], [-W / 2 - 0.6, 0.15 + row * 0.24, -0.5 + col * 0.26 + 0.01], 0.12, 0.12, 0, 6);
  }
  for (let i = 0; i < 9; i++) {
    const row = Math.floor(i / 3), col = i % 3;
    local.tube([-W / 2 - 1.0, 0.15 + row * 0.24, -0.5 + col * 0.26], [-W / 2 - 0.2, 0.15 + row * 0.24, -0.5 + col * 0.26], 0.11, 0.11, (c, n) => (Math.abs(n.x) > 0.8 ? C(0xd8b080) : C(0x6a4a30)), 6);
  }
  const m = new THREE.Matrix4().makeTranslation(x, g - 0.1, z).multiply(rot);
  b.merge(local, m);
  // glowing windows
  const glow = batch.get(x, z, 'glow');
  const wl = new GeoBuilder(3);
  wl.jitter = 0;
  for (const wx of [-W * 0.3, W * 0.3]) wl.box([wx, 1.45, D / 2 + 0.16], [0.7, 0.6, 0.05], 0xffc070);
  wl.box([W / 2 + 0.16, 1.45, 0], [0.05, 0.6, 0.8], 0xffc070);
  glow.merge(wl, m);
  // chimney smoke emitter
  const cp = new THREE.Vector3(W * 0.28, top + 2.3, -D * 0.2).applyMatrix4(m);
  ctx.smoke.push(cp);
  // cabins are solid
  ctx.colliders.push({ x, z, r: Math.max(W, D) * 0.62, h: 4, kind: 'building' });
}

// --------------------------------------------------------- checkpoint marker
export class Checkpoint {
  constructor(ctx, cp) {
    const { trail, terrain, scene } = ctx;
    this.s = cp.s;
    this.idx = cp.idx;
    const fr = frameAt(trail, cp.s);
    this.frame = fr;
    this.x = fr.p.x;
    this.z = fr.p.z;
    this.a = fr.p.a;
    this.h = trail.pointAt(cp.s).h;
    this.active = false;
    this.group = new THREE.Group();
    const side = cp.side;
    const [px, pz] = fr.toWorld(0, side * (fr.p.hw + 1.5));
    const g = terrain.heightAt(px, pz);
    const b = new GeoBuilder(cp.s);
    // stone cairn
    const rng = mulberry32(cp.s * 11);
    let y = 0;
    for (let i = 0; i < 5; i++) {
      const r = 0.45 - i * 0.07;
      b.ico([rng.range(-0.05, 0.05), y + r * 0.5, rng.range(-0.05, 0.05)], r, ctx.biome.palette.rock[i % 3], 0, [1, 0.62, 1], { displace: jitterFn(0.08, i + cp.s) });
      y += r * 0.85;
    }
    // pole
    b.tube([0, 0, 0], [0, 4.2, 0], 0.06, 0.045, 0x6a4a30, 6);
    b.ico([0, 4.25, 0], 0.08, 0xd8b040, 0);
    // lantern housing
    b.tube([0, 2.4, 0], [0.45, 2.4, 0], 0.025, 0.025, 0x3a3a3a, 4);
    b.box([0.45, 2.15, 0], [0.22, 0.04, 0.22], 0x2a2a2a);
    b.box([0.45, 2.45, 0], [0.24, 0.05, 0.24], 0x2a2a2a);
    for (const [ox, oz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) b.tube([0.45 + ox * 0.1, 2.15, oz * 0.1], [0.45 + ox * 0.1, 2.45, oz * 0.1], 0.012, 0.012, 0x2a2a2a, 3);
    const mesh = new THREE.Mesh(b.build(), stdMat({}));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    // lantern glow core
    this.lampMat = new THREE.MeshStandardMaterial({ color: 0x8a7a60, emissive: new THREE.Color(0xffb050), emissiveIntensity: 0.0, roughness: 0.4 });
    this.lamp = new THREE.Mesh(new THREE.IcosahedronGeometry(0.1, 1), this.lampMat);
    this.lamp.position.set(0.45, 2.3, 0);
    this.group.add(this.lamp);
    // pennant flag (wind-animated)
    const fg = new THREE.BufferGeometry();
    const fp = [], fc = [];
    const segs = 8;
    for (let i = 0; i < segs; i++) {
      const u0 = i / segs, u1 = (i + 1) / segs;
      const h0 = 0.55 * (1 - u0), h1 = 0.55 * (1 - u1);
      const x0 = u0 * 1.3, x1 = u1 * 1.3;
      fp.push(x0, -h0, 0, x1, -h1, 0, x1, h1, 0, x0, -h0, 0, x1, h1, 0, x0, h0, 0);
      for (let k = 0; k < 6; k++) fc.push(1, 1, 1);
    }
    fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    fg.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3));
    fg.computeVertexNormals();
    this.flagMat = stdMat({ color: 0x9a9a9a, side: THREE.DoubleSide, wind: 'flag', flat: true, vc: true, rough: 0.8, key: 'cp' + cp.s });
    this.flag = new THREE.Mesh(fg, this.flagMat);
    this.flag.position.set(0.05, 3.75, 0);
    this.flag.castShadow = true;
    this.group.add(this.flag);
    this.group.position.set(px, g - 0.05, pz);
    this.group.rotation.y = fr.p.a + (side > 0 ? 0 : Math.PI);
    scene.add(this.group);
    // trail-side cairns marking the line
    this.lampLight = null;
    this.flagColor = new THREE.Color(0xf2c23a);
    ctx.colliders.push({ x: px, z: pz, r: 0.5, h: 2, kind: 'cairn' });
  }
  activate() {
    if (this.active) return false;
    this.active = true;
    this.flagMat.color.set(0xffc43a);
    this.lampMat.emissiveIntensity = 6;
    return true;
  }
  reset() {
    this.active = false;
    this.flagMat.color.set(0x9a9a9a);
    this.lampMat.emissiveIntensity = 0;
  }
}

// ----------------------------------------------------------- hidden relic
export class Relic {
  constructor(ctx, pos) {
    const { terrain, scene } = ctx;
    this.x = pos.x;
    this.z = pos.z;
    this.y = terrain.heightAt(pos.x, pos.z);
    this.collected = false;
    this.group = new THREE.Group();
    const b = new GeoBuilder(5);
    // stone pedestal with moss
    b.jitter = 0.08;
    b.tube([0, -0.3, 0], [0, 0.55, 0], 0.5, 0.42, 0x8a857c, 7, { displace: jitterFn(0.05, 2) });
    b.tube([0, 0.5, 0], [0, 0.65, 0], 0.5, 0.5, 0x7a756c, 7);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * 6.28;
      b.ico([Math.cos(a) * 0.75, 0.05, Math.sin(a) * 0.75], 0.18, 0x6a8a3a, 0, [1, 0.5, 1]);
    }
    const ped = new THREE.Mesh(b.build(), stdMat({}));
    ped.castShadow = true;
    ped.receiveShadow = true;
    this.group.add(ped);
    // golden pinecone idol
    const ib = new GeoBuilder(9);
    ib.jitter = 0.04;
    for (let r = 0; r < 6; r++) {
      const y = r * 0.11;
      const rad = Math.sin(((r + 0.5) / 6) * Math.PI) * 0.2 + 0.04;
      const n = 7;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r * 0.45;
        ib.ico([Math.cos(a) * rad, y, Math.sin(a) * rad], 0.075, 0xf2c24a, 0, [1, 0.7, 1], { rot: [0.5, a, 0] });
      }
    }
    ib.ico([0, 0.68, 0], 0.05, 0xf2c24a, 0);
    this.idolMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.9, roughness: 0.25, emissive: new THREE.Color(0x8a5a10), emissiveIntensity: 0.6, flatShading: true });
    this.idol = new THREE.Mesh(ib.build(), this.idolMat);
    this.idol.position.y = 0.95;
    this.idol.castShadow = true;
    this.group.add(this.idol);
    // light beam
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beamGeo = new THREE.CylinderGeometry(0.25, 0.6, 26, 12, 1, true);
    beamGeo.translate(0, 13, 0);
    this.beam = new THREE.Mesh(beamGeo, beamMat);
    this.group.add(this.beam);
    this.group.position.set(this.x, this.y, this.z);
    scene.add(this.group);
  }
  update(t) {
    if (this.collected) {
      this.group.scale.multiplyScalar(0.9);
      if (this.group.scale.x < 0.02) this.group.visible = false;
      return;
    }
    this.idol.rotation.y = t * 1.6;
    this.idol.position.y = 0.95 + Math.sin(t * 2.2) * 0.08;
    this.beam.material.opacity = 0.14 + Math.sin(t * 3) * 0.04;
  }
  reset() {
    this.collected = false;
    this.group.visible = true;
    this.group.scale.setScalar(1);
  }
}

// Waving flags on poles (instanced flag geometry with wind)
export function buildFlags(ctx) {
  const { scene, batch } = ctx;
  const list = ctx.flags;
  if (!list.length) return;
  const fg = new THREE.BufferGeometry();
  const fp = [];
  const segs = 6;
  for (let i = 0; i < segs; i++) {
    const u0 = (i / segs) * 0.9, u1 = ((i + 1) / segs) * 0.9;
    fp.push(u0, -0.28, 0, u1, -0.28, 0, u1, 0.28, 0, u0, -0.28, 0, u1, 0.28, 0, u0, 0.28, 0);
  }
  fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
  fg.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(fp.length).fill(1), 3));
  fg.computeVertexNormals();
  const mat = stdMat({ side: THREE.DoubleSide, wind: 'flag', rough: 0.85 });
  const im = new THREE.InstancedMesh(fg, mat, list.length);
  const m = new THREE.Matrix4();
  const col = new THREE.Color();
  list.forEach((f, i) => {
    m.compose(new THREE.Vector3(f.x, f.y, f.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, f.yaw, 0)), new THREE.Vector3(1, 1, 1));
    im.setMatrixAt(i, m);
    im.setColorAt(i, col.set(f.color));
    if (f.pole) batch.get(f.x, f.z).tube([f.x, f.ground - 0.2, f.z], [f.x, f.y + 0.3, f.z], 0.03, 0.03, 0xdadada, 4);
  });
  im.castShadow = true;
  im.computeBoundingSphere();
  scene.add(im);
}
