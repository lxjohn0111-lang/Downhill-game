// Fully procedural WebAudio sound design: no audio files needed.
import { clamp } from '../core/math.js';

function noiseBuffer(ctx, sec, kind = 'white') {
  const n = Math.floor(ctx.sampleRate * sec);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, last = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'white') d[i] = w;
    else if (kind === 'pink') {
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    } else if (kind === 'brown') {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else if (kind === 'gravel') {
      // crunchy: sparse impulses over soft noise
      const imp = Math.random() < 0.012 ? (Math.random() * 2 - 1) * 1.0 : 0;
      last = last * 0.6 + imp;
      d[i] = last + w * 0.12;
    }
  }
  return buf;
}

function tickBuffer(ctx, period, clickLen = 0.003, freq = 3200) {
  const n = Math.floor(ctx.sampleRate * period);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const cl = Math.floor(ctx.sampleRate * clickLen);
  for (let i = 0; i < cl; i++) d[i] = Math.sin((i / ctx.sampleRate) * freq * Math.PI * 2) * (1 - i / cl) * 0.8;
  return buf;
}

function impulseResponse(ctx, sec, decay) {
  const n = Math.floor(ctx.sampleRate * sec);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
  }
  return buf;
}

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.sfxVol = 0.8;
    this.musicVol = 0.45;
    this.biome = null;
    this.musicOn = true;
    this.nextNote = 0;
    this.nextBird = 0;
    this.step = 0;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
    } catch (e) {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.music = ctx.createGain();
    this.amb = ctx.createGain();
    this.sfx.connect(this.master);
    this.music.connect(this.master);
    this.amb.connect(this.master);
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = impulseResponse(ctx, 2.8, 2.6);
    this.revGain = ctx.createGain();
    this.revGain.gain.value = 0.5;
    this.reverb.connect(this.revGain).connect(this.master);
    this.buffers = {
      white: noiseBuffer(ctx, 2, 'white'),
      pink: noiseBuffer(ctx, 3, 'pink'),
      brown: noiseBuffer(ctx, 3, 'brown'),
      gravel: noiseBuffer(ctx, 2, 'gravel'),
      tick: tickBuffer(ctx, 0.05),
      chain: tickBuffer(ctx, 0.03, 0.004, 1400),
    };
    // continuous voices
    this.roll = this.loopVoice('gravel', 'bandpass', 900, 0.8);
    this.hiss = this.loopVoice('white', 'highpass', 2500, 0.5);
    this.wind = this.loopVoice('brown', 'lowpass', 400, 0.7);
    this.skid = this.loopVoice('white', 'bandpass', 1600, 1.2);
    this.free = this.loopVoice('tick', 'highpass', 1500, 0.5);
    this.chain = this.loopVoice('chain', 'bandpass', 1200, 0.8);
    this.ambWind = this.loopVoice('pink', 'lowpass', 600, 0.5, this.amb);
    this.water = this.loopVoice('white', 'bandpass', 900, 0.4, this.amb);
    this.ready = true;
    this.applyVolumes();
    this.nextNote = ctx.currentTime + 1.5;
  }

  loopVoice(buf, ftype, freq, q, dest) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.buffers[buf];
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = ftype;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(dest || this.sfx);
    src.start(ctx.currentTime + Math.random() * 0.1);
    return { src, f, g };
  }

  setVolumes(sfx, music) {
    this.sfxVol = sfx;
    this.musicVol = music;
    this.applyVolumes();
  }
  setMuted(m) {
    this.muted = m;
    this.applyVolumes();
  }
  applyVolumes() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 1, t, 0.08);
    this.sfx.gain.setTargetAtTime(this.sfxVol, t, 0.05);
    this.amb.gain.setTargetAtTime(this.sfxVol * 0.7, t, 0.05);
    this.music.gain.setTargetAtTime(this.musicVol * 0.55, t, 0.05);
  }

  setBiome(b) {
    this.biome = b;
    this.step = 0;
    this.chordIdx = 0;
  }

  set(v, val, tc = 0.06) {
    v.setTargetAtTime(val, this.ctx.currentTime, tc);
  }

  // Continuous engine sounds; s = { speed, grounded, surface, pedaling, skid, nearWater, riding }
  update(dt, s) {
    if (!this.ready) return;
    const sp = s.riding ? s.speed : 0;
    const g = s.grounded ? 1 : 0;
    const surf = s.surfaceName || 'dirt';
    const rough = { dirt: 1, rock: 1.25, grass: 0.55, sand: 0.8, snow: 0.6, wood: 1.1, water: 0.4, loam: 0.75, pack: 0.8 }[surf] ?? 1;
    const rollGain = clamp(sp / 10, 0, 1.1) * g * 0.42 * rough;
    this.set(this.roll.g.gain, rollGain);
    this.roll.src.playbackRate.value = clamp(0.55 + sp * 0.06, 0.4, 2.2);
    this.set(this.roll.f.frequency, surf === 'wood' ? 380 : surf === 'rock' ? 1300 : surf === 'grass' ? 1800 : 850 + sp * 30);
    const hissK = surf === 'snow' || surf === 'sand' || surf === 'grass' ? 1 : 0.25;
    this.set(this.hiss.g.gain, clamp(sp / 14, 0, 1) * g * 0.12 * hissK);
    this.set(this.hiss.f.frequency, surf === 'grass' ? 4200 : 2600);
    const w = clamp(sp / 20, 0, 1.4);
    this.set(this.wind.g.gain, w * w * 0.32 + (s.air ? 0.06 : 0));
    this.set(this.wind.f.frequency, 250 + sp * 45);
    this.set(this.skid.g.gain, clamp((s.skid - 0.8) / 4, 0, 1) * g * 0.35);
    this.set(this.skid.f.frequency, surf === 'snow' ? 3200 : 1500);
    const coasting = !s.pedaling && sp > 0.8;
    this.set(this.free.g.gain, coasting ? clamp(sp / 8, 0.15, 0.6) * 0.16 : 0);
    this.free.src.playbackRate.value = clamp(sp * 0.35, 0.2, 6);
    this.set(this.chain.g.gain, s.pedaling && s.riding ? 0.12 : 0);
    this.chain.src.playbackRate.value = clamp(0.6 + sp * 0.12, 0.6, 2.5);
    this.set(this.water.g.gain, clamp(s.nearWater || 0, 0, 1) * 0.16);
    // ambience
    const amb = this.biome?.ambience || 'meadow';
    const windBase = amb === 'alpine' ? 0.32 : amb === 'canyon' ? 0.22 : 0.1;
    const t = this.ctx.currentTime;
    this.set(this.ambWind.g.gain, windBase * (0.7 + 0.3 * Math.sin(t * 0.3)), 0.5);
    if (t > this.nextBird) {
      this.nextBird = t + (amb === 'alpine' ? 6 : 1.2) + Math.random() * (amb === 'canyon' ? 7 : 3);
      if (amb === 'canyon' && Math.random() < 0.3) this.hawk();
      else if (amb === 'alpine') { if (Math.random() < 0.4) this.crow(); }
      else this.bird(amb === 'forest');
    }
    if (this.musicOn) this.scheduleMusic();
  }

  // ---------------- one-shots ----------------
  env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  osc(type, freq, t, a, peak, d, dest, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.detune.value = detune;
    const g = this.ctx.createGain();
    this.env(g, t, a, peak, d);
    o.connect(g).connect(dest || this.sfx);
    o.start(t);
    o.stop(t + a + d + 0.05);
    return o;
  }
  noise(buf, ftype, freq, q, t, a, peak, d, dest, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.buffers[buf];
    s.playbackRate.value = rate;
    const f = this.ctx.createBiquadFilter();
    f.type = ftype;
    f.frequency.setValueAtTime(freq, t);
    f.Q.value = q;
    const g = this.ctx.createGain();
    this.env(g, t, a, peak, d);
    s.connect(f).connect(g).connect(dest || this.sfx);
    s.start(t, Math.random() * 1.0);
    s.stop(t + a + d + 0.05);
    return { s, f, g };
  }

  land(impact) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const k = clamp(impact / 9, 0.1, 1);
    const o = this.osc('sine', 95, t, 0.005, 0.55 * k, 0.22);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.2);
    this.noise('brown', 'lowpass', 500, 0.7, t, 0.004, 0.6 * k, 0.18);
    this.noise('gravel', 'bandpass', 1200, 0.8, t + 0.01, 0.01, 0.35 * k, 0.25);
    // suspension squish
    this.noise('white', 'bandpass', 600, 3, t + 0.02, 0.03, 0.08 * k, 0.12);
  }
  bump(a) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const k = clamp(a / 4, 0.05, 0.6);
    this.osc('sine', 120, t, 0.003, 0.3 * k, 0.08).frequency.exponentialRampToValueAtTime(60, t + 0.08);
    this.noise('gravel', 'bandpass', 1500, 1, t, 0.003, 0.25 * k, 0.08);
  }
  hop() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.noise('white', 'bandpass', 900, 1.5, t, 0.03, 0.06, 0.15).f.frequency.exponentialRampToValueAtTime(2200, t + 0.15);
    this.osc('triangle', 180, t, 0.005, 0.06, 0.08).frequency.exponentialRampToValueAtTime(320, t + 0.08);
  }
  crash() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      const tt = t + i * (0.08 + Math.random() * 0.1);
      const o = this.osc('sine', 80 + Math.random() * 40, tt, 0.004, 0.5 / (i + 1), 0.25);
      o.frequency.exponentialRampToValueAtTime(35, tt + 0.25);
      this.noise('brown', 'lowpass', 700, 0.6, tt, 0.003, 0.6 / (i + 1), 0.2);
    }
    // dirt scrape
    const sc = this.noise('gravel', 'bandpass', 1400, 0.6, t + 0.05, 0.05, 0.5, 0.9);
    sc.f.frequency.exponentialRampToValueAtTime(400, t + 0.9);
    // bike clatter: metallic partials
    for (let i = 0; i < 3; i++) {
      const tt = t + 0.12 + i * 0.13;
      [1, 2.76, 5.4, 8.93].forEach((m, j) => this.osc('sine', 340 * m * (1 + Math.random() * 0.02), tt, 0.002, 0.06 / (j + 1), 0.35 - j * 0.06));
    }
    // "oof" vocalization-like formant thump
    this.osc('sawtooth', 140, t + 0.02, 0.01, 0.05, 0.16).frequency.exponentialRampToValueAtTime(90, t + 0.18);
  }
  splash(k = 1) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.noise('white', 'highpass', 1200, 0.7, t, 0.01, 0.4 * k, 0.35);
    for (let i = 0; i < 5; i++) {
      const tt = t + 0.05 + Math.random() * 0.25;
      this.osc('sine', 500 + Math.random() * 600, tt, 0.003, 0.05 * k, 0.06).frequency.exponentialRampToValueAtTime(1400 + Math.random() * 800, tt + 0.05);
    }
  }
  rustle(k = 1) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.noise('pink', 'bandpass', 3200, 0.6, t, 0.02, 0.18 * k, 0.3);
  }
  checkpoint() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    [0, 4, 7, 12].forEach((s, i) => {
      const f = mtof(76 + s);
      this.osc('sine', f, t + i * 0.07, 0.004, 0.16, 0.9, this.sfx);
      this.osc('sine', f * 2.01, t + i * 0.07, 0.004, 0.05, 0.5, this.reverb);
      this.osc('triangle', f, t + i * 0.07, 0.004, 0.05, 0.6, this.reverb);
    });
  }
  relic() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 12; i++) {
      const f = mtof(72 + [0, 4, 7, 11, 12, 16, 19, 23, 24, 28, 31, 36][i]);
      this.osc('sine', f, t + i * 0.045, 0.003, 0.09, 0.7, this.sfx);
      this.osc('sine', f, t + i * 0.045, 0.003, 0.06, 0.9, this.reverb);
    }
  }
  finish(medal = 1) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const notes = [0, 4, 7, 12, 16, 19, 24];
    notes.forEach((s, i) => {
      const f = mtof(60 + s);
      this.osc('triangle', f, t + i * 0.09, 0.01, 0.14, 0.7);
      this.osc('square', f, t + i * 0.09, 0.01, 0.025, 0.4, this.reverb);
    });
    [0, 4, 7, 12].forEach((s) => this.osc('triangle', mtof(60 + s), t + 0.7, 0.02, 0.09, 1.6, this.reverb));
    this.cheer(1 + medal * 0.3);
  }
  cheer(k = 1) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const n = this.noise('pink', 'bandpass', 1300, 0.5, t, 0.4, 0.3 * k, 2.6);
    n.f.frequency.linearRampToValueAtTime(1700, t + 1.5);
    for (let i = 0; i < 14; i++) {
      const tt = t + Math.random() * 2;
      this.noise('white', 'bandpass', 2400 + Math.random() * 1500, 6, tt, 0.01, 0.06 * k, 0.12);
    }
    for (let i = 0; i < 6; i++) {
      const tt = t + 0.2 + Math.random() * 1.5;
      const o = this.osc('sine', 1100 + Math.random() * 600, tt, 0.02, 0.025 * k, 0.4);
      o.frequency.linearRampToValueAtTime(1600 + Math.random() * 500, tt + 0.3);
    }
  }
  click() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.osc('triangle', 1800, t, 0.002, 0.08, 0.05);
  }
  whoosh() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const n = this.noise('pink', 'bandpass', 400, 1.2, t, 0.15, 0.25, 0.5);
    n.f.frequency.exponentialRampToValueAtTime(2400, t + 0.5);
  }
  star(i) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const f = mtof(79 + [0, 2, 4, 7][i % 4]);
    this.osc('sine', f, t, 0.003, 0.14, 0.6);
    this.osc('sine', f * 1.5, t, 0.003, 0.05, 0.6, this.reverb);
  }
  unlock() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    [0, 7, 12, 16, 19, 24].forEach((s, i) => this.osc('sine', mtof(67 + s), t + i * 0.06, 0.004, 0.12, 1.0, this.reverb));
  }

  bird(forest) {
    const t = this.ctx.currentTime;
    const base = forest ? 2600 + Math.random() * 1200 : 3200 + Math.random() * 1500;
    const n = 2 + Math.floor(Math.random() * 5);
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.random() * 2 - 1;
    const g = this.ctx.createGain();
    g.gain.value = 0.5;
    pan.connect(g).connect(this.amb);
    g.connect(this.reverb);
    for (let i = 0; i < n; i++) {
      const tt = t + i * (0.09 + Math.random() * 0.06);
      const o = this.osc('sine', base * (1 + (Math.random() - 0.5) * 0.2), tt, 0.008, 0.035, 0.07, pan);
      o.frequency.exponentialRampToValueAtTime(base * (Math.random() < 0.5 ? 1.35 : 0.75), tt + 0.07);
    }
  }
  hawk() {
    const t = this.ctx.currentTime;
    const o = this.osc('sine', 1900, t, 0.05, 0.03, 1.1, this.reverb);
    o.frequency.exponentialRampToValueAtTime(1200, t + 1.1);
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 28;
    const lg = this.ctx.createGain();
    lg.gain.value = 40;
    lfo.connect(lg).connect(o.frequency);
    lfo.start(t);
    lfo.stop(t + 1.2);
  }
  crow() {
    const t = this.ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const o = this.osc('sawtooth', 520, t + i * 0.35, 0.02, 0.012, 0.22, this.reverb);
      o.frequency.exponentialRampToValueAtTime(380, t + i * 0.35 + 0.22);
    }
  }

  // Generative ambient soundtrack: pad chords + kalimba-like plucks.
  scheduleMusic() {
    const ctx = this.ctx;
    const m = this.biome?.music || { root: 57, scale: [0, 2, 4, 7, 9], tempo: 70 };
    const beat = 60 / m.tempo;
    while (this.nextNote < ctx.currentTime + 0.25) {
      const t = this.nextNote;
      const bar = Math.floor(this.step / 8);
      const chords = [[0, 2, 4], [3, 0, 1], [4, 1, 2], [2, 4, 0]];
      const ch = chords[bar % 4];
      if (this.step % 8 === 0) {
        // pad
        for (const deg of ch) {
          const sc = m.scale;
          const note = m.root - 12 + sc[deg % sc.length] + 12 * Math.floor(deg / sc.length);
          for (const det of [-6, 6]) {
            const o = ctx.createOscillator();
            o.type = 'triangle';
            o.frequency.value = mtof(note);
            o.detune.value = det;
            const f = ctx.createBiquadFilter();
            f.type = 'lowpass';
            f.frequency.value = 900;
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(0.028, t + beat * 2.5);
            g.gain.linearRampToValueAtTime(0.0001, t + beat * 8.5);
            o.connect(f).connect(g);
            g.connect(this.music);
            g.connect(this.reverb);
            o.start(t);
            o.stop(t + beat * 9);
          }
        }
      }
      // plucks: sparse melodic pattern
      const seed = Math.sin(this.step * 12.9898 + bar * 3.1) * 43758.5;
      const r = seed - Math.floor(seed);
      if (r < 0.42) {
        const sc = m.scale;
        const deg = ch[Math.floor(r * 10) % 3] + (r < 0.15 ? 5 : 0);
        const note = m.root + 12 + sc[deg % sc.length] + 12 * Math.floor(deg / sc.length);
        const f = mtof(note);
        const g = ctx.createGain();
        g.connect(this.music);
        g.connect(this.reverb);
        this.osc('sine', f, t, 0.004, 0.07, 1.4, g);
        this.osc('sine', f * 4.02, t, 0.002, 0.012, 0.25, g);
      }
      this.step++;
      this.nextNote += beat / 2;
    }
  }
}
