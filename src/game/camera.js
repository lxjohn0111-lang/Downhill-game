// Cinematic chase camera with speed-based framing, terrain clearance, shake,
// and special modes for crashes, the finish and the garage.
import * as THREE from 'three';
import { clamp, damp, dampAngle, lerp, Noise } from '../core/math.js';

export class ChaseCam {
  constructor(camera, terrain) {
    this.cam = camera;
    this.terrain = terrain;
    this.yaw = 0;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.shake = 0;
    this.noise = new Noise(42);
    this.t = 0;
    this.mode = 'ride';
    this.modeT = 0;
    this.dist = 9.5;
    this.height = 5.2;
    this.fov = 50;
    this.orbit = 0;
    this.shakeEnabled = true;
  }

  setTerrain(t) { this.terrain = t; }

  reset(focus, yaw) {
    this.yaw = yaw;
    this.look.copy(focus);
    this.pos.set(focus.x - Math.sin(yaw) * this.dist, focus.y + this.height, focus.z - Math.cos(yaw) * this.dist);
    this.cam.position.copy(this.pos);
    this.cam.lookAt(this.look);
  }

  setMode(m) {
    if (this.mode === m) return;
    this.mode = m;
    this.modeT = 0;
    if (m === 'finish' || m === 'garage' || m === 'crash') this.orbit = this.yaw;
  }

  addShake(a) {
    this.shake = Math.min(1.5, this.shake + a);
  }

  update(dt, s) {
    this.t += dt;
    this.modeT += dt;
    const focus = s.focus;
    let targetPos = new THREE.Vector3();
    let targetLook = new THREE.Vector3();
    let fovT = 50;
    let posLambda = 5.5, lookLambda = 9;
    if (this.mode === 'ride' || this.mode === 'intro') {
      const sp = s.speed;
      const velYaw = sp > 2.5 ? Math.atan2(s.vel.x, s.vel.z) : s.yaw;
      // blend heading with velocity; trail direction gives anticipation
      let tYaw = velYaw;
      if (s.trailYaw !== undefined) tYaw = dampAngle(velYaw, s.trailYaw, 1, 0.35);
      this.yaw = dampAngle(this.yaw, tYaw, s.air ? 1.0 : 2.0, dt);
      const dist = lerp(8.4, 11.5, clamp(sp / 22, 0, 1));
      const height = lerp(4.4, 5.9, clamp(sp / 22, 0, 1)) + (s.air ? 0.6 : 0);
      this.dist = damp(this.dist, dist, 2, dt);
      this.height = damp(this.height, height, 2, dt);
      const dx = Math.sin(this.yaw), dz = Math.cos(this.yaw);
      targetPos.set(focus.x - dx * this.dist, focus.y + this.height, focus.z - dz * this.dist);
      const ahead = clamp(sp * 0.32, 0, 6);
      targetLook.set(focus.x + dx * ahead, focus.y + 0.6 - ahead * 0.08, focus.z + dz * ahead);
      fovT = 48 + clamp(sp, 0, 25) * 0.42;
      if (this.mode === 'intro') {
        const k = clamp(1 - this.modeT / 2.6, 0, 1);
        const e = k * k * (3 - 2 * k);
        targetPos.y += e * 16;
        targetPos.x -= dx * e * 12;
        targetPos.z -= dz * e * 12;
        posLambda = 3;
        if (this.modeT > 2.6) this.mode = 'ride';
      }
    } else if (this.mode === 'crash') {
      this.orbit += dt * 0.25;
      const r = 7.5;
      targetPos.set(focus.x - Math.sin(this.orbit) * r, focus.y + 4.0, focus.z - Math.cos(this.orbit) * r);
      targetLook.copy(focus);
      fovT = 46;
      posLambda = 2.5;
      lookLambda = 6;
    } else if (this.mode === 'finish') {
      this.orbit += dt * 0.35;
      const r = 6.5;
      targetPos.set(focus.x + Math.sin(this.orbit) * r, focus.y + 2.4, focus.z + Math.cos(this.orbit) * r);
      targetLook.copy(focus).add(new THREE.Vector3(0, 0.8, 0));
      fovT = 44;
      posLambda = 1.8;
    } else if (this.mode === 'garage') {
      this.orbit += dt * 0.3;
      const r = 3.6;
      targetPos.set(focus.x + Math.sin(this.orbit) * r, focus.y + 1.3, focus.z + Math.cos(this.orbit) * r);
      targetLook.copy(focus).add(new THREE.Vector3(0, 0.55, 0));
      fovT = 40;
      posLambda = 3;
      // keep the bike in the free part of the screen beside the side panel
      const ndc = this.garageNdcX || 0;
      if (ndc) {
        const dx = focus.x - targetPos.x, dz = focus.z - targetPos.z;
        const dist = Math.hypot(dx, dz) || 1;
        const shift = -ndc * Math.tan((fovT * Math.PI) / 360) * this.cam.aspect * dist;
        targetLook.x += (-dz / dist) * shift;
        targetLook.z += (dx / dist) * shift;
      }
    }
    // terrain clearance
    if (this.terrain) {
      const gh = this.terrain.heightAt(targetPos.x, targetPos.z);
      const minH = this.mode === 'garage' ? 0.5 : 1.8;
      if (targetPos.y < gh + minH) targetPos.y = gh + minH;
    }
    this.pos.x = damp(this.pos.x, targetPos.x, posLambda, dt);
    this.pos.y = damp(this.pos.y, targetPos.y, posLambda * 1.2, dt);
    this.pos.z = damp(this.pos.z, targetPos.z, posLambda, dt);
    if (this.terrain) {
      const gh = this.terrain.heightAt(this.pos.x, this.pos.z);
      if (this.pos.y < gh + 0.6) this.pos.y = gh + 0.6;
    }
    this.look.x = damp(this.look.x, targetLook.x, lookLambda, dt);
    this.look.y = damp(this.look.y, targetLook.y, lookLambda, dt);
    this.look.z = damp(this.look.z, targetLook.z, lookLambda, dt);
    this.fov = damp(this.fov, fovT, 2.5, dt);
    // shake
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const rumble = this.mode === 'ride' ? clamp((s.speed - 8) / 20, 0, 1) * 0.04 * (s.air ? 0 : 1) : 0;
    const amp = (this.shake * this.shake * 0.35 + rumble) * (this.shakeEnabled ? 1 : 0);
    const n1 = this.noise.noise2(this.t * 18, 0.5), n2 = this.noise.noise2(this.t * 18, 7.3), n3 = this.noise.noise2(this.t * 14, 3.1);
    this.cam.position.set(this.pos.x + n1 * amp, this.pos.y + n2 * amp, this.pos.z + n3 * amp);
    this.cam.lookAt(this.look.x + n2 * amp * 0.5, this.look.y + n3 * amp * 0.5, this.look.z + n1 * amp * 0.5);
    if (Math.abs(this.cam.fov - this.fov) > 0.01) {
      this.cam.fov = this.fov;
      this.cam.updateProjectionMatrix();
    }
  }
}
