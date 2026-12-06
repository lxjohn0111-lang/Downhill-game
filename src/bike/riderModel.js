// Rider built from bone meshes positioned between joints. Joints come from
// procedural IK while riding, or from the verlet ragdoll after a crash.
import * as THREE from 'three';
import { GeoBuilder, shade } from '../render/geo.js';
import { stdMat } from '../render/materials.js';

export const JOINTS = ['pelvis', 'chest', 'head', 'shL', 'elL', 'haL', 'shR', 'elR', 'haR', 'hipL', 'knL', 'ftL', 'hipR', 'knR', 'ftR'];
export const LEN = { torso: 0.5, upper: 0.29, fore: 0.28, thigh: 0.46, shin: 0.46 };

const UP = new THREE.Vector3(0, 1, 0);
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _m = new THREE.Matrix4();

function boneMesh(builder, mat, ghost) {
  const g = builder.build();
  const mesh = new THREE.Mesh(g, mat);
  mesh.castShadow = !ghost;
  mesh.receiveShadow = !ghost;
  return mesh;
}

// Two-bone IK: returns middle joint position.
export function solveIK(a, t, l1, l2, pole, out) {
  const dir = _x.subVectors(t, a);
  let d = dir.length();
  if (d < 1e-5) { out.copy(a).add(pole); return out; }
  dir.divideScalar(d);
  d = Math.min(d, l1 + l2 - 1e-3);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
  const n = _y.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (n.lengthSq() < 1e-8) n.set(0, 1, 0);
  n.normalize();
  out.copy(a).addScaledVector(dir, along).addScaledVector(n, h);
  return out;
}

export class RiderModel {
  constructor(outfit, opts = {}) {
    this.outfit = outfit;
    this.ghost = !!opts.ghost;
    this.group = new THREE.Group();
    this.group.name = 'rider';
    this.j = {};
    for (const n of JOINTS) this.j[n] = new THREE.Vector3();
    this.fwd = new THREE.Vector3(0, 0, 1);
    this.build();
  }

  build() {
    const o = this.outfit;
    const ghost = this.ghost;
    const mat = ghost
      ? new THREE.MeshStandardMaterial({ color: 0xbfe6ff, emissive: 0x6ab8ff, emissiveIntensity: 0.6, transparent: true, opacity: 0.32, depthWrite: false, roughness: 0.5, flatShading: true })
      : stdMat({ rough: 0.78, env: 1.0 });
    const glossy = ghost ? mat : stdMat({ rough: 0.25, metal: 0.1, env: 1.5 });
    const J = new THREE.Color(o.jersey), J2 = new THREE.Color(o.jersey2), P = new THREE.Color(o.pants);
    const Hc = new THREE.Color(o.helmet), H2 = new THREE.Color(o.helmet2), Gl = new THREE.Color(o.gloves), Sh = new THREE.Color(o.shoes);
    const skin = new THREE.Color(0xe0b08a);
    const fab = (col) => (c, n) => col.clone().multiplyScalar(0.84 + Math.max(0, n.y) * 0.12 + n.z * 0.05);
    this.bones = {};

    // Torso (Y up the spine, Z forward, X left), origin at pelvis
    let b = new GeoBuilder(11);
    b.jitter = 0.03;
    b.tube([0, 0.02, 0], [0, 0.44, 0.0], 0.15, 0.185, fab(J), 9, { sz: 0.72, seg: 2 });
    b.tube([0, 0.2, 0], [0, 0.3, 0], 0.168, 0.176, fab(J2), 9, { sz: 0.73 });
    b.tube([0, 0.43, 0], [0, 0.5, 0], 0.17, 0.08, fab(J), 9, { sz: 0.7 });
    b.tube([0, 0.47, 0.0], [0, 0.53, 0.0], 0.06, 0.055, fab(J2), 8);
    // jersey number on the back
    b.box([0, 0.32, -0.13], [0.16, 0.12, 0.01], J2);
    // hydration pack
    b.box([0, 0.3, -0.16], [0.24, 0.3, 0.09], o.pack, [0.05, 0, 0], { displace: (v) => { v.x *= 1 - Math.abs(v.y) * 0.4; } });
    b.box([0, 0.22, -0.21], [0.18, 0.12, 0.03], shade(o.pack, 0.8), [0.05, 0, 0]);
    for (const s of [-1, 1]) {
      b.tube([s * 0.09, 0.44, -0.12], [s * 0.1, 0.42, 0.11], 0.016, 0.016, shade(o.pack, 0.7), 4);
      b.tube([s * 0.11, 0.18, -0.13], [s * 0.13, 0.16, 0.1], 0.014, 0.014, shade(o.pack, 0.7), 4);
    }
    b.tube([0.06, 0.42, 0.1], [0.08, 0.2, 0.14], 0.009, 0.009, 0x2a2a2a, 4);
    // shorts waist / hips
    b.tube([0, -0.1, 0], [0, 0.06, 0], 0.17, 0.155, fab(P), 9, { sz: 0.75 });
    b.tube([0, 0.02, 0], [0, 0.045, 0], 0.158, 0.158, shade(o.pants, 0.6), 9, { sz: 0.76 });
    this.bones.torso = { mesh: boneMesh(b, mat, ghost), a: 'pelvis', b: 'chest', len: LEN.torso, hint: 'fwd' };

    // Head (origin at neck base)
    b = new GeoBuilder(12);
    b.jitter = 0.03;
    b.tube([0, -0.02, 0], [0, 0.08, 0.01], 0.05, 0.05, skin, 6);
    const helm = (c, n) => {
      const col = (n.y > 0.55 ? H2 : Hc).clone().multiplyScalar(0.85 + Math.max(0, n.y) * 0.2);
      return col;
    };
    b.ico([0, 0.18, -0.01], 0.155, helm, 1, [0.95, 1.0, 1.12]);
    // chin bar
    for (let i = 0; i < 7; i++) {
      const a0 = -1.1 + (i / 7) * 2.2, a1 = -1.1 + ((i + 1) / 7) * 2.2;
      const r = 0.14;
      b.tube([Math.sin(a0) * r, 0.07, Math.cos(a0) * r + 0.02], [Math.sin(a1) * r, 0.07, Math.cos(a1) * r + 0.02], 0.035, 0.035, i === 3 ? H2 : Hc, 5);
    }
    // face opening shadow & goggles
    b.box([0, 0.15, 0.115], [0.17, 0.11, 0.04], 0x1a1614);
    b.box([0, 0.185, 0.145], [0.2, 0.065, 0.045], 0x2a2a2e);
    b.box([0, 0.185, 0.17], [0.17, 0.05, 0.01], 0xe8a03a);
    b.tube([-0.12, 0.19, 0.08], [0.12, 0.19, 0.08], 0.012, 0.012, H2, 4, { rotY: 0 });
    // visor peak
    b.box([0, 0.3, 0.12], [0.22, 0.02, 0.14], H2, [-0.25, 0, 0]);
    // vents
    for (let i = -1; i <= 1; i++) b.box([i * 0.05, 0.31, 0.03], [0.025, 0.012, 0.08], 0x1a1a1a, [-0.2, 0, 0]);
    this.bones.head = { mesh: boneMesh(b, mat, ghost), a: 'chest', b: 'head', len: 0.12, hint: 'fwd', anchorB: false };
    // goggle lens as glossy overlay
    const gl = new GeoBuilder(13);
    gl.box([0, 0.185, 0.176], [0.165, 0.044, 0.006], 0xffb84a);
    this.bones.lens = { mesh: boneMesh(gl, glossy, ghost), a: 'chest', b: 'head', len: 0.12, hint: 'fwd', follow: 'head' };

    const limb = (len, r0, r1, col, opts = {}) => {
      const lb = new GeoBuilder(14);
      lb.jitter = 0.03;
      lb.tube([0, 0, 0], [0, len, 0], r0, r1, fab(col), opts.sides || 7, { seg: 2 });
      return lb;
    };
    for (const s of ['L', 'R']) {
      // upper arm
      let ub = limb(LEN.upper, 0.058, 0.048, J);
      ub.tube([0, LEN.upper * 0.55, 0], [0, LEN.upper * 0.62, 0], 0.061, 0.06, fab(J2), 7);
      this.bones['up' + s] = { mesh: boneMesh(ub, mat, ghost), a: 'sh' + s, b: 'el' + s, len: LEN.upper, hint: 'arm' };
      // forearm + glove
      let fb = limb(LEN.fore * 0.78, 0.046, 0.036, J);
      fb.tube([0, LEN.fore * 0.75, 0], [0, LEN.fore, 0], 0.038, 0.034, Gl, 7);
      fb.box([0, LEN.fore + 0.045, 0.01], [0.075, 0.09, 0.05], Gl);
      fb.box([0, LEN.fore + 0.05, -0.025], [0.08, 0.04, 0.02], shade(o.gloves, 0.7));
      // elbow pad
      fb.ico([0, 0.0, -0.035], 0.05, 0x2a2a2e, 0, [1, 1.1, 0.7]);
      this.bones['fo' + s] = { mesh: boneMesh(fb, mat, ghost), a: 'el' + s, b: 'ha' + s, len: LEN.fore, hint: 'arm' };
      // thigh (baggy shorts)
      let tb = limb(LEN.thigh, 0.092, 0.07, P, { sides: 8 });
      tb.tube([0, LEN.thigh * 0.62, 0], [0, LEN.thigh * 0.8, 0], 0.08, 0.075, fab(shade(o.pants, 0.85)), 8);
      this.bones['th' + s] = { mesh: boneMesh(tb, mat, ghost), a: 'hip' + s, b: 'kn' + s, len: LEN.thigh, hint: 'leg' };
      // shin with knee pad and sock
      let sb = limb(LEN.shin, 0.056, 0.042, skin);
      sb.box([0, 0.06, 0.05], [0.11, 0.17, 0.05], 0x2a2a2e, null, { displace: (v) => { v.z += Math.cos(v.y * 8) * 0.01; } });
      sb.box([0, 0.06, 0.077], [0.07, 0.1, 0.01], J);
      sb.tube([0, LEN.shin * 0.55, 0], [0, LEN.shin, 0], 0.048, 0.043, J2, 7);
      this.bones['sh' + s] = { mesh: boneMesh(sb, mat, ghost), a: 'kn' + s, b: 'ft' + s, len: LEN.shin, hint: 'leg' };
      // shoe (origin at ankle, Z toward toe)
      const shb = new GeoBuilder(15);
      shb.box([0, -0.035, 0.06], [0.1, 0.075, 0.27], Sh, null, { displace: (v) => { if (v.z > 0.1) v.y -= (v.z - 0.1) * 0.25; } });
      shb.box([0, -0.078, 0.06], [0.105, 0.02, 0.28], 0x1a1a1a);
      shb.box([0, -0.01, 0.1], [0.07, 0.01, 0.12], shade(o.shoes, 1.25));
      this.bones['foot' + s] = { mesh: boneMesh(shb, mat, ghost), a: 'ft' + s, b: null, len: 0, hint: 'foot' };
    }
    for (const k in this.bones) this.group.add(this.bones[k].mesh);
  }

  // Place bone meshes given current world-space joints and reference frame vectors.
  apply(fwd, footFwd) {
    const j = this.j;
    const spine = _z.subVectors(j.chest, j.pelvis).normalize();
    for (const k in this.bones) {
      const bn = this.bones[k];
      const mesh = bn.mesh;
      if (bn.hint === 'foot') {
        // shoe: Y up-ish, Z toward toe along bike forward (or ragdoll shin derived)
        const toe = footFwd || fwd;
        _y.copy(UP);
        const zz = toe.clone().addScaledVector(_y, -toe.dot(_y)).normalize();
        const xx = new THREE.Vector3().crossVectors(_y, zz).normalize();
        _m.makeBasis(xx, _y, zz);
        mesh.quaternion.setFromRotationMatrix(_m);
        mesh.position.copy(j[bn.a]);
        continue;
      }
      if (k === 'head' || k === 'lens') {
        // neck base slightly above chest along spine, oriented by spine + forward
        const yy = spine.clone();
        const zz = fwd.clone().addScaledVector(yy, -fwd.dot(yy));
        if (zz.lengthSq() < 1e-6) zz.set(0, 0, 1);
        zz.normalize();
        // tilt head up to look ahead
        const look = zz.clone().multiplyScalar(0.55).add(UP.clone().multiplyScalar(0.0)).add(yy.clone().multiplyScalar(0.45)).normalize();
        const hy = UP.clone().lerp(yy, 0.35).normalize();
        const hz = look.clone().addScaledVector(hy, -look.dot(hy)).normalize();
        const hx = new THREE.Vector3().crossVectors(hy, hz).normalize();
        _m.makeBasis(hx, hy, hz);
        mesh.quaternion.setFromRotationMatrix(_m);
        mesh.position.copy(j.chest).addScaledVector(yy, 0.02);
        if (this.ragHead) {
          // ragdoll: orient toward head particle
          const hdir = new THREE.Vector3().subVectors(j.head, j.chest).normalize();
          const hz2 = fwd.clone().addScaledVector(hdir, -fwd.dot(hdir));
          if (hz2.lengthSq() < 1e-6) hz2.set(0, 0, 1);
          hz2.normalize();
          const hx2 = new THREE.Vector3().crossVectors(hdir, hz2).normalize();
          _m.makeBasis(hx2, hdir, hz2);
          mesh.quaternion.setFromRotationMatrix(_m);
        }
        continue;
      }
      const A = j[bn.a], B = j[bn.b];
      const yy = _y.subVectors(B, A);
      const len = yy.length();
      if (len < 1e-5) continue;
      yy.divideScalar(len);
      let ref;
      if (bn.hint === 'fwd') ref = fwd;
      else if (bn.hint === 'leg') ref = fwd;
      else ref = spine.clone().negate();
      const zz = _x.copy(ref).addScaledVector(yy, -ref.dot(yy));
      if (zz.lengthSq() < 1e-6) zz.set(1, 0, 0).addScaledVector(yy, -yy.x);
      zz.normalize();
      const xx = new THREE.Vector3().crossVectors(yy, zz);
      _m.makeBasis(xx, yy, zz);
      mesh.quaternion.setFromRotationMatrix(_m);
      mesh.position.copy(A);
      mesh.scale.set(1, bn.len ? len / bn.len : 1, 1);
    }
  }

  setVisible(v) {
    this.group.visible = v;
  }
}
