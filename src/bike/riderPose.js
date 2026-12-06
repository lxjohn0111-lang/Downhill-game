// Procedural riding animation: attack position, pedaling, crouch/extend,
// weight shifts and lean, solved with two-bone IK onto the bike.
import * as THREE from 'three';
import { solveIK, LEN, JOINTS } from './riderModel.js';
import { clamp, damp } from '../core/math.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const local = {};
for (const n of JOINTS) local[n] = new THREE.Vector3();

export function makeAnim() {
  return { stand: 1, crouch: 0, lean: 0, back: 0, air: 0, crank: Math.PI / 2, pedaling: false, steer: 0, wobble: 0 };
}

// Update smoothed animation parameters from physics/input.
export function animateFromPhysics(an, phys, inp, dt) {
  const pedaling = inp.throttle > 0.1 && phys.grounded;
  an.pedaling = pedaling;
  const sp = phys.speed;
  const standT = pedaling ? (sp < 7 ? 0.2 : 0.65) : 1;
  an.stand = damp(an.stand, standT, 4, dt);
  const susp = (phys.suspF + phys.suspR) / (2 * phys.travel);
  let crouchT = clamp(susp * 0.9, 0, 1) * 0.6 + phys.hopCharge * 0.75;
  if (!phys.grounded) crouchT = 0.15;
  an.crouch = damp(an.crouch, crouchT, 10, dt);
  an.back = damp(an.back, inp.brake > 0 ? 0.8 : !phys.grounded && inp.lean < 0 ? 0.6 : 0, 5, dt);
  an.air = damp(an.air, phys.grounded ? 0 : 1, 6, dt);
  an.lean = damp(an.lean, phys.lean * 0.9, 6, dt);
  an.steer = phys.steer;
  if (pedaling) {
    const cad = Math.max(5.5, Math.abs(phys.fwdSpeed) / 0.36 * 0.42);
    an.crank += cad * dt;
  } else {
    // settle to level pedals (left forward) when coasting
    const target = Math.round((an.crank - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2;
    an.crank = damp(an.crank, target, 6, dt);
  }
}

// Compute world-space joints for rider on bike.
export function poseRider(rider, bike, an) {
  const saddle = bike.saddle;
  const stand = an.stand, crouch = an.crouch, back = an.back;
  // pelvis
  _a.set(0, saddle.y + 0.06, saddle.z + 0.03);
  _b.set(0, 0.95 - crouch * 0.26 + an.air * 0.02, -0.15 - back * 0.17);
  local.pelvis.copy(_a).lerp(_b, stand);
  local.pelvis.x += an.lean * 0.12;
  // spine
  _a.set(0, 0.78, 0.62).normalize();
  _b.set(0, 0.52 + an.air * 0.12 - crouch * 0.1 + back * 0.15, 0.86 - back * 0.25).normalize();
  _c.copy(_a).lerp(_b, stand);
  _c.x += an.lean * 0.3;
  _c.normalize();
  local.chest.copy(local.pelvis).addScaledVector(_c, LEN.torso);
  local.head.copy(local.chest).addScaledVector(_c, 0.1).add(_a.set(0, 0.2, 0.08));
  for (const s of [1, -1]) {
    const S = s > 0 ? 'L' : 'R';
    const sh = local['sh' + S].copy(local.chest).add(_a.set(s * 0.185, -0.04, -0.02));
    const ha = bike.gripLocal(s, an.steer, local['ha' + S]);
    _pole.set(s * 0.75, -0.3, -0.45);
    solveIK(sh, ha, LEN.upper, LEN.fore, _pole, local['el' + S]);
    const hip = local['hip' + S].copy(local.pelvis).add(_a.set(s * 0.1, -0.06, 0.02));
    const ft = bike.pedalLocal(s, an.crank, local['ft' + S]);
    ft.y += 0.075;
    ft.z -= 0.03;
    _pole.set(s * 0.22, 0.1, 1);
    solveIK(hip, ft, LEN.thigh, LEN.shin, _pole, local['kn' + S]);
  }
  bike.root.updateWorldMatrix(true, false);
  const M = bike.root.matrixWorld;
  for (const n of JOINTS) rider.j[n].copy(local[n]).applyMatrix4(M);
  _fwd.set(0, 0, 1).transformDirection(M);
  rider.ragHead = false;
  rider.apply(_fwd, _fwd);
}
