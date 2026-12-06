// Landscape base height + procedural trail design (path, profile, features).
import { Noise, mulberry32, clamp, lerp, smoothstep } from '../core/math.js';

const DEG = Math.PI / 180;

export class Landscape {
  constructor(def, biome) {
    this.G = def.grade;
    this.style = biome.id;
    this.n = new Noise(def.seed * 13 + 7);
    this.n2 = new Noise(def.seed * 31 + 11);
    this.zEnd = 1e9;
    this.xMid = 0;
  }
  // Base terrain height (before trail shaping).
  h(x, z) {
    const n = this.n;
    const zc = z < this.zEnd ? z : this.zEnd + (z - this.zEnd) * 0.15;
    let h = -this.G * zc;
    const dx = x - this.xMid;
    h += 24 * n.fbm(x * 0.0024 + 3.1, z * 0.0024 - 1.7, 3);
    const side = Math.max(0, Math.abs(dx) - 170);
    h += side * side * 0.0022 + side * 0.25;
    h += 6.5 * n.fbm(x * 0.011, z * 0.011, 4);
    h += 1.1 * this.n2.fbm(x * 0.05, z * 0.05, 2);
    switch (this.style) {
      case 'ember': {
        const t = 30 * this.n2.fbm(x * 0.0045 + 9.3, z * 0.0045 + 2.1, 3);
        const step = 7.5;
        const f = t / step;
        const fl = Math.floor(f);
        const fr = f - fl;
        const terr = (fl + smoothstep(0.62, 0.92, fr)) * step;
        h += terr * 0.85;
        break;
      }
      case 'fogwood': {
        const r = n.ridged(x * 0.008 + 5.0, z * 0.008, 3);
        h -= 7 * r;
        break;
      }
      case 'frost': {
        const r = this.n2.ridged(x * 0.0065 + 2.0, z * 0.0065 + 7.0, 4);
        h += 12 * r * r;
        break;
      }
      default: {
        const r = this.n2.ridged(x * 0.006 + 1.0, z * 0.006 + 4.0, 3);
        h += 5 * r * r;
      }
    }
    return h;
  }
}

function gaussSmooth(arr, radius) {
  const n = arr.length;
  const out = new Float32Array(n);
  const sigma = radius / 2;
  const w = [];
  for (let k = -radius; k <= radius; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  for (let i = 0; i < n; i++) {
    let s = 0, ws = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = clamp(i + k, 0, n - 1);
      s += arr[j] * w[k + radius];
      ws += w[k + radius];
    }
    out[i] = s / ws;
  }
  return out;
}

export class Trail {
  constructor(def, biome, land) {
    this.def = def;
    this.biome = biome;
    this.land = land;
    this.rng = mulberry32(def.seed);
    this.noise = new Noise(def.seed + 99);
    this.features = [];
    this.overlays = [];
    this.creeks = [];
    this.jumpZones = [];
    this.genPath();
    this.genProfile();
    this.placeFeatures();
    this.finalizeProfile();
    this.placeCheckpoints();
    this.placeRelic();
  }

  genPath() {
    const def = this.def, rng = this.rng;
    const total = def.length + 70;
    const heads = [];
    let a = 0, x = 0, z = 0;
    const xs = [], zs = [];
    const turnTo = (target, R, hold) => {
      const rate = 1 / Math.max(R, 5);
      let guard = 0;
      while (Math.abs(target - a) > 1e-3 && guard++ < 400) {
        const d = target - a;
        a += Math.sign(d) * Math.min(Math.abs(d), rate);
        step();
      }
      for (let i = 0; i < hold; i++) step();
    };
    let wig = 1, wigTarget = 1;
    const step = () => {
      // gentle wiggle on top of designed heading (faded out on jump lines)
      wig += (wigTarget - wig) * 0.15;
      const w = this.noise.noise2(xs.length * 0.05, 3.3) * 0.08 * def.wiggle * wig;
      const ah = a + w;
      x += Math.sin(ah);
      z += Math.cos(ah);
      xs.push(x);
      zs.push(z);
      heads.push(ah);
    };
    // intro straight
    for (let i = 0; i < 28; i++) step();
    const sbCount = def.switchbacks;
    const sbAt = [];
    for (let i = 0; i < sbCount; i++) sbAt.push(total * (0.22 + (0.6 * (i + 0.5)) / Math.max(1, sbCount)));
    let sbIdx = 0;
    let lastSign = rng.sign();
    // jump lines: dead-straight, fall-line sections where kickers and drops
    // go, so every flight lands on the trail
    const fe = def.features;
    const jumpN = (fe.kicker || 0) + (fe.drop || 0) + (fe.stepdown || 0);
    const jzAt = [];
    for (let i = 0; i < jumpN; i++) jzAt.push(total * (0.1 + (0.8 * (i + 0.5)) / jumpN) + rng.range(-20, 20));
    let jzIdx = 0;
    while (xs.length < total) {
      const s = xs.length;
      if (jzIdx < jzAt.length && s >= jzAt[jzIdx] && s < total - 90) {
        jzIdx++;
        turnTo(clamp(a * 0.4, -0.5, 0.5), 28, 0);
        const sA = xs.length;
        wigTarget = 0;
        for (let i = 0; i < 62; i++) step();
        wigTarget = 1;
        this.jumpZones.push([sA + 12, sA + 60]);
        continue;
      }
      if (sbIdx < sbAt.length && s >= sbAt[sbIdx]) {
        sbIdx++;
        const hairpins = 2 + Math.floor(rng() * (def.diff >= 3 ? 3 : 2));
        let side = x > 0 ? -1 : 1;
        if (Math.abs(x) < 40) side = rng.sign();
        const legA = 70 * DEG;
        turnTo(side * legA, 14, Math.floor(rng.range(14, 24)));
        for (let h = 0; h < hairpins; h++) {
          side = -side;
          turnTo(side * legA, rng.range(5.8, 7.2), Math.floor(rng.range(26, 40)));
          if (xs.length >= total) break;
        }
        lastSign = side;
        continue;
      }
      const r = rng();
      if (r < 0.2) {
        turnTo(a * 0.4, 30, Math.floor(rng.range(12, 30)));
      } else {
        let sign = -Math.sign(a) || -lastSign;
        if (rng() < 0.22) sign = -sign;
        let target = sign * rng.range(0.25, 1.15);
        target -= clamp(x / 260, -0.6, 0.6);
        target = clamp(target, -1.3, 1.3);
        const R = clamp(rng.range(14, 42) / def.wiggle, 9, 60);
        turnTo(target, R, Math.floor(rng.range(6, 22)));
        lastSign = sign;
      }
    }
    const n = Math.floor(total);
    this.n = n;
    this.L = def.length;
    this.x = new Float32Array(xs.slice(0, n));
    this.z = new Float32Array(zs.slice(0, n));
    // light positional smoothing then recompute headings / curvature
    for (let it = 0; it < 2; it++) {
      this.x = gaussSmooth(this.x, 3);
      this.z = gaussSmooth(this.z, 3);
    }
    this.a = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
      this.a[i] = Math.atan2(this.x[i1] - this.x[i0], this.z[i1] - this.z[i0]);
    }
    const k = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 2), i1 = Math.min(n - 1, i + 2);
      let d = this.a[i1] - this.a[i0];
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      k[i] = d / Math.max(1, i1 - i0);
    }
    this.k = gaussSmooth(k, 3);
    let minX = 1e9, maxX = -1e9, maxZ = -1e9;
    for (let i = 0; i < n; i++) {
      minX = Math.min(minX, this.x[i]);
      maxX = Math.max(maxX, this.x[i]);
      maxZ = Math.max(maxZ, this.z[i]);
    }
    this.land.zEnd = maxZ - 20;
    this.land.xMid = (minX + maxX) / 2;
    this.bounds = { minX, maxX, minZ: -30, maxZ };
  }

  genProfile() {
    const n = this.n;
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) raw[i] = this.land.h(this.x[i], this.z[i]);
    let h = gaussSmooth(raw, 12);
    // limit climbs and extreme descents
    for (let i = 1; i < n; i++) {
      if (h[i] > h[i - 1] + 0.025) h[i] = h[i - 1] + 0.025;
      // tight corners are built flatter (like real switchbacks)
      const cap = lerp(0.38, 0.2, smoothstep(0.05, 0.13, Math.abs(this.k[i])));
      if (h[i] < h[i - 1] - cap) h[i] = h[i - 1] - cap;
      // jump lines fall away at a steady landing grade: steep enough that
      // overshooting is safe, never so steep the flight runs out of ground
      // (the landing section, where flights come down, is the steepest)
      const zone = this.jumpZones.find(([z0]) => i > z0 - 8 && i < z0 + 42);
      if (zone) {
        const land = i > zone[0] + 12 && i < zone[0] + 38;
        h[i] = land ? clamp(h[i], h[i - 1] - 0.36, h[i - 1] - 0.3) : clamp(h[i], h[i - 1] - 0.27, h[i - 1] - 0.17);
      }
    }
    h = gaussSmooth(h, 4);
    for (let i = 1; i < n; i++) if (h[i] > h[i - 1] + 0.03) h[i] = h[i - 1] + 0.03;
    // Make the start area a gentle launch
    for (let i = 0; i < Math.min(n, 30); i++) {
      const t = i / 30;
      h[i] = lerp(h[0] + (h[30] - h[0]) * t, h[i], t);
    }
    this.h0 = h; // natural trail profile (before features)
    this.h = new Float32Array(h);
    this.bank = new Float32Array(n);
    this.hw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // berms: the outside of a corner sits higher (positive k turns toward -v)
      this.bank[i] = clamp(this.k[i] * 2.4, -0.42, 0.42);
      const hn = this.noise.noise2(i * 0.02, 7.7);
      this.hw[i] = this.def.hw * (1 + 0.14 * hn) + Math.min(0.7, Math.abs(this.k[i]) * 4);
    }
    this.bank = gaussSmooth(this.bank, 4);
  }

  grade(i) {
    const i1 = Math.min(this.n - 1, i + 4), i0 = Math.max(0, i - 4);
    return (this.h[i1] - this.h[i0]) / (i1 - i0);
  }
  maxCurv(s0, s1) {
    let m = 0;
    for (let i = Math.max(0, Math.floor(s0)); i <= Math.min(this.n - 1, Math.ceil(s1)); i++) m = Math.max(m, Math.abs(this.k[i]));
    return m;
  }
  free(s0, s1) {
    for (const f of this.features) if (!(s1 < f.s0 - 6 || s0 > f.s1 + 6)) return false;
    return true;
  }

  // Airborne features need a steep natural run-out after the lip so that
  // overshooting never means landing on a flat (the classic leg-breaker).
  landingOK(type, s0) {
    const lipOff = { kicker: 18, drop: 18, stepdown: 20 }[type];
    if (lipOff === undefined) return true;
    const lip = s0 + lipOff;
    const h = this.h;
    const n = this.n;
    const need = type === 'kicker' ? -0.13 : -0.1;
    const span = type === 'kicker' ? 28 : 22;
    if (lip + span + 3 >= n) return false;
    for (let i = lip + 3; i < lip + span; i++) {
      const g = (h[i + 3] - h[i]) / 3;
      if (g > need) return false;
    }
    return true;
  }

  placeFeatures() {
    const rng = this.rng, def = this.def;
    const L = this.L;
    const want = [];
    for (const [type, count] of Object.entries(def.features)) for (let i = 0; i < count; i++) want.push(type);
    // shuffle
    for (let i = want.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [want[i], want[j]] = [want[j], want[i]];
    }
    const specs = {
      kicker: { len: 34, curv: 0.035 },
      stepdown: { len: 40, curv: 0.03 },
      drop: { len: 36, curv: 0.03 },
      rollers: { len: 30, curv: 0.06 },
      rockgarden: { len: 26, curv: 0.12 },
      log: { len: 8, curv: 0.045 },
      bridge: { len: 14, curv: 0.07 },
      boardwalk: { len: 30, curv: 0.03 },
    };
    // jumps first, so they get the jump lines
    const isJump = (t) => t === 'kicker' || t === 'stepdown' || t === 'drop';
    want.sort((a, b) => (isJump(b) ? 1 : 0) - (isJump(a) ? 1 : 0));
    const zonesLeft = this.jumpZones.slice();
    for (const type of want) {
      const sp = specs[type];
      let placed = false;
      if (type === 'kicker' || type === 'stepdown' || type === 'drop') {
        const lipOff = type === 'stepdown' ? 20 : 18;
        for (let zi = 0; zi < zonesLeft.length && !placed; zi++) {
          const lip = zonesLeft[zi][0] + 4;
          const s0 = lip - lipOff, s1 = s0 + sp.len;
          if (s0 < 40 || s1 > L - 40 || !this.free(s0, s1)) continue;
          if (this.maxCurv(lip - 4, Math.min(this.n - 2, lip + 26)) > 0.018) continue;
          if (!this.landingOK(type, s0)) continue;
          this.features.push({ type, s0, s1 });
          zonesLeft.splice(zi, 1);
          placed = true;
        }
      }
      for (let attempt = 0; attempt < 500 && !placed; attempt++) {
        const s0 = Math.floor(rng.range(55, L - 60 - sp.len));
        const s1 = s0 + sp.len;
        if (!this.free(s0, s1)) continue;
        if (this.maxCurv(s0, s1) > sp.curv) continue;
        const g = this.grade(s0 + (sp.len >> 1));
        if (type === 'bridge') {
          const a = Math.abs(this.a[s0 + 7]);
          if (a < 0.6 || a > 2.2) continue;
        }
        if ((type === 'kicker' || type === 'stepdown' || type === 'drop') && g > 0.0) continue;
        if (!this.landingOK(type, s0)) continue;
        // no hairpin straight after a landing: riders need room to settle
        if ((type === 'kicker' || type === 'stepdown' || type === 'drop') && this.maxCurv(s0, Math.min(this.n - 2, s0 + 60)) > 0.07) continue;
        // and the landing zone itself runs straight: the flight is a line
        if (type === 'kicker' || type === 'stepdown' || type === 'drop') {
          const lip = s0 + (type === 'stepdown' ? 20 : 18);
          if (this.maxCurv(lip - 4, Math.min(this.n - 2, lip + 26)) > 0.018) continue;
        }
        this.features.push({ type, s0, s1 });
        placed = true;
      }
    }
    this.features.sort((a, b) => a.s0 - b.s0);
  }

  // Apply profile edits for features and build physics overlays.
  finalizeProfile() {
    const rng = this.rng;
    const h = this.h;
    const n = this.n;
    const addRange = (s0, s1, fn) => {
      for (let i = Math.max(0, Math.floor(s0)); i <= Math.min(n - 1, Math.ceil(s1)); i++) h[i] += fn(i);
    };
    for (const f of this.features) {
      const s0 = f.s0;
      switch (f.type) {
        case 'kicker': {
          // build up a short platform then land on a downslope
          const lip = s0 + 18;
          const D = rng.range(1.0, 1.5);
          addRange(lip - 18, lip + 24, (i) => D * smoothstep(lip - 18, lip - 2, i) * (1 - smoothstep(lip + 1.5, lip + 22, i)));
          f.lip = lip;
          f.H = rng.range(0.75, 1.15);
          f.len = 3.2 + f.H * 0.9;
          f.style = rng() < 0.5 ? 'dirt' : 'wood';
          break;
        }
        case 'stepdown': {
          const lip = s0 + 20;
          const D = rng.range(1.6, 2.4);
          addRange(lip - 22, lip + 22, (i) => D * smoothstep(lip - 22, lip - 1, i) * (1 - smoothstep(lip + 1.5, lip + 20, i)));
          f.lip = lip;
          f.H = rng.range(0.6, 0.95);
          f.len = 3.6 + f.H;
          f.style = 'dirt';
          break;
        }
        case 'drop': {
          const lip = s0 + 18;
          const D = rng.range(1.6, 2.6);
          addRange(lip - 20, lip + 16, (i) => D * smoothstep(lip - 20, lip - 2, i) * (1 - smoothstep(lip + 0.3, lip + 9, i)));
          f.lip = lip;
          f.D = D;
          f.style = this.biome.id === 'fogwood' || this.biome.id === 'pinecrest' ? (rng() < 0.5 ? 'wood' : 'rock') : 'rock';
          break;
        }
        case 'rollers': {
          const waves = 4;
          const lam = 7.5;
          const A = rng.range(0.35, 0.55);
          addRange(s0, s0 + waves * lam, (i) => A * 0.5 * (1 - Math.cos(((i - s0) / lam) * Math.PI * 2)));
          f.s1 = s0 + waves * lam;
          break;
        }
        case 'boardwalk': {
          const len = 24;
          const dip = rng.range(1.4, 2.2);
          f.base = [];
          for (let i = s0; i <= s0 + len + 4; i++) f.base.push(h[Math.min(n - 1, i)]);
          addRange(s0 + 2, s0 + len + 2, (i) => -dip * Math.sin(((i - s0 - 2) / len) * Math.PI));
          f.len = len;
          f.dip = dip;
          break;
        }
        default:
          break;
      }
    }
    // re-smooth lightly except right at lips (keep sharp transitions)
    const sm = gaussSmooth(h, 2);
    for (let i = 0; i < n; i++) {
      let keep = false;
      for (const f of this.features) if ((f.type === 'drop' || f.type === 'stepdown' || f.type === 'kicker') && Math.abs(i - f.lip) < 3) keep = true;
      if (!keep) h[i] = sm[i];
    }
  }

  placeCheckpoints() {
    const L = this.L;
    const count = Math.max(3, Math.round(L / 190));
    this.checkpoints = [];
    for (let c = 1; c <= count; c++) {
      let s = Math.floor((L * c) / (count + 1));
      // nudge to a calm spot
      for (let tries = 0; tries < 60; tries++) {
        let ok = this.maxCurv(s - 6, s + 6) < 0.06;
        for (const f of this.features) if (s > f.s0 - 12 && s < f.s1 + 10) ok = false;
        if (ok) break;
        s += tries % 2 === 0 ? tries + 3 : -(tries + 3);
        s = clamp(s, 40, L - 40);
      }
      const side = this.k[s] > 0 ? -1 : 1;
      this.checkpoints.push({ s, side, idx: c - 1 });
    }
  }

  placeRelic() {
    const rng = this.rng;
    const L = this.L;
    let best = null;
    for (let attempt = 0; attempt < 400; attempt++) {
      const s = Math.floor(rng.range(L * 0.25, L * 0.85));
      const side = rng.sign();
      const off = rng.range(16, 30);
      const p = this.pointAt(s);
      const rx = -Math.cos(p.a) * side, rz = Math.sin(p.a) * side;
      const x = p.x + rx * off, z = p.z + rz * off;
      // must be far enough from every trail segment but reachable
      const near = this.nearestDist(x, z);
      if (near < 13) continue;
      const hb = this.land.h(x, z);
      const slope = Math.abs(hb - p.h) / off;
      if (slope > 0.7) continue;
      const score = near + rng() * 5 - slope * 10;
      if (!best || score > best.score) best = { x, z, s, score };
      if (attempt > 120 && best) break;
    }
    this.relic = best || { x: this.x[200] + 20, z: this.z[200], s: 200 };
  }

  nearestDist(x, z) {
    let best = 1e9;
    for (let i = 0; i < this.n; i += 2) {
      const dx = this.x[i] - x, dz = this.z[i] - z;
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  // Project a world point onto the centerline near sGuess. Returns the trail
  // coordinate s, the signed lateral offset v (along the frame's right axis)
  // and the distance d.
  project(x, z, sGuess) {
    const n = this.n;
    let best = 1e18, bs = sGuess, bv = 0;
    const i0 = Math.max(0, Math.floor(sGuess) - 4), i1 = Math.min(n - 2, Math.floor(sGuess) + 4);
    for (let i = i0; i <= i1; i++) {
      const ax = this.x[i], az = this.z[i], dx = this.x[i + 1] - ax, dz = this.z[i + 1] - az;
      const l2 = dx * dx + dz * dz || 1e-6;
      let t = ((x - ax) * dx + (z - az) * dz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + dx * t, pz = az + dz * t;
      const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d2 < best) {
        best = d2;
        bs = i + t;
        const l = Math.sqrt(l2);
        bv = (x - px) * (-dz / l) + (z - pz) * (dx / l);
      }
    }
    return { s: bs, v: bv, d: Math.sqrt(best) };
  }

  pointAt(s) {
    s = clamp(s, 0, this.n - 1.001);
    const i = Math.floor(s), f = s - i;
    const j = Math.min(this.n - 1, i + 1);
    let da = this.a[j] - this.a[i];
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    return {
      x: lerp(this.x[i], this.x[j], f),
      z: lerp(this.z[i], this.z[j], f),
      h: lerp(this.h[i], this.h[j], f),
      a: this.a[i] + da * f,
      hw: lerp(this.hw[i], this.hw[j], f),
      bank: lerp(this.bank[i], this.bank[j], f),
      k: this.k[i],
    };
  }
}
