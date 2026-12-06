// DOM user interface: loading screen, HUD, touch controls, menus, results,
// trail map, garage and settings. All game actions go through `game`.
import { BIOMES, BIOME_ORDER, TRAILS, BIKES, PAINTS, OUTFITS, DIFF_NAMES, DIFF_COLORS } from '../game/config.js';
import { Save } from '../core/save.js';
import { formatTime, formatDelta } from '../core/math.js';
import { QUALITY_ORDER, QUALITY } from '../game/quality.js';

const $ = (id) => document.getElementById(id);
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z" fill="currentColor"/></svg>';
const LOCK = '<svg viewBox="0 0 24 24" width="14" height="14" style="vertical-align:-2px"><path fill="currentColor" d="M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm-3 8V7a3 3 0 1 1 6 0v3z"/></svg>';
const hex = (c) => '#' + c.toString(16).padStart(6, '0');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const TIPS = [
  'Hold <b>Space</b> to load your suspension, release to bunny hop.',
  'In the air, <b>W</b> / <b>S</b> pitch the bike. Land on both wheels!',
  'Shortcuts are everywhere. If it looks rideable, it probably is.',
  'Braking hard in corners washes out your front wheel. Brake before the turn.',
  'Grass and snow are slow. Stay on the dirt for speed.',
  'Each trail hides a golden relic somewhere off the beaten path.',
  'Checkpoint lanterns light up when you pass them. Crash and you restart there.',
  'Beat the silver time to earn a star. Gold times unlock new paint jobs.',
  'Press <b>R</b> to respawn at your last checkpoint, <b>T</b> to restart the run.',
  'Big drops need speed. Too slow and you will case the landing.',
];

export function unlockText(u) {
  if (!u) return '';
  if (u.stars) return `${u.stars} ★`;
  if (u.golds) return `${u.golds} gold medal${u.golds > 1 ? 's' : ''}`;
  if (u.relics) return `${u.relics} relics`;
  return '';
}

export class UI {
  constructor(game) {
    this.g = game;
    this.el = {
      hud: $('hud'), time: $('hud-time'), split: $('hud-split'), best: $('hud-best'), trail: $('hud-trail-name'), biome: $('hud-biome'),
      crashes: $('hud-crashes'), cps: $('hud-cps'), relic: $('hud-relic'), speed: $('hud-speed'), msg: $('hud-msg'), sub: $('hud-sub'),
      hint: $('hud-hint'), pause: $('hud-pause'), touch: $('touch'), screen: $('screen'), toasts: $('toasts'), fade: $('fade'),
      loading: $('loading'), loadFill: $('load-fill'), loadText: $('load-text'), loadTip: $('load-tip'),
    };
    this.screenName = null;
    this.timers = {};
    this.lastTimeStr = '';
    this.lastSpeed = -1;
    this.isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (this.isTouch) document.body.classList.add('touch-mode');
    // Embedded in an iframe (CrazyGames, artifact viewers) the page only gets
    // key presses once it has focus: say so rather than ignore keys silently.
    this.focusPill = document.createElement('div');
    this.focusPill.className = 'focus-pill';
    this.focusPill.textContent = 'Click to play';
    document.body.appendChild(this.focusPill);
    this.syncFocus = () => {
      const loaded = this.el.loading.classList.contains('gone');
      this.focusPill.classList.toggle('show', loaded && !this.isTouch && !document.hasFocus());
    };
    window.addEventListener('focus', this.syncFocus);
    window.addEventListener('blur', this.syncFocus);
    this.el.loadTip.innerHTML = TIPS[Math.floor(Math.random() * TIPS.length)];
    this.el.pause.addEventListener('click', (e) => { e.stopPropagation(); this.g.audio.click(); this.g.pause(); });
    this.el.screen.addEventListener('click', (e) => this.onClick(e));
    this.el.screen.addEventListener('input', (e) => this.onInput(e));
    this.setupTouch();
  }

  // ------------------------------------------------------------ loading
  setLoading(p, text) {
    this.el.loadFill.style.width = Math.round(p * 100) + '%';
    if (text) this.el.loadText.textContent = text;
  }
  showLoading() {
    this.el.loadTip.innerHTML = TIPS[Math.floor(Math.random() * TIPS.length)];
    this.el.loading.classList.remove('gone');
    this.el.loading.style.display = '';
    this.setLoading(0, 'Loading');
  }
  hideLoading() {
    this.el.loading.classList.add('gone');
    this.syncFocus();
    setTimeout(() => { if (this.el.loading.classList.contains('gone')) this.el.loading.style.display = 'none'; }, 700);
  }

  // ------------------------------------------------------------ touch
  setupTouch() {
    const t = this.g.input.touch;
    this.el.touch.querySelectorAll('[data-k]').forEach((b) => {
      const k = b.dataset.k;
      const on = (e) => { e.preventDefault(); t[k] = true; b.classList.add('on'); this.g.onUserGesture(); };
      const off = (e) => { e.preventDefault(); t[k] = false; b.classList.remove('on'); };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off);
      b.addEventListener('pointercancel', off);
      b.addEventListener('pointerleave', off);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }
  showTouch(v) {
    this.el.touch.classList.toggle('hidden', !(v && this.isTouch));
    if (!v) for (const k in this.g.input.touch) this.g.input.touch[k] = false;
  }

  // ------------------------------------------------------------ HUD
  showHUD(v) {
    this.el.hud.classList.toggle('hidden', !v);
    this.showTouch(v);
  }
  setTrail(def) {
    this.el.trail.textContent = def.name;
    this.el.biome.textContent = BIOMES[def.biome].name;
    const best = Save.data.best[def.id];
    this.el.best.textContent = best ? `Best ${formatTime(best.time)}` : `Gold ${formatTime(def.gold)}`;
  }
  setTime(t) {
    const s = formatTime(t);
    if (s !== this.lastTimeStr) {
      this.el.time.textContent = s;
      this.lastTimeStr = s;
    }
  }
  setSpeed(ms) {
    const k = Math.round(ms * 3.6);
    if (k !== this.lastSpeed) {
      this.el.speed.textContent = k;
      this.lastSpeed = k;
    }
  }
  setCrashes(n) {
    this.el.crashes.textContent = n;
  }
  setCheckpoints(total, done) {
    if (this.el.cps.childElementCount !== total) {
      this.el.cps.innerHTML = '<i></i>'.repeat(total);
    }
    [...this.el.cps.children].forEach((c, i) => c.classList.toggle('on', i < done));
  }
  setRelic(v) {
    this.el.relic.classList.toggle('on', !!v);
  }
  split(delta) {
    const e = this.el.split;
    if (delta === null || delta === undefined) {
      e.textContent = '';
      e.classList.remove('show');
      return;
    }
    e.textContent = formatDelta(delta);
    e.classList.toggle('good', delta < 0);
    e.classList.toggle('bad', delta >= 0);
    e.classList.add('show');
    clearTimeout(this.timers.split);
    this.timers.split = setTimeout(() => e.classList.remove('show'), 3200);
  }
  message(text, sub = '', dur = 1.6, cls = '') {
    const m = this.el.msg, s = this.el.sub;
    m.textContent = text;
    m.className = 'hud-msg show ' + cls;
    s.textContent = sub;
    s.classList.toggle('show', !!sub);
    clearTimeout(this.timers.msg);
    if (dur > 0) this.timers.msg = setTimeout(() => this.clearMessage(), dur * 1000);
  }
  clearMessage() {
    this.el.msg.classList.remove('show');
    this.el.sub.classList.remove('show');
  }
  hint(html, dur = 0) {
    const h = this.el.hint;
    if (!html) {
      h.classList.remove('show');
      return;
    }
    if (this._hintHtml !== html) {
      h.innerHTML = html;
      this._hintHtml = html;
    }
    h.classList.add('show');
    clearTimeout(this.timers.hint);
    if (dur > 0) this.timers.hint = setTimeout(() => { h.classList.remove('show'); this._hintHtml = ''; }, dur * 1000);
  }
  controlsHint() {
    if (this.isTouch) return 'Hold <b>PEDAL</b> to drop in &nbsp;·&nbsp; <b>◀ ▶</b> steer &nbsp;·&nbsp; hold <b>JUMP</b> to hop';
    return '<span class="key">W</span> pedal &nbsp; <span class="key">A</span><span class="key">D</span> steer &nbsp; <span class="key">S</span> brake &nbsp; hold <span class="key">SPACE</span> to hop';
  }
  respawnHint() {
    if (this.isTouch) return 'Tap <b>PEDAL</b> to get back on';
    return 'Press <span class="key">W</span> or <span class="key">R</span> to get back on';
  }
  toast(title, sub = '') {
    const d = document.createElement('div');
    d.className = 'toast';
    d.innerHTML = `${sub ? `<small>${esc(sub)}</small>` : ''}${esc(title)}`;
    this.el.toasts.appendChild(d);
    setTimeout(() => d.remove(), 4200);
  }
  fade(on) {
    this.el.fade.classList.toggle('on', on);
  }

  // ------------------------------------------------------------ screens
  get open() {
    return this.screenName !== null;
  }
  show(name, html, cls = '') {
    this.screenName = name;
    const s = this.el.screen;
    s.className = 'screen ' + cls;
    s.innerHTML = html;
    s.scrollTop = 0;
    const primary = s.querySelector('.btn.primary');
    if (primary && !this.isTouch) primary.classList.add('focus');
  }
  close() {
    this.screenName = null;
    this.el.screen.className = 'screen hidden';
    this.el.screen.innerHTML = '';
  }

  onClick(e) {
    const t = e.target.closest('[data-act]');
    if (!t || t.disabled) return;
    const act = t.dataset.act;
    const arg = t.dataset.arg;
    this.g.audio.click();
    const g = this.g;
    switch (act) {
      case 'resume': g.resume(); break;
      case 'restart': g.restart(); break;
      case 'respawn': g.resume(); g.respawn(false); break;
      case 'map': this.map(); break;
      case 'garage': g.openGarage(); break;
      case 'settings': this.settings(this.screenName); break;
      case 'back': this.back(); break;
      case 'trail': g.selectTrail(arg); break;
      case 'retry': g.retry(); break;
      case 'next': g.nextTrail(); break;
      case 'bike': g.chooseBike(arg); this.garage(); break;
      case 'trybike': g.tryBike(arg); break;
      case 'paint': g.choosePaint(arg); this.garage(); break;
      case 'outfit': g.chooseOutfit(arg); this.garage(); break;
      case 'quality': g.setQuality(arg); this.settings(this._settingsBack); break;
      case 'toggle': g.toggleSetting(arg); this.settings(this._settingsBack); break;
      default: break;
    }
  }
  onInput(e) {
    const t = e.target;
    if (t.dataset.set) this.g.setVolume(t.dataset.set, parseFloat(t.value));
  }
  back() {
    const n = this.screenName;
    if (n === 'settings') {
      const b = this._settingsBack;
      if (b === 'pause') this.pauseMenu();
      else if (b === 'map') this.map();
      else this.g.closeMenus();
    } else if (n === 'map' || n === 'garage' || n === 'results') {
      this.g.closeMenus();
    } else if (n === 'pause') this.g.resume();
  }

  pauseMenu() {
    this._fromResults = false;
    this.show('pause', `
      <div class="panel narrow">
        <h1>Paused</h1>
        <div class="sub">${esc(this.g.def.name)} · ${esc(BIOMES[this.g.def.biome].name)}</div>
        <div class="btns">
          <button class="btn primary" data-act="resume">Resume</button>
          <button class="btn" data-act="respawn">Back to checkpoint</button>
          <button class="btn" data-act="restart">Restart run</button>
          <button class="btn" data-act="map">Trails</button>
          <button class="btn" data-act="garage">Garage</button>
          <button class="btn" data-act="settings">Settings</button>
        </div>
      </div>`);
  }

  results(r, again = false) {
    this._lastResults = r;
    this._fromResults = true;
    const def = r.def;
    const medalName = ['', 'bronze', 'silver', 'gold'][r.medal];
    const rows = [
      ['Reach the finish', ''],
      [`Beat ${formatTime(def.silver)}`, formatTime(r.time)],
      [`Crash ${def.crashLimit} times or less`, `${r.crashes} crash${r.crashes === 1 ? '' : 'es'}`],
      ['Find the hidden relic', r.relicThisRun ? 'found!' : ''],
    ];
    const chal = rows.map(([t, v], i) => {
      const done = r.stars[i];
      const isNew = r.newStars[i] && !again;
      return `<div class="chal-row ${done ? 'done' : ''} ${isNew ? 'new' : ''}" style="${isNew ? `animation-delay:${0.6 + i * 0.25}s` : ''}">
        <span class="star" style="${isNew ? `animation-delay:${0.7 + i * 0.3}s` : ''}">${STAR}</span>
        <span class="ctext">${esc(t)}${isNew ? '<span class="newtag">NEW</span>' : ''}</span>
        <span class="cval">${esc(v)}</span></div>`;
    }).join('');
    let delta = '';
    if (r.prevBest != null) {
      const d = r.time - r.prevBest;
      delta = `<div class="res-delta ${d < 0 ? 'good' : 'bad'}">${d < 0 ? 'New personal best! ' : ''}${formatDelta(d)} vs best</div>`;
    } else delta = '<div class="res-delta good">First descent!</div>';
    const next = r.hasNext
      ? `<button class="btn primary" data-act="next">Next trail</button><button class="btn" data-act="retry">Ride again</button>`
      : `<button class="btn primary" data-act="retry">Ride again</button>`;
    this.show('results', `
      <div class="panel" style="max-width:620px">
        <div class="res-top">
          <div>
            <div class="sub" style="margin:0 0 6px">${esc(def.name)} · ${esc(DIFF_NAMES[def.diff])}</div>
            <div class="res-time">${formatTime(r.time)}</div>
            ${delta}
          </div>
          <div class="medal ${medalName}">${medalName}</div>
        </div>
        <div class="sub" style="margin:10px 0 0;font-size:13px">Silver ${formatTime(def.silver)} · Gold ${formatTime(def.gold)}</div>
        <div class="chal">${chal}</div>
        <div class="btns row">
          ${next}
          <button class="btn" data-act="map">Trails</button>
          <button class="btn" data-act="garage">Garage</button>
        </div>
      </div>`);
  }

  map() {
    const totalStars = Save.totalStars();
    const maxStars = TRAILS.length * 4;
    let html = `<div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px">
        <div><h1>Trails</h1><div class="sub" style="margin:0">Pick your next line</div></div>
        <div class="totals"><span><b>★ ${totalStars}</b> / ${maxStars}</span><span>Relics <b>${Save.totalRelics()}</b> / ${TRAILS.length}</span><span>Golds <b>${Save.totalGolds()}</b></span></div>
      </div>`;
    for (const bid of BIOME_ORDER) {
      const b = BIOMES[bid];
      const unlocked = Save.isBiomeUnlocked(bid);
      html += `<div class="biome"><div class="biome-head"><h3>${esc(b.name)}</h3><span>${esc(b.tagline)}</span>
        ${unlocked ? '' : `<span class="lock">${LOCK} Collect ${b.unlockStars} ★</span>`}</div><div class="cards">`;
      for (const t of TRAILS.filter((x) => x.biome === bid)) {
        const ok = Save.isTrailUnlocked(t.id);
        const st = Save.starsFor(t.id);
        const best = Save.data.best[t.id];
        const medal = Save.data.medals[t.id] || 0;
        const inBiome = TRAILS.filter((x) => x.biome === bid);
        const prev = inBiome[inBiome.indexOf(t) - 1];
        const lockMsg = !unlocked ? `${b.unlockStars} ★ needed` : prev ? `Finish ${prev.name}` : '';
        html += `<div class="card ${ok ? '' : 'locked'} ${t.id === this.g.def.id ? 'current' : ''}" ${ok ? `data-act="trail" data-arg="${t.id}"` : ''}>
          ${medal ? `<span class="cmedal ${['', 'bronze', 'silver', 'gold'][medal]}"></span>` : ''}
          <div class="ctitle">${esc(t.name)}</div>
          <div class="cmeta"><span class="diff" style="background:${DIFF_COLORS[t.diff]}"></span>${DIFF_NAMES[t.diff]} · ${(t.length / 1000).toFixed(1)} km</div>
          ${ok ? `<div class="stars">${st.map((s) => STAR.replace('<svg', `<svg class="${s ? 'on' : ''}"`)).join('')}</div>` : `<div class="cmeta" style="margin-top:12px">${LOCK} ${esc(lockMsg)}</div>`}
          ${best ? `<div class="cbest">${formatTime(best.time)}</div>` : ''}
        </div>`;
      }
      html += '</div></div>';
    }
    html += `<div class="btns row"><button class="btn" data-act="back">Back</button></div></div>`;
    this.show('map', html);
  }

  garage() {
    const sel = Save.data.bike;
    const bikes = BIKES.map((b) => {
      const ok = Save.isBikeUnlocked(b.id);
      const trying = Save.data.tryBike === b.id;
      return `<div class="bike-item ${b.id === sel && !Save.data.tryBike ? 'sel' : ''} ${trying ? 'sel' : ''} ${ok ? '' : 'locked'}" ${ok ? `data-act="bike" data-arg="${b.id}"` : ''}>
        <div class="btype">${esc(b.type)}</div><div class="bname">${esc(b.name)}</div>
        <div class="bdesc">${esc(b.desc)}</div>
        ${ok ? '' : `<div class="breq">${LOCK} ${unlockText(b.unlock)} ${trying ? '· riding on trial' : ''}</div>
          ${trying ? '' : `<button class="btn ad" style="margin-top:8px;padding:8px 12px;font-size:12px" data-act="trybike" data-arg="${b.id}">Try it for one run</button>`}`}
      </div>`;
    }).join('');
    const cur = BIKES.find((b) => b.id === (Save.data.tryBike || sel));
    const s = cur.stats;
    const stat = (name, v, lo, hi) => `<div class="stat"><span>${name}</span><div class="bar"><i style="width:${Math.round(Math.max(0.08, Math.min(1, (v - lo) / (hi - lo))) * 100)}%"></i></div></div>`;
    const paints = PAINTS.map((p) => {
      const ok = Save.isPaintUnlocked(p.id);
      return `<div class="swatch ${Save.data.paint === p.id ? 'sel' : ''} ${ok ? '' : 'locked'}" title="${esc(p.name)}${ok ? '' : ' — ' + unlockText(p.unlock)}" ${ok ? `data-act="paint" data-arg="${p.id}"` : ''}>
        <span style="background:linear-gradient(135deg, ${hex(p.a)} 0 55%, ${hex(p.b)} 55% 80%, ${hex(p.c)} 80%)"></span></div>`;
    }).join('');
    const outfits = OUTFITS.map((o) => {
      const ok = Save.isOutfitUnlocked(o.id);
      return `<div class="swatch ${Save.data.outfit === o.id ? 'sel' : ''} ${ok ? '' : 'locked'}" title="${esc(o.name)}${ok ? '' : ' — ' + unlockText(o.unlock)}" ${ok ? `data-act="outfit" data-arg="${o.id}"` : ''}>
        <span style="background:linear-gradient(180deg, ${hex(o.helmet)} 0 30%, ${hex(o.jersey)} 30% 62%, ${hex(o.jersey2)} 62% 70%, ${hex(o.pants)} 70%)"></span></div>`;
    }).join('');
    const paint = PAINTS.find((p) => p.id === Save.data.paint);
    const outfit = OUTFITS.find((o) => o.id === Save.data.outfit);
    this.show('garage', `
      <div class="panel side">
        <h1>Garage</h1>
        <div class="sub">Bikes, paint and riding kit · ★ ${Save.totalStars()}</div>
        <div class="garage">
          <div><h2>Bikes</h2><div class="bike-list">${bikes}</div></div>
          <div>
            <h2>${esc(cur.name)}</h2>
            ${stat('Speed', s.top, 0.9, 1.14)}
            ${stat('Accel', s.accel, 0.8, 1.22)}
            ${stat('Grip', s.grip, 0.9, 1.16)}
            ${stat('Landing', s.landing, 6.5, 12)}
            ${stat('Handling', s.steer, 0.85, 1.14)}
            ${stat('Suspension', s.susp, 0.5, 1.45)}
            <h2>Paint</h2><div class="swatches">${paints}</div><div class="sw-label">${esc(paint.name)}</div>
            <h2>Outfit</h2><div class="swatches">${outfits}</div><div class="sw-label">${esc(outfit.name)}</div>
          </div>
        </div>
        <div class="btns row"><button class="btn primary" data-act="back">Done</button></div>
      </div>`, 'side');
  }

  settings(back) {
    this._settingsBack = back === 'settings' ? this._settingsBack : back;
    const st = Save.data.settings;
    const q = ['auto', ...QUALITY_ORDER].map((k) => `<button class="${st.quality === k ? 'sel' : ''}" data-act="quality" data-arg="${k}">${k === 'auto' ? 'Auto' : QUALITY[k].label}</button>`).join('');
    const tog = (k, label) => `<div class="set-row"><span>${label}</span><div class="seg"><button class="${st[k] ? 'sel' : ''}" data-act="toggle" data-arg="${k}">On</button><button class="${!st[k] ? 'sel' : ''}" data-act="toggle" data-arg="${k}">Off</button></div></div>`;
    const keys = this.isTouch
      ? `<span><b>◀ ▶</b></span><span>Steer</span><span><b>PEDAL</b></span><span>Pedal / lean back in the air</span><span><b>BRAKE</b></span><span>Brake / lean forward in the air</span><span><b>JUMP</b></span><span>Hold to preload, release to hop</span>`
      : `<span><span class="key">W</span> <span class="key">↑</span></span><span>Pedal · pull back in the air</span>
         <span><span class="key">S</span> <span class="key">↓</span></span><span>Brake · push forward in the air</span>
         <span><span class="key">A</span><span class="key">D</span> <span class="key">←</span><span class="key">→</span></span><span>Steer</span>
         <span><span class="key">SPACE</span></span><span>Hold to preload, release to bunny hop</span>
         <span><span class="key">R</span></span><span>Back to last checkpoint</span>
         <span><span class="key">T</span></span><span>Restart run</span>
         <span><span class="key">ESC</span></span><span>Pause</span>`;
    this.show('settings', `
      <div class="panel narrow" style="max-width:520px">
        <h1>Settings</h1>
        <div class="set-row"><span>Graphics</span><div class="seg">${q}</div></div>
        <div class="set-row"><span>Sound effects</span><input type="range" min="0" max="1" step="0.05" value="${st.sfx}" data-set="sfx"></div>
        <div class="set-row"><span>Music</span><input type="range" min="0" max="1" step="0.05" value="${st.music}" data-set="music"></div>
        ${tog('shake', 'Camera shake')}
        ${tog('ghost', 'Best-run ghost')}
        <h2>Controls</h2>
        <div class="controls-list">${keys}</div>
        <div class="btns row"><button class="btn primary" data-act="back">Back</button></div>
      </div>`);
  }

  // keyboard / gamepad navigation inside menus
  navigate(dir) {
    const btns = [...this.el.screen.querySelectorAll('.btn:not([disabled]), .card:not(.locked), .bike-item:not(.locked)')];
    if (!btns.length) return;
    let i = btns.findIndex((b) => b.classList.contains('focus'));
    if (i >= 0) btns[i].classList.remove('focus');
    i = (i + dir + btns.length) % btns.length;
    btns[i].classList.add('focus');
    btns[i].scrollIntoView({ block: 'nearest' });
  }
  confirm() {
    const f = this.el.screen.querySelector('.focus');
    if (f) f.click();
  }
}
