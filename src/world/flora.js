// Procedural vegetation & natural props, built as faceted geometry with
// per-face color variation. Each generator returns { lod0, lod1? } geometries
// with origin at the base (y=0 at ground).
import * as THREE from 'three';
import { GeoBuilder, jitterFn, shade, mixc } from '../render/geo.js';
import { mulberry32 } from '../core/math.js';

const C = (h) => new THREE.Color(h);

function canopyColorFn(dark, light, opts = {}) {
  const d = C(dark), l = C(light);
  const snow = opts.snow ? C(0xf2f5fb) : null;
  const H = opts.height || 10;
  return (c, n) => {
    const up = THREE.MathUtils.clamp(n.y * 0.55 + 0.45, 0, 1);
    const hk = THREE.MathUtils.clamp(c.y / H, 0, 1);
    const col = d.clone().lerp(l, up * 0.85 + hk * 0.15);
    col.multiplyScalar(0.82 + hk * 0.3);
    // side facing the (typical) sun gets a warm lift
    if (n.x * 0.5 + n.z * 0.4 > 0.35) col.lerp(C(opts.warm || 0xd8d070), 0.08);
    if (snow && n.y > 0.32) col.lerp(snow, THREE.MathUtils.smoothstep(n.y, 0.32, 0.7) * 0.92);
    return col;
  };
}

function barkFn(base, opts = {}) {
  const b = C(base);
  return (c, n) => {
    const k = 0.75 + THREE.MathUtils.clamp(c.y * 0.12, 0, 0.35);
    const col = b.clone().multiplyScalar(k);
    if (opts.moss && n.y > -0.2 && c.y < 1.2 && n.x > 0.2) col.lerp(C(opts.moss), 0.5);
    return col;
  };
}

// ---------------------------------------------------------------- conifers
export function pineTree(seed, o = {}) {
  const build = (detail) => {
    const rng = mulberry32(seed);
    const b = new GeoBuilder(seed);
    b.jitter = 0.07;
    const H = rng.range(9, 12);
    const tiers = detail ? Math.floor(rng.range(6, 8)) : 3;
    const sides = detail ? 8 : 6;
    const narrow = o.narrow || 1;
    b.tube([0, -0.4, 0], [0, H * 0.7, 0], 0.3, 0.07, barkFn(o.bark || 0x5a3e2a), detail ? 7 : 5);
    if (detail) {
      for (let r = 0; r < 4; r++) {
        const a = (r / 4) * Math.PI * 2 + rng() * 0.6;
        b.tube([0, 0.35, 0], [Math.cos(a) * 0.75, -0.15, Math.sin(a) * 0.75], 0.13, 0.05, shade(o.bark || 0x5a3e2a, 0.8), 4);
      }
    }
    const colFn = canopyColorFn(o.dark || 0x1f4a2c, o.light || 0x4f7f3c, { snow: o.snow, height: H, warm: 0xa8c060 });
    for (let t = 0; t < tiers; t++) {
      const f = t / tiers;
      const y0 = H * (0.16 + 0.74 * f);
      const rad = ((1 - f) * 2.5 + 0.45) * narrow * rng.range(0.9, 1.1);
      const th = (detail ? 2.3 : 3.6) - f * 0.8;
      const g = new THREE.ConeGeometry(rad, th, sides, detail ? 2 : 1, false);
      const droop = 0.35 + rng() * 0.25;
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(rng.range(-0.08, 0.08), y0 + th / 2, rng.range(-0.08, 0.08)),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.range(-0.06, 0.06), rng() * 6.28, rng.range(-0.06, 0.06))),
        new THREE.Vector3(1, 1, 1)
      );
      b.add(g, m, colFn, {
        displace: (v) => {
          if (v.y < -th / 2 + 0.01) {
            const r = Math.hypot(v.x, v.z);
            v.y -= droop * (r / rad);
            const s = 1 + (Math.sin(Math.atan2(v.z, v.x) * 3 + seed) * 0.12);
            v.x *= s;
            v.z *= s;
          }
          jitterFn(0.12, seed + t)(v);
        },
      });
      g.dispose();
    }
    return b.build();
  };
  return { lod0: build(true), lod1: build(false) };
}

// --------------------------------------------------------------- broadleaf
export function broadleafTree(seed, o = {}) {
  const build = (detail) => {
    const rng = mulberry32(seed);
    const b = new GeoBuilder(seed);
    b.jitter = 0.08;
    const H = rng.range(6.5, 9) * (o.scale || 1);
    const bark = o.bark || 0x5c4430;
    const trunkTop = [rng.range(-0.3, 0.3), H * 0.52, rng.range(-0.3, 0.3)];
    b.tube([0, -0.4, 0], trunkTop, 0.42 * (o.trunk || 1), 0.24 * (o.trunk || 1), barkFn(bark, { moss: o.moss }), detail ? 8 : 5);
    const blobs = [];
    const nb = detail ? Math.floor(rng.range(3, 5)) : 2;
    for (let i = 0; i < nb; i++) {
      const a = (i / nb) * Math.PI * 2 + rng() * 0.8;
      const len = rng.range(1.6, 2.6);
      const end = [trunkTop[0] + Math.cos(a) * len, trunkTop[1] + rng.range(0.9, 2.0), trunkTop[2] + Math.sin(a) * len];
      b.tube(trunkTop, end, 0.2, 0.08, barkFn(bark), detail ? 5 : 4);
      blobs.push(end);
    }
    blobs.push([trunkTop[0], trunkTop[1] + 2.4, trunkTop[2]]);
    const pal = o.leaves || [0x3f6a2a, 0x6a9a3a];
    const colFn = canopyColorFn(pal[0], pal[1], { height: H + 3, warm: o.warm || 0xe0c060 });
    const count = detail ? 11 : 5;
    for (let i = 0; i < count; i++) {
      const base = blobs[i % blobs.length];
      const r = rng.range(1.3, 2.1) * (o.scale || 1) * (detail ? 1 : 1.3);
      const c = [base[0] + rng.range(-1.2, 1.2), base[1] + rng.range(-0.5, 1.0), base[2] + rng.range(-1.2, 1.2)];
      b.ico(c, r, colFn, detail ? 1 : 0, [1, rng.range(0.72, 0.9), 1], { displace: jitterFn(0.28 * r, seed + i) });
    }
    if (detail && o.fruit) {
      for (let i = 0; i < 8; i++) {
        const base = blobs[i % blobs.length];
        b.ico([base[0] + rng.range(-1.6, 1.6), base[1] + rng.range(-0.4, 0.9), base[2] + rng.range(-1.6, 1.6)], 0.09, o.fruit, 0);
      }
    }
    return b.build();
  };
  return { lod0: build(true), lod1: build(false) };
}

export function birchTree(seed, o = {}) {
  const build = (detail) => {
    const rng = mulberry32(seed);
    const b = new GeoBuilder(seed);
    b.jitter = 0.06;
    const H = rng.range(8, 11);
    const lean = [rng.range(-0.5, 0.5), 0, rng.range(-0.5, 0.5)];
    const segs = detail ? 6 : 2;
    let prev = [0, -0.3, 0];
    for (let s = 1; s <= segs; s++) {
      const f = s / segs;
      const p = [lean[0] * f * f, H * 0.78 * f, lean[2] * f * f];
      const mark = detail && rng() < 0.55;
      b.tube(prev, p, 0.2 - f * 0.1 + 0.03, 0.2 - f * 0.12, mark ? 0x3a3530 : rng() < 0.5 ? 0xe8e4da : 0xd8d2c6, detail ? 7 : 5);
      prev = p;
    }
    const top = prev;
    const pal = o.leaves || [0x6f9a3a, 0xb8c85a];
    const colFn = canopyColorFn(pal[0], pal[1], { height: H + 2 });
    const count = detail ? 9 : 4;
    for (let i = 0; i < count; i++) {
      const y = H * rng.range(0.45, 0.95);
      const a = rng() * Math.PI * 2;
      const r = rng.range(0.5, 1.4);
      const c = [top[0] * (y / H) + Math.cos(a) * r, y, top[2] * (y / H) + Math.sin(a) * r];
      if (detail && i < 5) b.tube([top[0] * (y / H) * 0.9, y - 0.8, top[2] * (y / H) * 0.9], c, 0.06, 0.03, 0xd8d2c6, 4);
      b.ico(c, rng.range(0.8, 1.3), colFn, detail ? 1 : 0, [0.85, 1.15, 0.85], { displace: jitterFn(0.25, seed + i) });
    }
    return b.build();
  };
  return { lod0: build(true), lod1: build(false) };
}

export function deadTree(seed, o = {}) {
  const build = (detail) => {
    const rng = mulberry32(seed);
    const b = new GeoBuilder(seed);
    const H = rng.range(6, 9);
    const col = o.color || 0x7d7468;
    b.tube([0, -0.3, 0], [rng.range(-0.3, 0.3), H, rng.range(-0.3, 0.3)], 0.32, 0.06, barkFn(col), detail ? 7 : 5);
    const nb = detail ? 6 : 3;
    for (let i = 0; i < nb; i++) {
      const y = H * rng.range(0.35, 0.85);
      const a = rng() * Math.PI * 2;
      const len = rng.range(1, 2.4) * (1 - y / H + 0.4);
      const st = [0, y, 0];
      const en = [Math.cos(a) * len, y + rng.range(0.3, 1.2), Math.sin(a) * len];
      b.tube(st, en, 0.1, 0.03, shade(col, 0.9), 4);
      if (detail && rng() < 0.6) b.tube(en, [en[0] * 1.3 + rng.range(-0.4, 0.4), en[1] + 0.7, en[2] * 1.3], 0.04, 0.015, shade(col, 0.95), 3);
    }
    return b.build();
  };
  return { lod0: build(true), lod1: build(false) };
}

export function juniper(seed, o = {}) {
  const build = (detail) => {
    const rng = mulberry32(seed);
    const b = new GeoBuilder(seed);
    b.jitter = 0.08;
    const bark = 0x6a4a36;
    let p = [0, -0.3, 0];
    const segs = detail ? 4 : 2;
    for (let s = 0; s < segs; s++) {
      const np = [p[0] + rng.range(-0.5, 0.5), p[1] + rng.range(0.7, 1.1), p[2] + rng.range(-0.5, 0.5)];
      b.tube(p, np, 0.3 - s * 0.05, 0.25 - s * 0.05, barkFn(bark), detail ? 6 : 4);
      p = np;
    }
    const colFn = canopyColorFn(0x3d5a3a, 0x7d9a62, { height: 5 });
    const count = detail ? 9 : 4;
    for (let i = 0; i < count; i++) {
      const c = [p[0] + rng.range(-1.6, 1.6), p[1] + rng.range(-0.6, 1.2), p[2] + rng.range(-1.6, 1.6)];
      b.ico(c, rng.range(0.9, 1.5), colFn, detail ? 1 : 0, [1.2, 0.7, 1.2], { displace: jitterFn(0.3, seed + i) });
    }
    if (detail) for (let i = 0; i < 10; i++) b.ico([p[0] + rng.range(-1.8, 1.8), p[1] + rng.range(-0.4, 1.3), p[2] + rng.range(-1.8, 1.8)], 0.07, 0x5a6aa0, 0);
    return b.build();
  };
  return { lod0: build(true), lod1: build(false) };
}

export function cactus(seed) {
  const build = (detail) => {
    const rng = mulberry32(seed);
    const b = new GeoBuilder(seed);
    b.jitter = 0.05;
    const H = rng.range(3.2, 5.2);
    const green = 0x5a8a4a;
    const ribs = detail ? 12 : 8;
    const ribDisp = (v) => {
      const a = Math.atan2(v.z, v.x);
      const k = 1 + Math.cos(a * ribs * 0.5) * 0.09;
      v.x *= k;
      v.z *= k;
    };
    const colFn = (c, n) => C(green).multiplyScalar(0.72 + Math.max(0, n.y) * 0.25 + (n.x > 0.3 ? 0.12 : 0));
    const col = new THREE.CylinderGeometry(0.34, 0.4, H, ribs, detail ? 4 : 1);
    b.add(col, new THREE.Matrix4().makeTranslation(0, H / 2 - 0.1, 0), colFn, { displace: ribDisp });
    const top = new THREE.SphereGeometry(0.34, ribs, 4, 0, Math.PI * 2, 0, Math.PI / 2);
    b.add(top, new THREE.Matrix4().makeTranslation(0, H - 0.1, 0), colFn, { displace: ribDisp });
    const arms = Math.floor(rng.range(1, 3.9));
    for (let i = 0; i < arms; i++) {
      const a = rng() * Math.PI * 2;
      const y = H * rng.range(0.35, 0.6);
      const out = rng.range(0.7, 1.0);
      const up = rng.range(0.9, 1.6);
      const dx = Math.cos(a), dz = Math.sin(a);
      b.tube([0, y, 0], [dx * out, y + 0.15, dz * out], 0.22, 0.22, colFn, ribs);
      b.tube([dx * out, y, dz * out], [dx * out, y + up, dz * out], 0.23, 0.22, colFn, ribs);
      b.sphere([dx * out, y + up, dz * out], 0.22, colFn, ribs, 3, [1, 1, 1], { thetaLen: Math.PI / 2 });
      if (detail && rng() < 0.6) b.ico([dx * out, y + up + 0.2, dz * out], 0.09, 0xf2d27a, 0);
    }
    if (detail) for (let i = 0; i < 3; i++) b.ico([rng.range(-0.15, 0.15), H + 0.15, rng.range(-0.15, 0.15)], 0.08, rng() < 0.5 ? 0xf28a8a : 0xf2e2a0, 0);
    col.dispose();
    top.dispose();
    return b.build();
  };
  return { lod0: build(true), lod1: build(false) };
}

export function pricklyPear(seed) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  const pads = 6;
  let pts = [[0, 0.25, 0]];
  for (let i = 0; i < pads; i++) {
    const base = pts[Math.floor(rng() * pts.length)];
    const a = rng() * Math.PI * 2;
    const c = [base[0] + Math.cos(a) * 0.25, base[1] + rng.range(0.15, 0.35), base[2] + Math.sin(a) * 0.25];
    b.ico(c, 0.24, (cc, n) => C(0x6a9a52).multiplyScalar(0.8 + Math.abs(n.y) * 0.2), 1, [1, 1.2, 0.32], { rot: [0, a, rng.range(-0.4, 0.4)] });
    if (rng() < 0.5) b.ico([c[0], c[1] + 0.28, c[2]], 0.06, 0xd8406a, 0);
    pts.push(c);
  }
  return { lod0: b.build() };
}

// ------------------------------------------------------------- understory
export function bush(seed, o = {}) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  b.jitter = 0.09;
  const pal = o.leaves || [0x3f6a2a, 0x7a9f42];
  const colFn = canopyColorFn(pal[0], pal[1], { height: 1.5 });
  const n = Math.floor(rng.range(4, 7));
  for (let i = 0; i < n; i++) {
    const r = rng.range(0.45, 0.8) * (o.scale || 1);
    b.ico([rng.range(-0.6, 0.6), r * 0.75, rng.range(-0.6, 0.6)], r, colFn, 1, [1, 0.8, 1], { displace: jitterFn(0.18, seed + i) });
  }
  if (o.berries) for (let i = 0; i < 9; i++) b.ico([rng.range(-0.8, 0.8), rng.range(0.4, 1.1), rng.range(-0.8, 0.8)], 0.06, o.berries, 0);
  return { lod0: b.build() };
}

export function fern(seed, o = {}) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  b.jitter = 0.1;
  const fronds = Math.floor(rng.range(7, 10));
  const green = C(o.color || 0x4f8a34);
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + rng() * 0.4;
    const len = rng.range(0.7, 1.15);
    const dx = Math.cos(a), dz = Math.sin(a);
    const px = -dz, pz = dx;
    const segs = 4;
    let prev = [0, 0.05, 0];
    for (let s = 1; s <= segs; s++) {
      const f = s / segs;
      const p = [dx * len * f, 0.05 + Math.sin(f * 2.4) * 0.5 * len - f * f * 0.25, dz * len * f];
      const w = 0.16 * Math.sin(f * Math.PI) + 0.03;
      const col = green.clone().multiplyScalar(0.75 + f * 0.35);
      const l = [p[0] + px * w, p[1], p[2] + pz * w];
      const r = [p[0] - px * w, p[1], p[2] - pz * w];
      b.tri(prev, l, p, col);
      b.tri(prev, p, r, shade(col, 0.9));
      prev = p;
    }
  }
  return { lod0: b.build() };
}

export function grassTuft(seed, o = {}) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  b.jitter = 0.12;
  const blades = Math.floor(rng.range(5, 8));
  const base = C(o.base || 0x4f6f2a), tip = C(o.tip || 0xa8b85a);
  for (let i = 0; i < blades; i++) {
    const a = rng() * Math.PI * 2;
    const h = rng.range(0.28, 0.6) * (o.height || 1);
    const w = rng.range(0.035, 0.06);
    const ox = rng.range(-0.15, 0.15), oz = rng.range(-0.15, 0.15);
    const lean = rng.range(0.05, 0.25);
    const dx = Math.cos(a), dz = Math.sin(a);
    const px = -dz * w, pz = dx * w;
    const mid = [ox + dx * lean * 0.4, h * 0.55, oz + dz * lean * 0.4];
    const top = [ox + dx * lean, h, oz + dz * lean];
    b.quad([ox - px, 0, oz - pz], [ox + px, 0, oz + pz], [mid[0] + px * 0.7, mid[1], mid[2] + pz * 0.7], [mid[0] - px * 0.7, mid[1], mid[2] - pz * 0.7], base.clone().lerp(tip, 0.3));
    b.tri([mid[0] - px * 0.7, mid[1], mid[2] - pz * 0.7], [mid[0] + px * 0.7, mid[1], mid[2] + pz * 0.7], top, tip);
  }
  return { lod0: b.build() };
}

export function flowers(seed, o = {}) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  b.jitter = 0.05;
  const colors = o.colors || [0xf2f2f2, 0xf2d24a, 0xb07ad8, 0xe8604a, 0x6a9ae8];
  const petal = C(rng.pick(colors));
  const n = Math.floor(rng.range(3, 6));
  for (let i = 0; i < n; i++) {
    const x = rng.range(-0.25, 0.25), z = rng.range(-0.25, 0.25);
    const h = rng.range(0.2, 0.45);
    b.tube([x, 0, z], [x + rng.range(-0.04, 0.04), h, z + rng.range(-0.04, 0.04)], 0.012, 0.008, 0x4f7a2a, 3);
    const np = 5;
    const r = rng.range(0.05, 0.08);
    for (let p = 0; p < np; p++) {
      const a = (p / np) * Math.PI * 2;
      const a2 = a + Math.PI / np;
      b.tri([x, h, z], [x + Math.cos(a) * r, h + 0.01, z + Math.sin(a) * r], [x + Math.cos(a2) * r * 1.2, h + 0.02, z + Math.sin(a2) * r * 1.2], petal);
      b.tri([x, h, z], [x + Math.cos(a2) * r * 1.2, h + 0.02, z + Math.sin(a2) * r * 1.2], [x + Math.cos(a + (Math.PI * 2) / np) * r, h + 0.01, z + Math.sin(a + (Math.PI * 2) / np) * r], shade(petal, 0.92));
    }
    b.ico([x, h + 0.015, z], 0.018, 0xf2c23a, 0);
    // leaves
    b.tri([x, 0.02, z], [x + 0.12, 0.08, z + 0.03], [x + 0.03, 0.12, z], 0x5a8a34);
    b.tri([x, 0.02, z], [x - 0.1, 0.07, z - 0.05], [x - 0.02, 0.1, z], 0x4f7f2f);
  }
  return { lod0: b.build() };
}

export function mushrooms(seed) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  const n = Math.floor(rng.range(2, 5));
  const red = rng() < 0.5;
  for (let i = 0; i < n; i++) {
    const x = rng.range(-0.2, 0.2), z = rng.range(-0.2, 0.2);
    const h = rng.range(0.08, 0.22);
    b.tube([x, 0, z], [x, h, z], 0.025, 0.02, 0xf0e8d8, 5);
    const capC = red ? 0xd8382a : rng.pick([0x8a5a3a, 0xb07a4a, 0xc8a070]);
    b.sphere([x, h, z], h * 0.45 + 0.03, capC, 7, 3, [1, 0.6, 1], { thetaLen: Math.PI / 2 });
    if (red) for (let d = 0; d < 4; d++) {
      const a = rng() * Math.PI * 2, rr = (h * 0.45 + 0.03) * 0.6;
      b.ico([x + Math.cos(a) * rr, h + (h * 0.45 + 0.03) * 0.42, z + Math.sin(a) * rr], 0.012, 0xffffff, 0);
    }
  }
  return { lod0: b.build() };
}

// -------------------------------------------------------------- rocks etc
export function rock(seed, o = {}) {
  const build = (detail) => {
    const rng = mulberry32(seed);
    const b = new GeoBuilder(seed);
    b.jitter = 0.07;
    const cols = o.colors || [0x8d8a84, 0x7a7872, 0xa19d95];
    const base = C(rng.pick(cols));
    const top = o.top ? C(o.top) : null;
    const strata = o.strata;
    const colFn = (c, n) => {
      let col = base.clone().multiplyScalar(0.8 + Math.max(0, n.y) * 0.25);
      if (strata) col.lerp(C(cols[(Math.floor(c.y * 3.2 + 10) % cols.length)]), 0.5);
      if (top && n.y > 0.55) col.lerp(top, THREE.MathUtils.smoothstep(n.y, 0.55, 0.85) * 0.9);
      if (n.y < -0.2) col.multiplyScalar(0.7);
      return col;
    };
    const sx = rng.range(0.8, 1.4), sy = rng.range(0.5, 0.9), sz = rng.range(0.8, 1.3);
    b.ico([0, sy * 0.35, 0], 1, colFn, detail ? 1 : 0, [sx, sy, sz], {
      displace: (v) => {
        jitterFn(0.32, seed)(v);
        if (v.y < -0.4) v.y = -0.4 - (v.y + 0.4) * 0.2;
      },
      rot: [0, rng() * 6.28, 0],
    });
    if (detail && rng() < 0.5) {
      b.ico([rng.range(-0.8, 0.8) * sx, 0.1, rng.range(-0.8, 0.8) * sz], rng.range(0.3, 0.5), colFn, 0, [1, 0.7, 1], { displace: jitterFn(0.15, seed + 3) });
    }
    return b.build();
  };
  return { lod0: build(true), lod1: build(false) };
}

export function hoodoo(seed, o = {}) {
  const build = (detail) => {
    const rng = mulberry32(seed);
    const b = new GeoBuilder(seed);
    b.jitter = 0.05;
    const cols = o.colors || [0xc8734a, 0xb05a3c, 0xe0a070, 0x93452f];
    const H = rng.range(6, 13);
    const segs = detail ? Math.floor(H / 1.4) : 3;
    let r = rng.range(1.4, 2.1);
    for (let s = 0; s < segs; s++) {
      const y0 = (s / segs) * H, y1 = ((s + 1) / segs) * H;
      const r1 = r * rng.range(0.78, 1.05);
      const col = cols[(s + Math.floor(seed)) % cols.length];
      const g = new THREE.CylinderGeometry(r1, r, y1 - y0 + 0.05, detail ? 8 : 6, 1);
      b.add(g, new THREE.Matrix4().makeTranslation(rng.range(-0.1, 0.1), (y0 + y1) / 2, rng.range(-0.1, 0.1)), (c, n) => C(col).multiplyScalar(0.78 + Math.max(0, n.y) * 0.3 + n.x * 0.06), { displace: jitterFn(0.22, seed + s) });
      g.dispose();
      r = Math.max(0.5, r1);
    }
    // cap rock
    b.ico([0, H + 0.4, 0], r * 1.7, (c, n) => C(0x8a6a5a).multiplyScalar(0.8 + Math.max(0, n.y) * 0.3), detail ? 1 : 0, [1, 0.45, 1], { displace: jitterFn(0.3, seed) });
    return b.build();
  };
  return { lod0: build(true), lod1: build(false) };
}

export function fallenLog(seed, o = {}) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  const len = o.len || rng.range(3, 5);
  const r = o.r || rng.range(0.22, 0.32);
  const bark = C(o.bark || 0x5a4030);
  const ringC = C(0xc8a070);
  const g = new THREE.CylinderGeometry(r, r * 1.05, len, 8, 3);
  g.rotateZ(Math.PI / 2);
  b.add(g, new THREE.Matrix4().makeTranslation(0, r * 0.85, 0), (c, n) => {
    if (Math.abs(n.x) > 0.9) return ringC.clone().multiplyScalar(0.9 + Math.random() * 0.1);
    const col = bark.clone().multiplyScalar(0.75 + Math.max(0, n.y) * 0.3);
    if (o.moss && n.y > 0.5) col.lerp(C(o.moss), 0.6);
    if (o.snow && n.y > 0.4) col.lerp(C(0xf2f5fb), 0.9);
    return col;
  }, { displace: jitterFn(0.05, seed) });
  g.dispose();
  // stub branches
  for (let i = 0; i < 3; i++) {
    const x = rng.range(-len * 0.4, len * 0.4);
    const a = rng() * Math.PI * 2;
    b.tube([x, r, 0], [x + rng.range(-0.2, 0.2), r + Math.sin(a) * 0.5, Math.cos(a) * 0.5], 0.05, 0.02, bark, 4);
  }
  return { lod0: b.build() };
}

export function stump(seed, o = {}) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  const r = rng.range(0.3, 0.5);
  const h = rng.range(0.3, 0.6);
  const g = new THREE.CylinderGeometry(r, r * 1.25, h, 8, 1);
  b.add(g, new THREE.Matrix4().makeTranslation(0, h / 2 - 0.05, 0), (c, n) => (n.y > 0.9 ? C(0xc8a070) : C(o.bark || 0x5a4030).multiplyScalar(0.8 + n.x * 0.1)), { displace: jitterFn(0.06, seed) });
  g.dispose();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rng() * 0.5;
    b.tube([0, 0.1, 0], [Math.cos(a) * (r + 0.4), -0.1, Math.sin(a) * (r + 0.4)], 0.1, 0.04, o.bark || 0x5a4030, 4);
  }
  return { lod0: b.build() };
}

// Small pebbles scattered along the trail
export function pebbles(seed, o = {}) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  const cols = o.colors || [0x8d8a84, 0x7a7872, 0xa19d95];
  for (let i = 0; i < 6; i++) {
    const r = rng.range(0.04, 0.11);
    b.ico([rng.range(-0.5, 0.5), r * 0.3, rng.range(-0.5, 0.5)], r, rng.pick(cols), 0, [1, 0.6, 1], { displace: jitterFn(r * 0.5, seed + i) });
  }
  return { lod0: b.build() };
}

// Dry tumbleweed-ish shrub for canyon
export function dryShrub(seed) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder(seed);
  for (let i = 0; i < 14; i++) {
    const a = rng() * Math.PI * 2;
    const el = rng.range(0.2, 1.2);
    const l = rng.range(0.4, 0.8);
    b.tube([0, 0, 0], [Math.cos(a) * Math.cos(el) * l, Math.sin(el) * l, Math.sin(a) * Math.cos(el) * l], 0.025, 0.01, rng() < 0.5 ? 0x9a7a52 : 0x7a8a52, 3);
  }
  for (let i = 0; i < 5; i++) b.ico([rng.range(-0.4, 0.4), rng.range(0.2, 0.6), rng.range(-0.4, 0.4)], 0.18, 0x8a9a5a, 0, [1, 0.8, 1], { displace: jitterFn(0.08, seed + i) });
  return { lod0: b.build() };
}
