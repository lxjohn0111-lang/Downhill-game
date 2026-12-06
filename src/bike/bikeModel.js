// Detailed procedural mountain bike. Local frame: +Z forward, +Y up, +X left,
// origin midway between the axles at axle height.
import * as THREE from 'three';
import { GeoBuilder, shade } from '../render/geo.js';
import { stdMat } from '../render/materials.js';

const _eul = new THREE.Euler();
export const WHEEL_R = 0.36;
export const WHEELBASE = 1.2;
const RA = new THREE.Vector3(0, 0, -WHEELBASE / 2);
const FA = new THREE.Vector3(0, 0, WHEELBASE / 2);
export const BB = new THREE.Vector3(0, -0.03, -0.17);
const HEAD_TOP = new THREE.Vector3(0, 0.62, 0.3);
const STEER_AXIS = HEAD_TOP.clone().sub(FA).normalize();
export const CRANK_LEN = 0.17;
const PIVOT = new THREE.Vector3(0, 0.07, -0.13);

function mats(paintRough = 0.32) {
  return {
    paint: stdMat({ rough: paintRough, metal: 0.25, env: 1.3 }),
    metal: stdMat({ rough: 0.28, metal: 0.85, env: 1.4 }),
    rubber: stdMat({ rough: 0.95, metal: 0.0, env: 0.5 }),
  };
}

class Parts {
  constructor() {
    this.paint = new GeoBuilder(1);
    this.metal = new GeoBuilder(2);
    this.rubber = new GeoBuilder(3);
    this.paint.jitter = 0.02;
    this.metal.jitter = 0.03;
    this.rubber.jitter = 0.04;
  }
  meshes(m, matrix) {
    const out = [];
    for (const k of ['paint', 'metal', 'rubber']) {
      const b = this[k];
      if (b.triCount === 0) continue;
      const g = b.build();
      if (matrix) g.applyMatrix4(matrix);
      const mesh = new THREE.Mesh(g, m[k]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      out.push(mesh);
    }
    return out;
  }
}

function buildWheel(p, paint, opts) {
  const R = WHEEL_R;
  // tire carcass
  const tire = new THREE.TorusGeometry(R - 0.04, 0.042, 6, 32);
  tire.rotateY(Math.PI / 2);
  p.rubber.add(tire, null, (c, n) => new THREE.Color(0x262422).multiplyScalar(0.8 + Math.abs(n.x) * 0.3));
  tire.dispose();
  // knobs (two staggered rows + center)
  const knobs = 30;
  for (let i = 0; i < knobs; i++) {
    const a = (i / knobs) * Math.PI * 2;
    for (const side of [-1, 0, 1]) {
      if (side === 0 && i % 2) continue;
      const aa = a + (side ? (i % 2 ? 0.05 : -0.05) : 0);
      const r = R - 0.002 - (side ? 0.008 : 0);
      const y = Math.cos(aa) * r, z = Math.sin(aa) * r;
      p.rubber.box([side * 0.026, y, z], [0.018, 0.018, 0.022], 0x1e1c1a, [aa, 0, 0]);
    }
  }
  // tan sidewall stripe for style
  if (opts.tan) {
    const sw = new THREE.TorusGeometry(R - 0.065, 0.02, 4, 32);
    sw.rotateY(Math.PI / 2);
    p.rubber.add(sw, null, 0x9a7048);
    sw.dispose();
  }
  // rim
  const rim = new THREE.TorusGeometry(R - 0.082, 0.017, 4, 32);
  rim.rotateY(Math.PI / 2);
  p.metal.add(rim, null, opts.rimColor || 0x2a2a2e);
  rim.dispose();
  // hub
  p.metal.tube([-0.06, 0, 0], [0.06, 0, 0], 0.022, 0.022, 0x3a3a3e, 8);
  p.metal.tube([-0.035, 0, 0], [-0.025, 0, 0], 0.034, 0.034, opts.hubColor || 0xb0b0b0, 10);
  p.metal.tube([0.025, 0, 0], [0.035, 0, 0], 0.034, 0.034, opts.hubColor || 0xb0b0b0, 10);
  // spokes (crossed lacing)
  const spokes = 28;
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2;
    const side = i % 2 ? 1 : -1;
    const ah = a + side * 0.35;
    const rr = R - 0.095;
    p.metal.tube([side * 0.03, Math.cos(ah) * 0.03, Math.sin(ah) * 0.03], [side * 0.008, Math.cos(a) * rr, Math.sin(a) * rr], 0.0035, 0.0035, 0xc8c8cc, 3);
  }
  // brake rotor on the left (+X) side
  const rotor = new THREE.RingGeometry(0.06, 0.1, 18, 1);
  rotor.rotateY(Math.PI / 2);
  rotor.translate(0.05, 0, 0);
  p.metal.add(rotor, null, 0xd0d0d4);
  const rotorB = rotor.clone();
  rotorB.rotateY(Math.PI);
  rotorB.translate(0.1, 0, 0);
  p.metal.add(rotorB, null, 0xb8b8bc);
  rotor.dispose();
  rotorB.dispose();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    p.metal.tube([0.05, Math.cos(a) * 0.025, Math.sin(a) * 0.025], [0.05, Math.cos(a + 0.4) * 0.065, Math.sin(a + 0.4) * 0.065], 0.006, 0.006, paint.c, 3);
  }
  if (opts.cassette) {
    for (let g = 0; g < 7; g++) {
      const r = 0.035 + g * 0.009;
      p.metal.tube([-0.035 - g * 0.006, 0, 0], [-0.039 - g * 0.006, 0, 0], r, r, g % 2 ? 0x9a9a9e : 0xc0c0c4, 14);
    }
  }
}

export class BikeModel {
  constructor(bikeDef, paint) {
    this.def = bikeDef;
    this.paint = paint;
    this.group = new THREE.Group();
    this.group.name = 'bike';
    this.root = new THREE.Group(); // pitch/lean applied here
    this.group.add(this.root);
    this.build();
  }

  build() {
    const pt = this.paint;
    const d = this.def;
    const m = mats(d.retro ? 0.6 : 0.3);
    const A = new THREE.Color(pt.a), Bc = new THREE.Color(pt.b), Cc = new THREE.Color(pt.c);
    const frameCol = d.retro ? new THREE.Color(0xd8b878) : A;
    const ring = (b, p0, p1, r, col) => b.tube(p0, p1, r, r, col, 8);
    // ---------------- main frame ----------------
    const fr = new Parts();
    const seatTop = new THREE.Vector3(0, 0.44, -0.275);
    const headBot = FA.clone().addScaledVector(STEER_AXIS, 0.56);
    const tt0 = new THREE.Vector3(0, 0.37, -0.255);
    const tt1 = HEAD_TOP.clone().addScaledVector(STEER_AXIS, -0.035);
    const tubeCol = (col) => (c, n) => col.clone().multiplyScalar(0.85 + Math.max(0, n.y) * 0.2 + n.x * 0.03);
    // down tube (oversized, slightly flattened)
    fr.paint.tube(BB, headBot, 0.034, 0.03, tubeCol(frameCol), 8, { sx: 1.0, sz: 1.25 });
    fr.paint.tube(tt0, tt1, 0.026, 0.024, tubeCol(frameCol), 8);
    fr.paint.tube(BB, seatTop, 0.028, 0.026, tubeCol(frameCol), 8);
    fr.paint.tube(headBot.clone().addScaledVector(STEER_AXIS, -0.02), HEAD_TOP.clone().addScaledVector(STEER_AXIS, 0.01), 0.032, 0.03, tubeCol(frameCol), 10);
    // gusset + down-tube decal bands
    fr.paint.tube(BB.clone().lerp(headBot, 0.35), BB.clone().lerp(headBot, 0.62), 0.036, 0.033, tubeCol(Bc), 8, { sz: 1.25 });
    fr.paint.tube(BB.clone().lerp(headBot, 0.66), BB.clone().lerp(headBot, 0.7), 0.0365, 0.0335, tubeCol(Cc), 8, { sz: 1.25 });
    fr.paint.tube(tt0.clone().lerp(tt1, 0.2), tt0.clone().lerp(tt1, 0.5), 0.0275, 0.0255, tubeCol(Bc), 8);
    // bottom bracket shell
    fr.metal.tube([0.045, BB.y, BB.z], [-0.045, BB.y, BB.z], 0.024, 0.024, 0x2a2a2e, 10);
    if (d.retro) {
      // bamboo nodes
      for (const [p0, p1] of [[BB, headBot], [tt0, tt1], [BB, seatTop]]) {
        for (let k = 1; k < 4; k++) {
          const q = p0.clone().lerp(p1, k / 4);
          ring(fr.paint, q.clone().addScaledVector(p1.clone().sub(p0).normalize(), -0.008), q.clone().addScaledVector(p1.clone().sub(p0).normalize(), 0.008), 0.036, new THREE.Color(0x9a7a48));
        }
      }
    }
    // water bottle + cage
    const bottleBase = BB.clone().lerp(headBot, 0.25).add(new THREE.Vector3(0, 0.04, -0.02));
    const bottleTop = BB.clone().lerp(headBot, 0.6).add(new THREE.Vector3(0, 0.05, -0.025));
    fr.paint.tube(bottleBase, bottleTop, 0.034, 0.034, Cc.clone().lerp(new THREE.Color(0xffffff), 0.3), 8);
    fr.rubber.tube(bottleTop, bottleTop.clone().add(new THREE.Vector3(0, 0.03, 0.01)), 0.012, 0.01, 0x2a2a2a, 6);
    // seatpost + saddle
    const postTop = BB.clone().addScaledVector(seatTop.clone().sub(BB).normalize(), 0.71);
    fr.metal.tube(seatTop, postTop, 0.016, 0.016, d.retro ? 0xc8c8c8 : 0x2a2a2e, 8);
    fr.metal.tube(seatTop.clone().addScaledVector(postTop.clone().sub(seatTop), 0.35), seatTop.clone().addScaledVector(postTop.clone().sub(seatTop), 0.38), 0.019, 0.019, 0x6a6a6e, 8);
    const sg = new THREE.BoxGeometry(0.15, 0.04, 0.27, 2, 1, 3);
    const sp = sg.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const z = sp.getZ(i), x = sp.getX(i), y = sp.getY(i);
      const taper = z > 0 ? 1 - z * 2.6 : 1;
      sp.setX(i, x * Math.max(0.25, taper));
      sp.setY(i, y + (Math.abs(z) > 0.1 ? 0.012 : 0) - x * x * 0.8);
    }
    fr.rubber.add(sg, new THREE.Matrix4().compose(postTop.clone().add(new THREE.Vector3(0, 0.03, 0.01)), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.05, 0, 0)), new THREE.Vector3(1, 1, 1)), (c, n) => (n.y > 0.5 ? new THREE.Color(0x2a2a2e) : new THREE.Color(pt.c).multiplyScalar(0.7)));
    sg.dispose();
    this.saddle = postTop.clone().add(new THREE.Vector3(0, 0.06, 0));
    // shock
    if (!d.hardtail && !d.retro) {
      const s0 = BB.clone().lerp(headBot, 0.42).add(new THREE.Vector3(0, 0.035, 0));
      const s1 = new THREE.Vector3(0, 0.36, -0.2);
      this.shock0 = s0;
      this.shock1 = s1;
      fr.metal.tube(s0, s0.clone().lerp(s1, 0.55), 0.022, 0.022, 0x2a2a2e, 8);
      fr.metal.tube(s0.clone().lerp(s1, 0.45), s1, 0.012, 0.012, 0xd8d8dc, 8);
      // coil spring (helix)
      const turns = 9;
      const axis = s1.clone().sub(s0);
      const len = axis.length();
      axis.normalize();
      const perp1 = new THREE.Vector3(1, 0, 0);
      const perp2 = new THREE.Vector3().crossVectors(axis, perp1).normalize();
      let prev = null;
      for (let i = 0; i <= turns * 8; i++) {
        const t = i / (turns * 8);
        const a = t * turns * Math.PI * 2;
        const pnt = s0.clone().addScaledVector(axis, 0.03 + t * (len - 0.07)).addScaledVector(perp1, Math.cos(a) * 0.032).addScaledVector(perp2, Math.sin(a) * 0.032);
        if (prev) fr.paint.tube(prev, pnt, 0.006, 0.006, Cc, 4);
        prev = pnt;
      }
      // piggyback reservoir
      fr.metal.tube(s0.clone().add(new THREE.Vector3(0.04, 0.01, 0.0)), s0.clone().lerp(s1, 0.5).add(new THREE.Vector3(0.04, 0.01, 0)), 0.016, 0.016, 0x2a2a2e, 8);
    }
    // cable runs
    fr.rubber.tube(HEAD_TOP.clone().add(new THREE.Vector3(0.03, -0.05, -0.02)), BB.clone().lerp(headBot, 0.7).add(new THREE.Vector3(0.035, 0, 0)), 0.005, 0.005, 0x1a1a1a, 3);
    fr.rubber.tube(BB.clone().lerp(headBot, 0.7).add(new THREE.Vector3(0.035, 0, 0)), BB.clone().add(new THREE.Vector3(0.035, 0.03, 0.02)), 0.005, 0.005, 0x1a1a1a, 3);
    this.root.add(...fr.meshes(m));

    // ---------------- swingarm (rear triangle + rear wheel) ----------------
    this.swing = new THREE.Group();
    this.swing.position.copy(PIVOT);
    this.root.add(this.swing);
    const sw = new Parts();
    const toSwing = new THREE.Matrix4().makeTranslation(-PIVOT.x, -PIVOT.y, -PIVOT.z);
    const stayCol = tubeCol(d.retro ? frameCol : Bc.clone().lerp(A, 0.5));
    for (const side of [-1, 1]) {
      const ax = RA.clone().add(new THREE.Vector3(side * 0.07, 0, 0));
      sw.paint.tube(ax, BB.clone().add(new THREE.Vector3(side * 0.045, 0.02, -0.02)), 0.017, 0.022, stayCol, 7);
      const topEnd = d.hardtail || d.retro ? seatTop.clone().add(new THREE.Vector3(side * 0.02, -0.03, 0)) : new THREE.Vector3(side * 0.035, 0.37, -0.29);
      sw.paint.tube(ax, topEnd, 0.014, 0.017, stayCol, 7);
      sw.metal.box([ax.x, ax.y, ax.z], [0.02, 0.05, 0.05], 0x3a3a3e);
    }
    if (!d.hardtail && !d.retro) {
      // rocker link
      sw.paint.box([0, 0.37, -0.255], [0.09, 0.035, 0.12], Cc, [-0.4, 0, 0]);
    }
    // rear caliper
    sw.metal.box([0.085, 0.07, -0.68], [0.025, 0.05, 0.07], 0x2a2a2e, [0.6, 0, 0]);
    sw.metal.box([0.086, 0.071, -0.68], [0.022, 0.02, 0.03], Cc, [0.6, 0, 0]);
    // derailleur
    sw.metal.box([-0.085, -0.07, -0.6], [0.02, 0.08, 0.03], 0x2a2a2e, [0.3, 0, 0]);
    sw.metal.tube([-0.085, -0.11, -0.59], [-0.085, -0.11, -0.585], 0.018, 0.018, 0x5a5a5e, 8);
    // chain (static runs)
    sw.metal.tube([-0.045, 0.06, -0.21], [-0.045, 0.06, -0.58], 0.006, 0.006, 0x4a4a4e, 3);
    sw.metal.tube([-0.045, -0.12, -0.2], [-0.085, -0.11, -0.57], 0.006, 0.006, 0x4a4a4e, 3);
    this.swing.add(...sw.meshes(m, toSwing));
    this.rearWheel = new THREE.Group();
    this.rearWheel.position.copy(RA).sub(PIVOT);
    this.swing.add(this.rearWheel);
    const rw = new Parts();
    buildWheel(rw, pt, { cassette: true, tan: d.retro, rimColor: d.retro ? 0xc8c8c8 : 0x2a2a2e, hubColor: pt.c });
    this.rearWheel.add(...rw.meshes(m));

    // ---------------- steering assembly ----------------
    this.steer = new THREE.Group();
    this.steer.position.copy(HEAD_TOP);
    this.steer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), STEER_AXIS);
    this.root.add(this.steer);
    this.steer.updateMatrix();
    const toSteer = this.steer.matrix.clone().invert();
    const st = new Parts();
    const crownTop = HEAD_TOP.clone().addScaledVector(STEER_AXIS, -0.16);
    const crown = HEAD_TOP.clone().addScaledVector(STEER_AXIS, -0.19);
    const legOff = 0.065;
    // stanchions
    for (const side of [-1, 1]) {
      const top = crown.clone().add(new THREE.Vector3(side * legOff, 0, 0));
      const mid = top.clone().addScaledVector(STEER_AXIS, -0.2);
      st.metal.tube(top, mid, 0.019, 0.019, d.retro ? 0xc8c8c8 : 0xd8b050, 10);
      if (d.dualCrown) st.metal.tube(top, top.clone().addScaledVector(STEER_AXIS, 0.2), 0.019, 0.019, 0x2a2a2e, 10);
    }
    st.paint.box([crown.x, crown.y, crown.z], [0.18, 0.035, 0.06], d.retro ? 0xc8c8c8 : 0x2a2a2e, [-0.45, 0, 0]);
    if (d.dualCrown) {
      const c2 = crown.clone().addScaledVector(STEER_AXIS, 0.19);
      st.paint.box([c2.x, c2.y, c2.z], [0.18, 0.03, 0.055], 0x2a2a2e, [-0.45, 0, 0]);
    }
    // steerer / spacers / stem / bar
    st.metal.tube(crownTop, HEAD_TOP.clone().addScaledVector(STEER_AXIS, 0.06), 0.02, 0.02, 0x2a2a2e, 8);
    const stemBase = HEAD_TOP.clone().addScaledVector(STEER_AXIS, 0.05);
    const barC = stemBase.clone().add(new THREE.Vector3(0, 0.03, 0.05));
    st.metal.box([stemBase.x, stemBase.y + 0.01, stemBase.z + 0.025], [0.045, 0.04, 0.07], 0x2a2a2e);
    const barW = 0.39;
    const rise = 0.03;
    const gripL = barC.clone().add(new THREE.Vector3(barW, rise, -0.03));
    const gripR = barC.clone().add(new THREE.Vector3(-barW, rise, -0.03));
    const bendL = barC.clone().add(new THREE.Vector3(0.12, 0.015, -0.005));
    const bendR = barC.clone().add(new THREE.Vector3(-0.12, 0.015, -0.005));
    st.metal.tube(bendR, bendL, 0.0125, 0.0125, d.retro ? 0xc8c8c8 : 0x2a2a2e, 8);
    st.metal.tube(bendL, gripL, 0.011, 0.011, d.retro ? 0xc8c8c8 : 0x2a2a2e, 8);
    st.metal.tube(bendR, gripR, 0.011, 0.011, d.retro ? 0xc8c8c8 : 0x2a2a2e, 8);
    for (const [g, s] of [[gripL, 1], [gripR, -1]]) {
      const inner = g.clone().add(new THREE.Vector3(-s * 0.13, -0.01, 0.005));
      st.rubber.tube(inner, g, 0.017, 0.017, 0x2a2a2a, 8);
      st.paint.tube(inner.clone().add(new THREE.Vector3(-s * 0.008, 0, 0)), inner, 0.019, 0.019, Cc, 8);
      // brake lever + reservoir
      st.metal.box([inner.x - s * 0.02, inner.y + 0.01, inner.z + 0.01], [0.04, 0.025, 0.03], 0x2a2a2e);
      st.metal.tube([inner.x - s * 0.01, inner.y, inner.z + 0.02], [inner.x + s * 0.08, inner.y - 0.02, inner.z + 0.06], 0.006, 0.005, 0x9a9a9e, 4);
      // hose
      st.rubber.tube([inner.x - s * 0.02, inner.y, inner.z], [barC.x + s * 0.03, barC.y - 0.12, barC.z - 0.05], 0.005, 0.005, 0x1a1a1a, 3);
    }
    this.gripL = gripL.clone().add(new THREE.Vector3(-0.06, 0, 0));
    this.gripR = gripR.clone().add(new THREE.Vector3(0.06, 0, 0));
    // number plate
    st.paint.box([barC.x, barC.y - 0.07, barC.z + 0.06], [0.2, 0.15, 0.01], 0xf4f0e6, [-0.25, 0, 0]);
    st.paint.box([barC.x, barC.y - 0.07, barC.z + 0.066], [0.12, 0.05, 0.002], A, [-0.25, 0, 0]);
    this.steer.add(...st.meshes(m, toSteer));
    // fork lowers + front wheel (slide along axis for compression)
    this.lowers = new THREE.Group();
    this.steer.add(this.lowers);
    const lw = new Parts();
    for (const side of [-1, 1]) {
      const bot = FA.clone().add(new THREE.Vector3(side * legOff, 0, 0));
      const top = crown.clone().add(new THREE.Vector3(side * legOff, 0, 0)).addScaledVector(STEER_AXIS, -0.16);
      lw.paint.tube(bot, top, 0.024, 0.026, d.retro ? new THREE.Color(0xc8c8c8) : Bc.clone().multiplyScalar(0.9), 10);
      lw.metal.tube(top, top.clone().addScaledVector(STEER_AXIS, 0.012), 0.027, 0.027, 0x1a1a1a, 10);
      lw.metal.box([bot.x, bot.y, bot.z], [0.02, 0.05, 0.04], 0x2a2a2e);
    }
    // fork arch
    const arch = FA.clone().addScaledVector(STEER_AXIS, 0.42);
    lw.paint.tube(arch.clone().add(new THREE.Vector3(legOff, 0, 0)), arch.clone().add(new THREE.Vector3(-legOff, 0, 0.03)), 0.016, 0.016, d.retro ? 0xc8c8c8 : Bc.clone().multiplyScalar(0.9), 6);
    lw.metal.box([0.09, 0.06, 0.66], [0.025, 0.05, 0.07], 0x2a2a2e, [-0.6, 0, 0]);
    lw.metal.box([0.091, 0.061, 0.66], [0.022, 0.02, 0.03], Cc, [-0.6, 0, 0]);
    this.lowers.add(...lw.meshes(m, toSteer));
    this.frontWheel = new THREE.Group();
    this.frontWheel.position.copy(FA).applyMatrix4(toSteer);
    this.lowers.add(this.frontWheel);
    const fw = new Parts();
    buildWheel(fw, pt, { tan: d.retro, rimColor: d.retro ? 0xc8c8c8 : 0x2a2a2e, hubColor: pt.c });
    this.frontWheel.add(...fw.meshes(m));

    // ---------------- crankset ----------------
    this.crank = new THREE.Group();
    this.crank.position.copy(BB);
    this.root.add(this.crank);
    const cr = new Parts();
    // chainring with teeth
    const teeth = 30;
    cr.metal.tube([-0.045, 0, 0], [-0.05, 0, 0], 0.075, 0.075, 0x2a2a2e, 30);
    for (let i = 0; i < teeth; i++) {
      const a = (i / teeth) * Math.PI * 2;
      cr.metal.box([-0.0475, Math.cos(a) * 0.08, Math.sin(a) * 0.08], [0.004, 0.01, 0.008], 0x3a3a3e, [a, 0, 0]);
    }
    cr.metal.tube([-0.05, 0, 0], [0.05, 0, 0], 0.012, 0.012, 0x9a9a9e, 8);
    // arms
    this.pedals = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Group();
      const sgn = side; // +1 left arm (pointing down at angle 0), -1 right arm
      const dir = side > 0 ? 1 : -1;
      cr.metal.box([side * 0.065, dir * -CRANK_LEN / 2, 0], [0.018, CRANK_LEN + 0.03, 0.03], d.retro ? 0xc8c8c8 : 0x2a2a2e);
      const pedal = new THREE.Group();
      pedal.position.set(side * 0.11, dir * -CRANK_LEN, 0);
      const pp = new Parts();
      pp.metal.box([side * 0.02, 0, 0], [0.09, 0.016, 0.095], 0x2a2a2e);
      for (let k = 0; k < 4; k++) pp.metal.box([side * 0.02 + (k % 2 ? 0.03 : -0.03), 0.011, k < 2 ? 0.035 : -0.035], [0.006, 0.008, 0.006], 0xb0b0b4);
      pp.paint.box([side * 0.02, -0.003, 0], [0.092, 0.006, 0.02], Cc);
      pedal.add(...pp.meshes(m));
      this.crank.add(pedal);
      this.pedals.push({ g: pedal, side });
      void sgn;
      void arm;
    }
    this.crank.add(...cr.meshes(m));
  }

  // Pose from a tumbling basis (ragdoll)
  setFromBasis(pos, fwd, up, wheelAngle = 0) {
    const left = new THREE.Vector3().crossVectors(up, fwd).normalize();
    const m = new THREE.Matrix4().makeBasis(left, up, fwd);
    this.group.position.copy(pos);
    this.group.quaternion.setFromRotationMatrix(m);
    this.root.rotation.set(0, 0, 0);
    this.frontWheel.rotation.x = wheelAngle;
    this.rearWheel.rotation.x = wheelAngle * 0.7;
  }

  // Bike-local positions for rider IK
  pedalLocal(side, crankAngle, out) {
    // side +1 = left (+X), arm points down at angle 0
    const dir = side > 0 ? 1 : -1;
    const a = crankAngle;
    out.set(side * 0.13, BB.y - Math.cos(a) * CRANK_LEN * dir, BB.z - Math.sin(a) * CRANK_LEN * dir);
    return out;
  }
  gripLocal(side, steer, out) {
    const g = side > 0 ? this.gripL : this.gripR;
    out.copy(g).sub(HEAD_TOP).applyAxisAngle(STEER_AXIS, steer).add(HEAD_TOP);
    return out;
  }

  update(st) {
    // st: { pos, yaw, pitch, lean, wheelAngle, crank, steer, suspF, suspR }
    this.group.position.copy(st.pos);
    this.group.quaternion.setFromEuler(_eul.set(0, st.yaw, 0));
    this.root.rotation.set(-st.pitch, 0, -st.lean, 'XZY');
    this.frontWheel.rotation.x = st.wheelAngle;
    this.rearWheel.rotation.x = st.wheelAngle;
    this.crank.rotation.x = st.crank;
    for (const p of this.pedals) p.g.rotation.x = -st.crank - st.pitch;
    this.steer.rotation.set(0, 0, 0);
    this.steer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), STEER_AXIS);
    this.steer.rotateY(st.steer);
    this.lowers.position.set(0, st.suspF * 0.9, 0);
    this.swing.rotation.x = st.suspR * 2.0;
  }
}
