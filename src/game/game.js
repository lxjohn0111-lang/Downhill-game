// Game state machine: loading, riding, crashing, checkpoints, finish,
// results, menus, saving, ghosts, effects, audio and CrazyGames hooks.
import * as THREE from 'three';
import { Level } from '../world/level.js';
import { BikePhysics, SURFACES } from '../bike/physics.js';
import { BikeModel, WHEEL_R } from '../bike/bikeModel.js';
import { RiderModel, JOINTS } from '../bike/riderModel.js';
import { Ragdoll } from '../bike/ragdoll.js';
import { makeAnim, animateFromPhysics, poseRider } from '../bike/riderPose.js';
import { ChaseCam } from './camera.js';
import { GhostRecorder, GhostPlayer } from './ghost.js';
import { Input } from './input.js';
import { AudioEngine } from '../audio/audio.js';
import { UI, unlockText } from '../ui/ui.js';
import { Save } from '../core/save.js';
import { SDK } from '../core/sdk.js';
import { TRAILS, BIKES, PAINTS, OUTFITS, BIOMES, DIFF_NAMES, trailById } from './config.js';
import { QUALITY, autoPreset } from './quality.js';
import { G } from '../render/materials.js';
import { SURF } from '../world/terrain.js';
import { clamp, damp, lerp, formatTime } from '../core/math.js';

const CRASH_WORDS = ['Ouch!', 'Bail!', 'Yard sale!', 'Wipeout!', 'Oof!', 'Over the bars!', 'Dirt nap!'];
const SOFT = new Set([SURF.DIRT, SURF.LOAM, SURF.SAND, SURF.SNOW, SURF.PACK, SURF.GRASS]);
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _g = { h: 0, surf: 0 };
const _ghostState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, lean: 0, crank: 0, done: false };
const _pose = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), up: new THREE.Vector3() };
const _col = new THREE.Color();

export class Game {
  constructor(renderer, post) {
    this.renderer = renderer;
    this.post = post;
    this.camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1500);
    this.input = new Input();
    this.audio = new AudioEngine();
    this.ui = new UI(this);
    this.state = 'loading';
    this.anim = makeAnim();
    this.frustum = new THREE.Frustum();
    this._pm = new THREE.Matrix4();
    this.focus = new THREE.Vector3();
    this.timeScale = 1;
    this.slowmo = 0;
    this.time = 0;
    this.runTime = 0;
    this.wheelAngle = 0;
    this.fx = { desat: 0, flash: 0, fade: 0 };
    this.hintsShown = new Set();
    this.adPlaying = false;
    this.renderScale = 1;
    this.perf = { acc: 0, n: 0, slowT: 0, fastT: 0 };
    this.def = TRAILS[0];
  }

  // ---------------------------------------------------------------- boot
  async boot() {
    Save.load();
    const st = Save.data.settings;
    this.applyQuality(st.quality, true);
    this.audio.setVolumes(st.sfx, st.music);
    SDK.onSettings(() => this.updateMute());
    SDK.onAd((playing) => {
      this.adPlaying = playing;
      this.updateMute();
    });
    const gesture = () => this.onUserGesture();
    window.addEventListener('pointerdown', gesture);
    window.addEventListener('keydown', gesture);
    window.addEventListener('touchstart', gesture, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (['ready', 'riding', 'crashed'].includes(this.state)) this.pause();
        this.audio.setMuted(true);
        Save.save();
      } else this.updateMute();
    });
    window.addEventListener('pagehide', () => Save.save());
    let id = Save.data.lastTrail;
    if (!trailById(id) || !Save.isTrailUnlocked(id)) id = 'pc1';
    await this.loadTrail(id, true);
  }

  onUserGesture() {
    const first = !this.audio.ctx;
    this.audio.init();
    if (first) {
      this.audio.setBiome(this.level ? this.level.biome : null);
      this.updateMute();
    }
  }

  updateMute() {
    this.audio.setMuted(this.adPlaying || SDK.platformMuted || document.hidden);
  }

  // ------------------------------------------------------------- quality
  applyQuality(setting, initial = false) {
    const id = setting === 'auto' ? autoPreset() : setting;
    this.autoQuality = setting === 'auto';
    const preset = QUALITY[id] || QUALITY.high;
    if (!this.q) this.q = { ...preset };
    else Object.assign(this.q, preset);
    this.renderScale = 1;
    this.applyResolution();
    this.post.setQuality(this.q);
    if (!initial && this.level) {
      // live-apply what can be changed without rebuilding the trail
      const L = this.level;
      const sun = L.sun;
      const ext = this.q.shadowExtent;
      const c = sun.shadow.camera;
      c.left = -ext; c.right = ext; c.top = ext; c.bottom = -ext;
      c.updateProjectionMatrix();
      if (sun.shadow.mapSize.x !== this.q.shadowSize) {
        sun.shadow.mapSize.set(this.q.shadowSize, this.q.shadowSize);
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      }
      G.uFogDensity.value = L.biome.fog.density * this.q.fogMul;
      L._forcePools = true;
    }
  }

  applyResolution() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.q.pixelRatio) * this.renderScale;
    this.renderer.setPixelRatio(dpr);
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    const pr = this.renderer.getPixelRatio();
    this.post.setSize(w * pr, h * pr);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.cam && this.cam.mode === 'garage') this.frameGarage();
    // particle size scale follows the viewport height
    if (this.level) for (const p of [this.level.dust, this.level.sparkle]) p.uniforms.uScale.value = h * pr * 0.9;
  }

  // Dynamic resolution for "auto" quality.
  perfTick(rawDt) {
    if (!this.autoQuality || this.state !== 'riding') return;
    const p = this.perf;
    p.acc = p.acc * 0.95 + rawDt * 0.05;
    if (p.acc > 1 / 42) { p.slowT += rawDt; p.fastT = 0; } else if (p.acc < 1 / 57) { p.fastT += rawDt; p.slowT = 0; } else { p.slowT = 0; p.fastT = 0; }
    if (p.slowT > 2.0) {
      p.slowT = 0;
      if (this.renderScale > 0.62) {
        this.renderScale = Math.max(0.6, this.renderScale - 0.12);
        this.applyResolution();
      } else if (this.q.dof || this.q.msaa > 0) {
        this.q.dof = false;
        this.q.msaa = Math.max(0, this.q.msaa - 2);
        this.post.setQuality(this.q);
      } else if (this.q.bloom) {
        this.q.bloom = false;
        this.post.setQuality(this.q);
      }
    } else if (p.fastT > 6 && this.renderScale < 1) {
      p.fastT = 0;
      this.renderScale = Math.min(1, this.renderScale + 0.06);
      this.applyResolution();
    }
  }

  // ---------------------------------------------------------- level load
  currentBikeDef() {
    const id = Save.data.tryBike || Save.data.bike;
    return BIKES.find((b) => b.id === id) || BIKES[0];
  }

  async loadTrail(id, first = false) {
    this.state = 'loading';
    SDK.gameplayStop();
    SDK.loadingStart();
    this.ui.close();
    this.ui.showHUD(false);
    if (!first) this.ui.showLoading();
    await new Promise((r) => setTimeout(r, 40));
    if (this.level) {
      this.level.dispose();
      this.level = null;
    }
    const def = trailById(id);
    this.def = def;
    Save.data.lastTrail = id;
    Save.save();
    const level = new Level(def, this.q, this.renderer);
    await level.build((p, t) => this.ui.setLoading(p * 0.92, t));
    this.level = level;
    this.phys = new BikePhysics(level.terrain, level.colliders, this.currentBikeDef());
    this.ragdoll = new Ragdoll(level.terrain, level.colliders);
    if (!this.cam) this.cam = new ChaseCam(this.camera, level.terrain);
    else this.cam.setTerrain(level.terrain);
    this.cam.shakeEnabled = Save.data.settings.shake;
    this.buildPlayerModels();
    this.setupGhost();
    this.audio.setBiome(level.biome);
    const gr = level.biome.grade;
    const pp = this.post.params;
    pp.lift.set(...gr.lift);
    pp.gamma.set(...gr.gamma);
    pp.gain.set(...gr.gain);
    pp.saturation = gr.sat;
    pp.contrast = gr.contrast;
    pp.exposure = level.biome.exposure;
    this.resize();
    this.resetRun(true);
    // warm up: populate instanced pools and compile every shader before showing the world
    this.ui.setLoading(0.95, 'Warming up');
    await new Promise((r) => setTimeout(r, 0));
    this.updateCameraAndWorld(0.016, true);
    try {
      if (this.renderer.compileAsync) await this.renderer.compileAsync(level.scene, this.camera);
      else this.renderer.compile(level.scene, this.camera);
    } catch (e) { /* ignore */ }
    this.post.render(level.scene, this.camera, 0);
    this.ui.setLoading(1, 'Ready');
    SDK.loadingStop();
    this.ui.hideLoading();
    this.ui.showHUD(true);
    this.state = 'ready';
    SDK.gameplayStart();
  }

  buildPlayerModels() {
    const scene = this.level.scene;
    if (this.bike) { this.bike.group.removeFromParent(); disposeGroup(this.bike.group); }
    if (this.rider) { this.rider.group.removeFromParent(); disposeGroup(this.rider.group); }
    const paint = PAINTS.find((p) => p.id === Save.data.paint) || PAINTS[0];
    const outfit = OUTFITS.find((o) => o.id === Save.data.outfit) || OUTFITS[0];
    this.bike = new BikeModel(this.currentBikeDef(), paint);
    this.rider = new RiderModel(outfit);
    scene.add(this.bike.group);
    scene.add(this.rider.group);
    if (this.phys) this.poseFromPhysics(0, { steer: 0, throttle: 0, brake: 0, lean: 0 });
  }

  setupGhost() {
    if (this.ghost) {
      this.ghost.bike.group.removeFromParent();
      this.ghost.rider.group.removeFromParent();
      disposeGroup(this.ghost.bike.group);
      disposeGroup(this.ghost.rider.group);
      this.ghost = null;
    }
    const enc = Save.loadGhost(this.def.id);
    if (!enc) return;
    const tr = this.level.trail;
    const player = new GhostPlayer(enc, { x: tr.x[0], y: tr.h[0], z: tr.z[0] });
    if (!player.ok) return;
    const bike = new BikeModel(BIKES[0], PAINTS[0]);
    const mat = new THREE.MeshStandardMaterial({ color: 0xbfe6ff, emissive: 0x6ab8ff, emissiveIntensity: 0.6, transparent: true, opacity: 0.28, depthWrite: false, roughness: 0.5, flatShading: true });
    bike.group.traverse((o) => { if (o.isMesh) { o.material = mat; o.castShadow = false; o.receiveShadow = false; } });
    const rider = new RiderModel(OUTFITS[0], { ghost: true });
    this.level.scene.add(bike.group, rider.group);
    this.ghost = { player, bike, rider, anim: makeAnim(), wheel: 0 };
    this.ghost.anim.stand = 1;
    const vis = Save.data.settings.ghost;
    bike.group.visible = vis;
    rider.group.visible = vis;
  }

  // -------------------------------------------------------------- run flow
  resetRun(intro = false) {
    const L = this.level, tr = L.trail;
    const sp = tr.pointAt(1.2);
    this.phys.reset(sp.x, sp.z, sp.a, 0);
    this.runTime = 0;
    this.started = false;
    this.crashes = 0;
    this.cpIndex = -1;
    this.progress = 1.2;
    this.candS = 0;
    this.candT = 0;
    this.trailD = 0;
    this.splits = [];
    this.relicThisRun = false;
    this.oobT = 0;
    this.timeScale = 1;
    this.slowmo = 0;
    this.finishT = 0;
    this.featureHints = new Set();
    L.checkpoints.forEach((c) => c.reset());
    L.relic.reset();
    L.tracks.clear();
    L.dust.clear();
    L.debris.clear();
    L.crowdExcite = 0;
    this.ragdoll.active = false;
    this.anim = makeAnim();
    this.wheelAngle = 0;
    this.recorder = new GhostRecorder({ x: tr.x[0], y: tr.h[0], z: tr.z[0] });
    this.poseFromPhysics(0, { steer: 0, throttle: 0, brake: 0, lean: 0 });
    this.focus.copy(this.phys.pos).y += 0.9;
    this.cam.reset(this.focus, sp.a);
    this.cam.setMode(intro ? 'intro' : 'ride');
    this.ui.setTrail(this.def);
    this.ui.setTime(0);
    this.ui.setCrashes(0);
    this.ui.setCheckpoints(L.checkpoints.length, 0);
    this.ui.setRelic(false);
    this.ui.split(null);
    this.ui.message(this.def.name, `${DIFF_NAMES[this.def.diff]} · ${BIOMES[this.def.biome].name}`, intro ? 2.8 : 1.6);
    this.ui.hint(this.ui.controlsHint());
    this.state = 'ready';
    this.fx.fade = intro ? 1 : 0.6;
  }

  restart() {
    if (!this.level) return;
    this.ui.close();
    this.ui.showHUD(true);
    this.resetRun(false);
    SDK.gameplayStart();
  }

  async retry() {
    this.ui.close();
    await this.adBreak();
    this.restart();
  }

  nextTrailId() {
    const i = TRAILS.findIndex((t) => t.id === this.def.id);
    for (let j = i + 1; j < TRAILS.length; j++) if (Save.isTrailUnlocked(TRAILS[j].id)) return TRAILS[j].id;
    return null;
  }

  async nextTrail() {
    const id = this.nextTrailId();
    if (!id) return this.retry();
    this.ui.close();
    await this.adBreak();
    await this.loadTrail(id);
  }

  async selectTrail(id) {
    if (!Save.isTrailUnlocked(id)) return;
    if (id === this.def.id && this.state !== 'results') {
      this.restart();
      return;
    }
    Save.data.tryBike = null;
    this.ui.close();
    await this.adBreak();
    await this.loadTrail(id);
  }

  async adBreak() {
    SDK.gameplayStop();
    this.ui.fade(true);
    await SDK.midgame(150);
    this.ui.fade(false);
  }

  pause() {
    if (!['ready', 'riding', 'crashed'].includes(this.state)) return;
    this.prevState = this.state;
    this.state = 'paused';
    this.ui.showHUD(false);
    this.ui.pauseMenu();
    SDK.gameplayStop();
  }

  resume() {
    this.ui.close();
    if (this.state === 'results') {
      this.cam.setMode('finish');
      this.ui.results(this.lastResults, true);
      return;
    }
    if (this.state !== 'paused') return;
    this.state = this.prevState || 'riding';
    this.cam.setMode(this.state === 'crashed' ? 'crash' : 'ride');
    this.ui.showHUD(true);
    SDK.gameplayStart();
  }

  closeMenus() {
    if (this.state === 'results') {
      this.cam.setMode('finish');
      this.ui.results(this.lastResults, true);
    } else this.resume();
  }

  respawn(manual = true) {
    if (!['riding', 'crashed', 'ready', 'paused'].includes(this.state)) return;
    const L = this.level;
    const cp = this.cpIndex >= 0 ? L.checkpoints[this.cpIndex] : null;
    const s = cp ? cp.s : 1.2;
    const p = L.trail.pointAt(s);
    this.phys.reset(p.x, p.z, p.a, cp ? 2.5 : 0);
    this.ragdoll.active = false;
    this.progress = s;
    this.candT = 0;
    this.oobT = 0;
    this.timeScale = 1;
    this.slowmo = 0;
    this.anim = makeAnim();
    L.tracks.break();
    this.poseFromPhysics(0, { steer: 0, throttle: 0, brake: 0, lean: 0 });
    this.focus.copy(this.phys.pos).y += 0.9;
    this.cam.reset(this.focus, p.a);
    this.cam.setMode('ride');
    if (this.state !== 'paused') this.state = this.started ? 'riding' : 'ready';
    else this.prevState = this.started ? 'riding' : 'ready';
    this.fx.fade = 0.7;
    this.ui.hint(null);
    if (manual) this.ui.message('Checkpoint', '', 0.9);
    else this.ui.clearMessage();
    this.audio.whoosh();
  }

  // --------------------------------------------------------- garage hooks
  openGarage() {
    if (this.state === 'paused' && this.prevState === 'crashed') this.respawn(false);
    this.ui.showHUD(false);
    this.cam.setMode('garage');
    this.ui.garage();
    this.frameGarage();
  }
  // centre the bike in the screen area the garage panel leaves free
  frameGarage() {
    const panel = document.querySelector('#screen .panel.side');
    let ndc = 0;
    if (panel) {
      const r = panel.getBoundingClientRect();
      if (r.left > window.innerWidth * 0.3) ndc = (r.left / 2 / window.innerWidth) * 2 - 1;
    }
    this.cam.garageNdcX = ndc;
  }
  chooseBike(id) {
    if (!Save.isBikeUnlocked(id)) return;
    Save.data.bike = id;
    Save.data.tryBike = null;
    Save.save();
    this.phys.setBike(this.currentBikeDef());
    this.buildPlayerModels();
  }
  async tryBike(id) {
    const ok = await SDK.rewarded();
    if (!ok) {
      this.ui.toast('Ad unavailable right now', 'Try again later');
      return;
    }
    Save.data.tryBike = id;
    this.phys.setBike(this.currentBikeDef());
    this.buildPlayerModels();
    this.ui.toast(BIKES.find((b) => b.id === id).name, 'Unlocked for one run');
    if (this.ui.screenName === 'garage') this.ui.garage();
  }
  choosePaint(id) {
    if (!Save.isPaintUnlocked(id)) return;
    Save.data.paint = id;
    Save.save();
    this.buildPlayerModels();
  }
  chooseOutfit(id) {
    if (!Save.isOutfitUnlocked(id)) return;
    Save.data.outfit = id;
    Save.save();
    this.buildPlayerModels();
  }

  // -------------------------------------------------------- settings hooks
  setQuality(id) {
    Save.data.settings.quality = id;
    Save.save();
    this.applyQuality(id);
    this.ui.toast('Graphics updated', 'Vegetation detail applies on the next trail');
  }
  toggleSetting(k) {
    const st = Save.data.settings;
    st[k] = !st[k];
    Save.save();
    if (k === 'shake') this.cam.shakeEnabled = st.shake;
    if (k === 'ghost' && this.ghost) {
      this.ghost.bike.group.visible = st.ghost;
      this.ghost.rider.group.visible = st.ghost;
    }
  }
  setVolume(k, v) {
    Save.data.settings[k] = v;
    this.audio.setVolumes(Save.data.settings.sfx, Save.data.settings.music);
    clearTimeout(this._volT);
    this._volT = setTimeout(() => Save.save(), 400);
  }

  // ------------------------------------------------------------ main frame
  frame(rawDt) {
    if (!this.level || this.state === 'loading') {
      this.input.poll();
      this.input.endFrame();
      return;
    }
    if (this.adPlaying) {
      this.input.endFrame();
      return;
    }
    const dt = Math.min(rawDt, 0.05);
    this.time += dt;
    this.perfTick(rawDt);
    const inp = this.input.poll();
    this.handleMenuInput();
    // slow motion recovery
    if (this.slowmo > 0) {
      this.slowmo -= dt;
      this.timeScale = this.slowmo > 0.25 ? 0.28 : lerp(1, 0.28, Math.max(0, this.slowmo) / 0.25);
    } else this.timeScale = damp(this.timeScale, 1, 6, dt);
    const sdt = dt * this.timeScale;

    switch (this.state) {
      case 'ready': this.updateReady(dt, inp); break;
      case 'riding': this.updateRiding(dt, sdt, inp); break;
      case 'crashed': this.updateCrashed(dt, sdt, inp); break;
      case 'finished':
      case 'results': this.updateFinished(dt, sdt); break;
      default: break; // paused
    }
    this.input.endFrame();
    this.updateCameraAndWorld(dt);
    this.updateAudio(dt);
    this.updatePost(dt);
    this.post.render(this.level.scene, this.camera, this.time);
  }

  handleMenuInput() {
    const ui = this.ui, inp = this.input;
    const playing = ['ready', 'riding', 'crashed'].includes(this.state);
    if (inp.action('pause')) {
      if (ui.open) ui.back();
      else if (playing) this.pause();
      return;
    }
    if (ui.open) {
      const e = inp.padEdges || new Set();
      if (inp.pressed('ArrowDown', 'ArrowRight', 'Tab') || e.has('down') || e.has('right')) ui.navigate(1);
      if (inp.pressed('ArrowUp', 'ArrowLeft') || e.has('up') || e.has('left')) ui.navigate(-1);
      if (inp.action('confirm')) ui.confirm();
      return;
    }
    if (playing) {
      if (inp.action('restart')) this.restart();
      else if (inp.action('respawn') && this.started) this.respawn(true);
    }
  }

  updateReady(dt, inp) {
    const start = inp.throttle > 0.05 || Math.abs(inp.steer) > 0.2 || inp.jumpHeld;
    if (start) {
      this.started = true;
      this.state = 'riding';
      this.ui.hint(this.ui.controlsHint(), 4);
      this.ui.clearMessage();
      this.audio.whoosh();
      SDK.gameplayStart();
      this.updateRiding(dt, dt * this.timeScale, inp);
      return;
    }
    const hold = { steer: 0, throttle: 0, brake: 1, jumpHeld: false, jumpReleased: false, lean: 0 };
    this.phys.step(dt, hold);
    this.poseFromPhysics(dt, hold);
  }

  updateRiding(dt, sdt, inp) {
    const ph = this.phys;
    this.runTime += dt;
    ph.step(sdt, inp);
    if (ph.crashed) {
      this.poseFromPhysics(sdt, inp);
      this.onCrash();
      return;
    }
    this.poseFromPhysics(sdt, inp);
    this.trackProgress(dt);
    this.checkCheckpoints();
    this.checkRelic();
    this.rideFX(sdt);
    this.featureHintsTick();
    this.recorder.sample(this.runTime, { x: ph.pos.x, y: ph.pos.y, z: ph.pos.z, yaw: ph.yaw, pitch: ph.pitch, lean: ph.lean, crank: this.anim.crank });
    // out of bounds
    if (this.trailD > 30) {
      this.oobT += dt;
      this.ui.hint('<b>Out of bounds!</b> Head back to the trail', 0.5);
      if (this.trailD > 52 || this.oobT > 4) {
        this.ui.message('Out of bounds', 'Back to the last checkpoint', 1.4);
        this.respawn(false);
        return;
      }
    } else this.oobT = Math.max(0, this.oobT - dt);
    // finish
    const L = this.level, f = L.finish;
    const fwdX = Math.sin(f.a), fwdZ = Math.cos(f.a);
    const along = (ph.pos.x - f.x) * fwdX + (ph.pos.z - f.z) * fwdZ;
    const lat = Math.abs((ph.pos.x - f.x) * fwdZ - (ph.pos.z - f.z) * fwdX);
    if (this.progress > L.trail.L - 40 && along > 0 && lat < 14) this.onFinish();
    this.ui.setTime(this.runTime);
    this.ui.setSpeed(ph.speed);
  }

  updateCrashed(dt, sdt, inp) {
    this.runTime += dt;
    this.crashT += dt;
    this.ragdoll.step(sdt);
    this.poseRagdoll(sdt);
    this.recorder.sample(this.runTime, { x: this.phys.pos.x, y: this.phys.pos.y, z: this.phys.pos.z, yaw: this.phys.yaw, pitch: this.phys.pitch, lean: this.phys.lean, crank: this.anim.crank });
    if (this.crashT > 0.9 && !this._respawnHint) {
      this._respawnHint = true;
      this.ui.hint(this.ui.respawnHint());
    }
    const want = inp.throttle > 0.1 || inp.jumpHeld;
    if ((this.crashT > 0.9 && want) || this.crashT > 3.2 || (this.ragdoll.restTime > 0.8 && this.crashT > 2.0)) this.respawn(false);
    this.ui.setTime(this.runTime);
    this.ui.setSpeed(0);
  }

  updateFinished(dt, sdt) {
    this.finishT += dt;
    const ph = this.phys;
    if (ph.crashed) {
      if (!this.ragdoll.active) this.startRagdoll();
      this.ragdoll.step(sdt);
      this.poseRagdoll(sdt);
    } else {
      const inp = { steer: 0, throttle: 0, brake: ph.speed > 0.5 ? 0.55 : 1, jumpHeld: false, jumpReleased: false, lean: 0 };
      ph.step(sdt, inp);
      this.poseFromPhysics(sdt, inp);
      this.rideFX(sdt);
    }
    // confetti from the finish arch
    const f = this.level.finish;
    if (this.finishT < 3.5) {
      for (let i = 0; i < 3; i++) {
        const c = _col.setHSL(Math.random(), 0.8, 0.6);
        this.level.debris.emit(f.x + (Math.random() - 0.5) * 6, this.level.terrain.heightAt(f.x, f.z) + 4.4, f.z + (Math.random() - 0.5) * 6,
          (Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3, 0.07, c.getHex(), 5, true, 6);
      }
    }
    if (this.state === 'finished' && this.finishT > 2.4) this.showResults();
  }

  // --------------------------------------------------------- progress etc.
  trackProgress(dt) {
    const p = this.phys.pos, L = this.level, tr = L.trail;
    const info = L.terrain.trailInfoAt(p.x, p.z);
    let d = info.d, s = info.s;
    if (!(d < 13)) {
      let best = 1e18, bs = this.progress;
      const a = Math.max(0, Math.floor(this.progress - 160)), b = Math.min(tr.n - 1, Math.floor(this.progress + 320));
      for (let i = a; i <= b; i += 2) {
        const dx = tr.x[i] - p.x, dz = tr.z[i] - p.z;
        const dd = dx * dx + dz * dz;
        if (dd < best) { best = dd; bs = i; }
      }
      d = Math.sqrt(best);
      s = bs;
    }
    this.trailD = d;
    if (d < 11 && s > this.progress) {
      if (s - this.progress < 25) {
        this.progress = s;
        this.candT = 0;
      } else if (s - this.progress < 600) {
        // shortcut onto a later leg: confirm it is sustained before accepting
        if (Math.abs(s - this.candS) < 20) this.candT += dt;
        else { this.candS = s; this.candT = 0; }
        if (this.candT > 0.45) { this.progress = s; this.candT = 0; }
      }
    }
  }

  checkCheckpoints() {
    const L = this.level;
    for (let i = this.cpIndex + 1; i < L.checkpoints.length; i++) {
      const cp = L.checkpoints[i];
      const near = Math.hypot(this.phys.pos.x - cp.x, this.phys.pos.z - cp.z) < 7;
      if (cp.s > this.progress && !near) break;
      cp.activate();
      this.cpIndex = i;
      this.splits[i] = this.runTime;
      this.audio.checkpoint();
      this.ui.setCheckpoints(L.checkpoints.length, i + 1);
      const best = Save.data.best[this.def.id];
      if (best && best.splits && best.splits[i] != null) this.ui.split(this.runTime - best.splits[i]);
      else this.ui.split(null);
      this.ui.message('Checkpoint', `${i + 1} / ${L.checkpoints.length}`, 1.1);
      const lp = cp.lamp.getWorldPosition(_v);
      for (let k = 0; k < 40; k++) {
        L.sparkle.emit(lp.x, lp.y, lp.z, (Math.random() - 0.5) * 4, Math.random() * 3 + 1, (Math.random() - 0.5) * 4, 1.2, 0.35, 0.05, 1.0, 0.75, 0.3, 0.9, 2.5, 1.5);
      }
    }
  }

  checkRelic() {
    const r = this.level.relic;
    if (r.collected || this.relicThisRun) return;
    const p = this.phys.pos;
    const d = Math.hypot(p.x - r.x, p.z - r.z);
    if (d < 2.4 && Math.abs(p.y - (r.y + 0.9)) < 2.5) {
      r.collected = true;
      this.relicThisRun = true;
      this.audio.relic();
      this.ui.setRelic(true);
      const had = Save.starsFor(this.def.id)[3];
      this.ui.message('Relic found!', had ? 'Already in your collection' : 'Finish the run to keep it', 2.2, 'gold');
      SDK.happytime();
      for (let k = 0; k < 90; k++) {
        this.level.sparkle.emit(r.x, r.y + 1, r.z, (Math.random() - 0.5) * 6, Math.random() * 5 + 1, (Math.random() - 0.5) * 6, 1.6, 0.45, 0.05, 1.0, 0.8, 0.35, 1.0, 3, 1.2);
      }
    }
  }

  featureHintsTick() {
    if (Save.data.runs > 3) return;
    const tr = this.level.trail;
    for (const f of tr.features) {
      const ds = f.s0 - this.progress;
      if (ds < 12 || ds > 32) continue;
      let key = f.type, html = null;
      if (f.type === 'kicker' || f.type === 'stepdown') html = 'Jump ahead! Hold <span class="key">SPACE</span> and release at the lip';
      else if (f.type === 'drop') html = 'Drop ahead! Keep your speed up and land on both wheels';
      else if (f.type === 'rockgarden') html = 'Rock garden! Stay smooth and avoid hard braking';
      else if (f.type === 'log') html = 'Log across the trail! Tap <span class="key">SPACE</span> just before it to hop';
      if (this.ui.isTouch && html) html = html.replace('<span class="key">SPACE</span>', '<b>JUMP</b>');
      if (html && !this.hintsShown.has(key)) {
        this.hintsShown.add(key);
        this.ui.hint(html, 3.2);
      }
    }
  }

  // ---------------------------------------------------------------- crash
  onCrash() {
    this.state = 'crashed';
    this.crashT = 0;
    this._respawnHint = false;
    this.crashes++;
    this.ui.setCrashes(this.crashes);
    const word = CRASH_WORDS[Math.floor(Math.random() * CRASH_WORDS.length)];
    this.ui.message(word, this.phys.crashReason, 2.2);
    this.ui.hint(null);
    this.audio.crash();
    this.cam.addShake(1.1);
    this.cam.setMode('crash');
    this.fx.desat = 0.65;
    this.fx.flash = 0.25;
    this.slowmo = 0.85;
    this.startRagdoll();
    this.level.tracks.break();
  }

  startRagdoll() {
    const ph = this.phys, b = this.bike;
    b.root.updateWorldMatrix(true, false);
    const M = b.root.matrixWorld;
    const parts = {
      rear: new THREE.Vector3(0, 0, -0.6).applyMatrix4(M),
      front: new THREE.Vector3(0, 0, 0.6).applyMatrix4(M),
      bar: b.gripL.clone().add(b.gripR).multiplyScalar(0.5).applyMatrix4(M),
      seat: b.saddle.clone().applyMatrix4(M),
    };
    const joints = {};
    for (const n of JOINTS) joints[n] = this.rider.j[n].clone();
    // the rider keeps more momentum than the bike (thrown forward)
    this.ragdoll.start(joints, ph.vel.clone().multiplyScalar(1.05), parts, ph.vel.clone().multiplyScalar(0.7));
    this.crashFwd = ph.forward(new THREE.Vector3());
    const L = this.level;
    const dc = L.surfaceDustColor(ph.surface);
    for (let k = 0; k < 30; k++) {
      L.dust.emit(ph.pos.x, ph.pos.y - 0.2, ph.pos.z, (Math.random() - 0.5) * 4 + ph.vel.x * 0.2, Math.random() * 2, (Math.random() - 0.5) * 4 + ph.vel.z * 0.2, 1.6 + Math.random(), 0.4, 2.2, dc.r, dc.g, dc.b, 0.5, -0.1, 1.6);
    }
    for (let k = 0; k < 10; k++) {
      L.debris.emit(ph.pos.x, ph.pos.y, ph.pos.z, (Math.random() - 0.5) * 5 + ph.vel.x * 0.3, Math.random() * 4, (Math.random() - 0.5) * 5 + ph.vel.z * 0.3, 0.06 + Math.random() * 0.06, dc.getHex(), 4);
    }
  }

  poseRagdoll(dt) {
    this.ragdoll.joints(this.rider.j);
    this.rider.ragHead = true;
    this.rider.apply(this.crashFwd, null);
    this.ragdoll.bikePose(_pose);
    this.wheelAngle += dt * 6 * Math.max(0, 1 - this.ragdoll.time / 4);
    this.bike.setFromBasis(_pose.pos, _pose.fwd, _pose.up, this.wheelAngle);
  }

  poseFromPhysics(dt, inp) {
    const ph = this.phys;
    const fill = { steer: inp.steer || 0, throttle: inp.throttle || 0, brake: inp.brake || 0, lean: inp.lean || 0 };
    animateFromPhysics(this.anim, ph, fill, dt);
    const spin = ph.grounded ? ph.fwdSpeed : (this._airSpin = (this._airSpin ?? ph.fwdSpeed) * Math.exp(-0.4 * dt));
    if (ph.grounded) this._airSpin = ph.fwdSpeed;
    this.wheelAngle += (spin / WHEEL_R) * dt;
    this.bike.update({
      pos: ph.pos, yaw: ph.yaw, pitch: ph.pitch, lean: ph.lean, wheelAngle: this.wheelAngle,
      crank: this.anim.crank, steer: ph.steer, suspF: ph.suspF, suspR: ph.suspR,
    });
    poseRider(this.rider, this.bike, this.anim);
  }

  // --------------------------------------------------------------- finish
  onFinish() {
    this.state = 'finished';
    this.finishT = 0;
    const time = this.runTime;
    this.ui.setTime(time);
    this.cam.setMode('finish');
    this.level.crowdExcite = 1;
    this.ui.hint(null);
    const r = this.computeResults(time);
    this.lastResults = r;
    this.audio.finish(r.medal);
    this.audio.cheer(1.2);
    this.ui.message(r.isPB && r.prevBest != null ? 'New best!' : 'Finish!', formatTime(time), 2.4, 'gold');
    if (r.isPB || r.medal === 3) SDK.happytime();
  }

  computeResults(time) {
    const def = this.def;
    const prevBestObj = Save.data.best[def.id];
    const prevBest = prevBestObj ? prevBestObj.time : null;
    const medal = time <= def.gold ? 3 : time <= def.silver ? 2 : 1;
    const got = [true, time <= def.silver, this.crashes <= def.crashLimit, this.relicThisRun];
    const old = Save.starsFor(def.id);
    const merged = old.map((v, i) => v || got[i]);
    const newStars = merged.map((v, i) => v && !old[i]);
    Save.data.stars[def.id] = merged;
    const isPB = prevBest == null || time < prevBest;
    if (isPB) {
      Save.data.best[def.id] = { time, crashes: this.crashes, splits: this.splits.slice() };
      try { Save.saveGhost(def.id, this.recorder.encode()); } catch (e) { /* ignore */ }
    }
    Save.data.medals[def.id] = Math.max(Save.data.medals[def.id] || 0, medal);
    Save.data.runs++;
    const wasTrial = Save.data.tryBike;
    Save.data.tryBike = null;
    const unlocks = Save.collectNewUnlocks();
    Save.save();
    return {
      def, time, prevBest, crashes: this.crashes, medal, stars: merged, newStars, relicThisRun: this.relicThisRun,
      hasNext: !!this.nextTrailId(), unlocks, isPB, wasTrial,
    };
  }

  showResults() {
    this.state = 'results';
    SDK.gameplayStop();
    this.ui.showHUD(false);
    const r = this.lastResults;
    this.ui.results(r);
    r.newStars.forEach((n, i) => { if (n) setTimeout(() => this.audio.star(i), 700 + i * 300); });
    r.unlocks.forEach((u, i) => {
      setTimeout(() => {
        this.audio.unlock();
        const kind = { bike: 'New bike unlocked', paint: 'New paint unlocked', outfit: 'New outfit unlocked', biome: 'New area unlocked' }[u.kind];
        this.ui.toast(u.item.name, kind);
      }, 1800 + i * 900);
    });
    if (r.wasTrial) {
      this.phys.setBike(this.currentBikeDef());
      setTimeout(() => {
        if (this.state === 'results') this.buildPlayerModels();
        const b = BIKES.find((x) => x.id === r.wasTrial);
        this.ui.toast('Trial over', `${b.name}: ${unlockText(b.unlock)} to keep it`);
      }, 1200);
    }
  }

  // ------------------------------------------------------------------- fx
  rideFX(dt) {
    const ph = this.phys, L = this.level;
    if (dt <= 0) return;
    const sp = ph.speed;
    const ev = ph.ev;
    const surf = ph.surface;
    const dc = L.surfaceDustColor(surf);
    const rx = -Math.cos(ph.yaw), rz = Math.sin(ph.yaw);
    const grounded = ph.grounded;
    // tire tracks
    if (grounded && SOFT.has(surf)) {
      for (let wi = 0; wi < 2; wi++) {
        const w = ph.wheels[wi];
        if (!w.contact) { L.tracks.break(); continue; }
        L.terrain.groundAt(w.pos.x, w.pos.z, _g);
        const strength = (surf === SURF.GRASS ? 0.45 : 1) * (0.7 + Math.min(1, ph.slip * 0.3));
        L.tracks.add(wi, w.pos.x, _g.h, w.pos.z, rx, rz, strength);
      }
    } else if (!grounded) L.tracks.break();
    // dust from the rear wheel
    if (grounded) {
      const k = { [SURF.DIRT]: 1, [SURF.SAND]: 1.7, [SURF.LOAM]: 0.7, [SURF.SNOW]: 1.5, [SURF.PACK]: 1.1, [SURF.GRASS]: 0.22, [SURF.ROCK]: 0.3, [SURF.WOOD]: 0, [SURF.WATER]: 0 }[surf] ?? 0.5;
      const rate = (Math.max(0, sp - 2.5) * 2.2 + ph.slip * 9 + (ev.skid > 0 ? 10 : 0)) * k * this.q.particleMul;
      this._dustAcc = (this._dustAcc || 0) + rate * dt;
      const w = ph.wheels[0];
      while (this._dustAcc >= 1) {
        this._dustAcc -= 1;
        const jitter = () => (Math.random() - 0.5) * 0.6;
        const big = surf === SURF.SNOW ? 1.3 : 1;
        L.dust.emit(w.pos.x + jitter(), w.pos.y - WHEEL_R + 0.12, w.pos.z + jitter(),
          -ph.vel.x * 0.12 + jitter() + rx * ph.slip * 0.3, 0.3 + Math.random() * 0.9, -ph.vel.z * 0.12 + jitter() + rz * ph.slip * 0.3,
          1.4 + Math.random() * 1.4, 0.25 * big, (1.4 + sp * 0.04) * big, dc.r, dc.g, dc.b, surf === SURF.SNOW ? 0.55 : 0.32, -0.12, 1.4);
      }
      // kicked-up clods and snow chunks when skidding
      if (ev.skid > 1.5 && Math.random() < dt * 14 * this.q.particleMul && k > 0.2) {
        L.debris.emit(w.pos.x, w.pos.y - WHEEL_R + 0.1, w.pos.z, -ph.vel.x * 0.2 + rx * 1.5 * (Math.random() - 0.5), 1.5 + Math.random() * 2, -ph.vel.z * 0.2 + rz * 1.5 * (Math.random() - 0.5), 0.035 + Math.random() * 0.04, dc.clone().multiplyScalar(0.8).getHex(), 2.5);
      }
    }
    // landing / hop / bumps
    if (ev.landed > 1.5) {
      const imp = ev.landed;
      this.audio.land(imp);
      this.cam.addShake(Math.min(0.6, imp * 0.06));
      const n = Math.min(26, Math.round(imp * 3 * this.q.particleMul + 4));
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * imp * 0.35;
        L.dust.emit(ph.pos.x, ph.pos.y - WHEEL_R + 0.1, ph.pos.z, Math.cos(a) * s, 0.4 + Math.random(), Math.sin(a) * s, 1.4 + Math.random(), 0.3, 1.9, dc.r, dc.g, dc.b, 0.4, -0.08, 1.8);
      }
    }
    if (ev.hop) {
      this.audio.hop();
      for (let i = 0; i < 6; i++) L.dust.emit(ph.pos.x, ph.pos.y - WHEEL_R + 0.1, ph.pos.z, (Math.random() - 0.5) * 1.5, 0.3, (Math.random() - 0.5) * 1.5, 1, 0.25, 1.2, dc.r, dc.g, dc.b, 0.3, -0.05, 2);
    }
    if (ev.bump > 1.2) {
      this.audio.bump(Math.min(1, ev.bump / 4));
      this.cam.addShake(Math.min(0.25, ev.bump * 0.04));
    }
    if (ev.scrape > 0.8) {
      this._scrapeT = this._scrapeT || 0;
      if (this.time - this._scrapeT > 0.25) {
        this._scrapeT = this.time;
        this.audio.rustle(Math.min(1, ev.scrape / 3));
      }
    }
    // riding through tall grass off the trail
    if (grounded && surf === SURF.GRASS && sp > 4 && this.trailD > 2.5) {
      this._rustleT = this._rustleT || 0;
      if (this.time - this._rustleT > 0.4) {
        this._rustleT = this.time;
        this.audio.rustle(0.35);
        const gc = L.biome.palette.grass[1];
        for (let i = 0; i < 3; i++) L.debris.emit(ph.pos.x, ph.pos.y - 0.1, ph.pos.z, (Math.random() - 0.5) * 2, 1 + Math.random(), (Math.random() - 0.5) * 2, 0.04, gc, 2.5, true, 3);
      }
    }
    // water splashes
    if (ev.splash > 2) {
      this._splashT = this._splashT || 0;
      if (this.time - this._splashT > 0.3) {
        this._splashT = this.time;
        this.audio.splash(Math.min(1.2, ev.splash / 8));
      }
      const n = Math.round(Math.min(10, ev.splash) * this.q.particleMul);
      for (let i = 0; i < n; i++) {
        L.dust.emit(ph.pos.x + (Math.random() - 0.5) * 0.6, ph.pos.y - WHEEL_R + 0.1, ph.pos.z + (Math.random() - 0.5) * 0.6,
          (Math.random() - 0.5) * 3 + rx * (Math.random() - 0.5) * 4, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 3 + rz * (Math.random() - 0.5) * 4,
          0.7, 0.15, 0.6, 0.9, 0.96, 1.0, 0.7, 7, 0.6);
      }
    }
  }

  // ------------------------------------------------------- camera & world
  updateCameraAndWorld(dt, warm = false) {
    const ph = this.phys, L = this.level, cam = this.cam;
    if ((this.state === 'crashed' || (this.state === 'finished' && ph.crashed) || (this.state === 'results' && ph.crashed)) && this.ragdoll.active) {
      this.focus.copy(this.ragdoll.center);
    } else if (cam.mode === 'garage') {
      this.focus.copy(this.bike.group.position);
    } else {
      this.focus.copy(ph.pos);
      this.focus.y += 0.9;
    }
    let trailYaw;
    if (this.trailD < 8) trailYaw = L.trail.pointAt(Math.min(this.progress + 10, L.trail.n - 2)).a;
    cam.update(dt, { focus: this.focus, vel: ph.vel, yaw: ph.yaw, speed: ph.speed, air: !ph.grounded, trailYaw });
    if (this.debugCam) {
      this.camera.position.copy(this.debugCam.pos);
      this.camera.lookAt(this.debugCam.look);
      if (this.debugCam.fov) { this.camera.fov = this.debugCam.fov; this.camera.updateProjectionMatrix(); }
    }
    this.camera.updateMatrixWorld();
    this._pm.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this._pm);
    G.uCamPos.value.copy(this.camera.position);
    G.uFocusPos.value.copy(this.focus);
    if (warm) L._forcePools = true;
    L.update(dt, this.camera, this.focus, this.frustum);
    // ghost
    if (this.ghost && this.ghost.bike.group.visible) {
      const gh = this.ghost;
      const t = this.started ? this.runTime : 0;
      const s = gh.player.at(t, _ghostState);
      if (s) {
        _v.set(s.x, s.y, s.z);
        gh.wheel += dt * 20 * (this.started && !s.done ? 1 : 0);
        gh.anim.crank = s.crank;
        gh.anim.lean = s.lean * 0.9;
        gh.bike.update({ pos: _v, yaw: s.yaw, pitch: s.pitch, lean: s.lean, wheelAngle: gh.wheel, crank: s.crank, steer: 0, suspF: 0.03, suspR: 0.03 });
        poseRider(gh.rider, gh.bike, gh.anim);
        // fade the ghost out when it overlaps the player
        const d = _v.distanceTo(ph.pos);
        const op = clamp((d - 1.2) / 4, 0.05, 1) * 0.28;
        gh.bike.group.traverse((o) => { if (o.isMesh) o.material.opacity = op; });
      }
    }
  }

  updateAudio(dt) {
    if (!this.audio.ready) return;
    const ph = this.phys;
    const riding = this.state === 'riding' || this.state === 'finished' || this.state === 'ready';
    // proximity to creeks
    this._waterT = (this._waterT || 0) - dt;
    if (this._waterT <= 0) {
      this._waterT = 0.3;
      let best = 1e9;
      for (const c of this.level.terrain.creeks) {
        const pts = c.pts;
        for (let i = 0; i < pts.length; i += 3) {
          const dx = pts[i][0] - ph.pos.x, dz = pts[i][1] - ph.pos.z;
          const d = dx * dx + dz * dz;
          if (d < best) best = d;
        }
      }
      this.nearWater = clamp(1 - Math.sqrt(best) / 35, 0, 1);
    }
    const S = SURFACES[ph.surface];
    this.audio.update(dt, {
      speed: ph.crashed ? 0 : ph.speed,
      grounded: ph.grounded,
      surfaceName: S ? S.name : 'dirt',
      pedaling: this.anim.pedaling,
      skid: ph.ev.skid,
      nearWater: this.nearWater || 0,
      riding: riding && !ph.crashed && this.state !== 'paused',
      air: !ph.grounded,
    });
  }

  updatePost(dt) {
    const pp = this.post.params, fx = this.fx;
    fx.desat = Math.max(0, fx.desat - dt * 0.6);
    fx.flash = Math.max(0, fx.flash - dt * 2.5);
    fx.fade = Math.max(0, fx.fade - dt * 1.8);
    pp.desat = fx.desat;
    pp.flash = fx.flash;
    pp.fade = fx.fade * fx.fade;
    pp.fadeColor.set(0x0e1210);
    const d = this.camera.position.distanceTo(this.focus);
    pp.focusDist = d;
    const mode = this.cam.mode;
    pp.focusRange = mode === 'garage' ? 2.2 : 5 + d * 0.45;
    pp.dofStrength = mode === 'garage' ? 1.2 : mode === 'finish' ? 1.0 : 0.65;
    const sp = this.phys.speed;
    pp.vignette = 0.3 + clamp((sp - 10) / 25, 0, 1) * 0.12 + (this.state === 'paused' || this.state === 'results' ? 0.12 : 0);
    pp.aberration = 0.01 + clamp((sp - 12) / 20, 0, 1) * 0.012;
  }
}

function disposeGroup(g) {
  g.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material && !o.material.userData?.shared) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      ms.forEach((m) => { if (!m.userData?.shared) m.dispose(); });
    }
  });
}
