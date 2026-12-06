// Builds a complete playable level for a trail definition.
import * as THREE from 'three';
import { BIOMES } from '../game/config.js';
import { Landscape, Trail } from './trail.js';
import { Terrain, SURF } from './terrain.js';
import { Sky } from './sky.js';
import { G, stdMat } from '../render/materials.js';
import { scatterLevel, Colliders } from './scatter.js';
import * as P from './props.js';
import { buildWater } from './water.js';
import { Particles, Debris, TireTracks, Ambient, FallingLeaves, Birds, Butterflies } from './fx.js';
import { mulberry32, smoothstep } from '../core/math.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

export class Level {
  constructor(def, quality, renderer) {
    this.def = def;
    this.biome = BIOMES[def.biome];
    this.quality = quality;
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.time = 0;
  }

  async build(progress = () => {}) {
    const def = this.def, biome = this.biome, scene = this.scene;
    progress(0.05, 'Surveying the mountain');
    await tick();
    this.land = new Landscape(def, biome);
    this.trail = new Trail(def, biome, this.land);
    progress(0.15, 'Shaping terrain');
    await tick();
    this.terrain = new Terrain(this.trail, this.land, biome);
    const colliders = new Colliders(6);
    colliders.push = (c) => colliders.add(c);
    this.colliders = colliders;
    const batch = new P.StaticBatcher(80);
    const ctx = {
      def, biome, scene, trail: this.trail, terrain: this.terrain, batch, colliders, quality: this.quality,
      flags: [], spectators: [], smoke: [],
    };
    this.ctx = ctx;
    progress(0.35, 'Building trail features');
    await tick();
    for (const f of this.trail.features) {
      switch (f.type) {
        case 'kicker':
        case 'stepdown': P.buildKicker(ctx, f); break;
        case 'drop': P.buildDrop(ctx, f); break;
        case 'rockgarden': P.buildRockGarden(ctx, f); break;
        case 'log': P.buildLog(ctx, f); break;
        case 'bridge': P.buildBridge(ctx, f); break;
        case 'boardwalk': P.buildBoardwalk(ctx, f); break;
        default: break;
      }
    }
    // corner fences + arrow signs on tight turns
    const tr = this.trail;
    let s = 40;
    while (s < tr.L - 30) {
      if (Math.abs(tr.k[s]) > 0.09) {
        let e = s;
        while (e < tr.n - 1 && Math.abs(tr.k[e]) > 0.06) e++;
        const side = tr.k[s] > 0 ? -1 : 1;
        if (e - s > 6) {
          P.buildCornerFence(ctx, s - 2, e + 2, side);
          P.buildSign(ctx, s - 14, tr.pointAt(s).hw + 1.1, tr.k[s] > 0 ? 'left' : 'right');
        }
        s = e + 10;
      } else s += 2;
    }
    this.checkpoints = tr.checkpoints.map((cp) => new P.Checkpoint(ctx, cp));
    this.relic = new P.Relic(ctx, tr.relic);
    P.buildStart(ctx);
    P.buildFinish(ctx);
    this.finish = ctx.finish;
    // a couple of cabins as landmarks
    const rng = mulberry32(def.seed + 77);
    for (let i = 0; i < 2; i++) {
      for (let a = 0; a < 40; a++) {
        const sc = rng.range(tr.L * 0.15, tr.L * 0.9);
        const p = tr.pointAt(sc);
        const side = rng.sign();
        const off = rng.range(14, 24);
        const x = p.x - Math.cos(p.a) * off * side, z = p.z + Math.sin(p.a) * off * side;
        if (this.terrain.trailInfoAt(x, z).d < 11) continue;
        const e = 3;
        const sl = Math.abs(this.terrain.heightAt(x + e, z) - this.terrain.heightAt(x - e, z)) + Math.abs(this.terrain.heightAt(x, z + e) - this.terrain.heightAt(x, z - e));
        if (sl > 2.6) continue;
        P.buildCabin(ctx, x, z, p.a + (side > 0 ? -Math.PI / 2 : Math.PI / 2) + rng.range(-0.3, 0.3));
        break;
      }
    }
    progress(0.5, 'Growing the forest');
    await tick();
    this.pools = scatterLevel(ctx);
    progress(0.72, 'Laying the dirt');
    await tick();
    this.terrain.buildMeshes(scene, this.quality);
    this.terrain.buildTrailRibbon(scene);
    this.water = buildWater(ctx);
    P.buildFlags(ctx);
    const glowMat = stdMat({ emissive: 0xffb060, emissiveIntensity: 3.5, vc: true, rough: 0.5 });
    this.staticMeshes = batch.build(scene, { std: stdMat({ rough: 0.85, fade: false }), glow: glowMat });
    progress(0.85, 'Painting the sky');
    await tick();
    this.setupLighting();
    this.setupFX();
    this.buildSpectators(ctx.spectators);
    this.smokeEmitters = ctx.smoke;
    progress(0.95, 'Warming up');
    await tick();
    return this;
  }

  setupLighting() {
    const b = this.biome, scene = this.scene;
    const el = (b.sun.elev * Math.PI) / 180, az = (b.sun.azim * Math.PI) / 180;
    this.sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
    G.uSunDir.value.copy(this.sunDir);
    G.uFogColor.value.set(b.fog.color);
    G.uFogSunColor.value.set(b.fog.sunColor);
    G.uFogDensity.value = b.fog.density * (this.quality.fogMul || 1);
    G.uFogFalloff.value = b.fog.heightFalloff;
    G.uFogBase.value = this.trail.h[Math.floor(this.trail.n * 0.5)] + b.fog.base;
    const sun = new THREE.DirectionalLight(b.sun.color, b.sun.intensity);
    sun.castShadow = true;
    const ss = this.quality.shadowSize;
    sun.shadow.mapSize.set(ss, ss);
    const ext = this.quality.shadowExtent;
    const cam = sun.shadow.camera;
    cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext;
    cam.near = 1; cam.far = 400;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.05;
    sun.shadow.radius = 2.5;
    scene.add(sun);
    scene.add(sun.target);
    this.sun = sun;
    this.sky = new Sky(b);
    this.sky.setSun(this.sunDir);
    scene.add(this.sky.mesh);
    try {
      this.env = this.sky.buildEnv(this.renderer);
      scene.environment = this.env;
      scene.environmentIntensity = b.ambient * 0.95;
    } catch (e) {
      console.warn('env failed', e);
    }
    const hemi = new THREE.HemisphereLight(b.sky.zenith, b.palette.grass[0], 0.5 * b.ambient);
    scene.add(hemi);
    this.hemi = hemi;
  }

  setupFX() {
    const scene = this.scene, b = this.biome;
    this.dust = new Particles(scene, 900, false, 0.15);
    this.sparkle = new Particles(scene, 400, true, 0.0);
    this.debris = new Debris(scene, this.terrain, 260);
    this.tracks = new TireTracks(scene, 700);
    this.tracks.setColor(b.id === 'frost' ? 0x8a94a8 : b.id === 'ember' ? 0x6a3a22 : 0x2e1d12);
    const amb = { pollen: 'pollen', dust: 'dust', snow: 'snow', leaves: 'pollen' }[b.particles];
    this.ambient = new Ambient(scene, amb, Math.round((amb === 'snow' ? 1400 : 600) * this.quality.particleMul));
    if (b.particles === 'leaves') this.leaves = new FallingLeaves(scene, [0xd8702a, 0xe8b03a, 0xb8401f, 0xc8a02a], Math.round(160 * this.quality.particleMul));
    this.birds = new Birds(scene, b.id === 'ember' ? 5 : 9);
    if (b.id === 'pinecrest' || b.id === 'fogwood') this.butterflies = new Butterflies(scene, this.terrain, b.id === 'pinecrest' ? 16 : 8);
  }

  buildSpectators(list) {
    if (!list.length) return;
    const variants = 6;
    this.crowd = [];
    const mat = stdMat({ rough: 0.85 });
    for (let v = 0; v < variants; v++) {
      const items = list.filter((_, i) => i % variants === v);
      if (!items.length) continue;
      const im = new THREE.InstancedMesh(P.personGeo(v * 31 + 5, v % 3 === 0 ? 'stand' : 'cheer'), mat, items.length);
      im.castShadow = true;
      im.receiveShadow = true;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(im);
      this.crowd.push({ im, items });
    }
    this.crowdExcite = 0;
  }

  updateShadowCamera(focus, camera) {
    const sun = this.sun;
    const dirXZ = new THREE.Vector3();
    camera.getWorldDirection(dirXZ);
    dirXZ.y = 0;
    dirXZ.normalize();
    const center = focus.clone().addScaledVector(dirXZ, this.quality.shadowExtent * 0.45);
    // snap to shadow texel grid to avoid shimmering
    const texel = (this.quality.shadowExtent * 2) / this.quality.shadowSize;
    const lightZ = this.sunDir.clone().negate();
    const lightX = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), lightZ).normalize();
    const lightY = new THREE.Vector3().crossVectors(lightZ, lightX);
    const px = Math.round(center.dot(lightX) / texel) * texel;
    const py = Math.round(center.dot(lightY) / texel) * texel;
    const pz = center.dot(lightZ);
    const snapped = lightX.multiplyScalar(px).add(lightY.multiplyScalar(py)).add(lightZ.multiplyScalar(pz));
    sun.target.position.copy(snapped);
    sun.position.copy(snapped).addScaledVector(this.sunDir, 160);
    sun.target.updateMatrixWorld();
  }

  update(dt, camera, focus, frustum) {
    this.time += dt;
    const t = this.time;
    G.uTime.value = t;
    this.sky.update(camera, t);
    this.updateShadowCamera(focus, camera);
    // vegetation culling (staggered)
    this._poolTick = (this._poolTick || 0) + 1;
    for (let i = 0; i < this.pools.length; i++) {
      if ((i + this._poolTick) % 2 === 0 || this._forcePools) this.pools[i].update(camera.position, frustum, focus, this.quality.drawDist);
    }
    this._forcePools = false;
    // terrain chunk distance culling
    const cp = camera.position;
    const maxD = 420 * this.quality.drawDist;
    for (const m of this.terrain.chunks) {
      const c = m.userData.center;
      const dx = c.x - cp.x, dz = c.z - cp.z;
      m.visible = dx * dx + dz * dz < maxD * maxD;
    }
    this.dust.update(dt);
    this.sparkle.update(dt);
    this.debris.update(dt);
    this.tracks.update(dt);
    this.ambient.update(dt, focus);
    if (this.leaves) this.leaves.update(dt, focus, this.terrain);
    this.birds.update(dt, focus);
    if (this.butterflies) this.butterflies.update(dt, focus);
    this.relic.update(t);
    // smoke
    this._smokeT = (this._smokeT || 0) + dt;
    if (this._smokeT > 0.18) {
      this._smokeT = 0;
      for (const e of this.smokeEmitters) {
        if (e.distanceTo(focus) > 140) continue;
        this.dust.emit(e.x, e.y, e.z, 0.3 + Math.random() * 0.2, 0.9, 0.1, 5, 0.6, 3.2, 0.75, 0.74, 0.72, 0.35, -0.05, 0.2);
      }
    }
    // crowd
    if (this.crowd) {
      const fdist = Math.hypot(focus.x - this.finish.x, focus.z - this.finish.z);
      const excite = Math.max(this.crowdExcite, smoothstep(60, 15, fdist));
      if (fdist < 120) {
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
        for (const { im, items } of this.crowd) {
          items.forEach((it, i) => {
            const hop = Math.max(0, Math.sin(t * (6 + (it.seed % 4)) + it.phase)) * 0.18 * excite;
            e.set(0, it.yaw + Math.sin(t * 1.5 + it.phase) * 0.15, Math.sin(t * 3 + it.phase) * 0.05 * excite);
            q.setFromEuler(e);
            m.compose(p.set(it.x, it.y + hop - 0.03, it.z), q, s);
            im.setMatrixAt(i, m);
          });
          im.instanceMatrix.needsUpdate = true;
          im.computeBoundingSphere();
        }
      }
    }
  }

  // Effects helpers used by gameplay
  surfaceDustColor(surf) {
    const b = this.biome;
    const c = new THREE.Color();
    if (surf === SURF.SNOW || surf === SURF.PACK) return c.set(0xf4f6fa);
    if (surf === SURF.WATER) return c.set(0xdaeef6);
    if (surf === SURF.SAND) return c.set(b.palette.sand);
    if (surf === SURF.GRASS || surf === SURF.LOAM) return c.set(b.palette.dirt[1]).lerp(new THREE.Color(b.palette.grass[0]), 0.4);
    return c.set(b.palette.dirt[2]);
  }

  dispose() {
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        ms.forEach((m) => { if (m.map) m.map.dispose(); if (!m.userData.shared) m.dispose(); });
      }
    });
    if (this.env) this.env.dispose();
  }
}
