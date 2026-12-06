// Persistent progress (stars, best times, ghosts, cosmetics, settings).
import { SDK } from './sdk.js';
import { TRAILS, BIKES, PAINTS, OUTFITS, BIOMES, BIOME_ORDER } from '../game/config.js';

const KEY = 'loamline_save_v1';
const GHOST_PREFIX = 'loamline_ghost_';

const defaults = () => ({
  v: 1,
  stars: {}, // trailId: [finish, time, clean, relic]
  best: {}, // trailId: { time, crashes }
  medals: {}, // trailId: 0..3 (bronze, silver, gold)
  runs: 0,
  bike: 'fernback',
  paint: 'moss',
  outfit: 'trail',
  lastTrail: 'pc1',
  seenUnlocks: [],
  tryBike: null,
  settings: { quality: 'auto', sfx: 0.8, music: 0.45, shake: true, ghost: true, sens: 1.0 },
});

class SaveData {
  constructor() {
    this.data = defaults();
  }
  load() {
    try {
      const raw = SDK.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const d = defaults();
        this.data = Object.assign(d, parsed);
        this.data.settings = Object.assign(defaults().settings, parsed.settings || {});
      }
    } catch (e) {
      console.warn('save load failed', e);
      this.data = defaults();
    }
    return this.data;
  }
  save() {
    try { SDK.setItem(KEY, JSON.stringify(this.data)); } catch (e) { /* noop */ }
  }
  starsFor(id) {
    return this.data.stars[id] || [false, false, false, false];
  }
  totalStars() {
    let n = 0;
    for (const id in this.data.stars) n += this.data.stars[id].filter(Boolean).length;
    return n;
  }
  totalRelics() {
    let n = 0;
    for (const id in this.data.stars) if (this.data.stars[id][3]) n++;
    return n;
  }
  totalGolds() {
    let n = 0;
    for (const id in this.data.medals) if (this.data.medals[id] >= 3) n++;
    return n;
  }
  isBiomeUnlocked(biomeId) {
    return this.totalStars() >= BIOMES[biomeId].unlockStars;
  }
  isTrailUnlocked(trailId) {
    const t = TRAILS.find((x) => x.id === trailId);
    if (!t || !this.isBiomeUnlocked(t.biome)) return false;
    const inBiome = TRAILS.filter((x) => x.biome === t.biome);
    const idx = inBiome.indexOf(t);
    if (idx === 0) return true;
    return !!this.starsFor(inBiome[idx - 1].id)[0];
  }
  meets(unlock) {
    if (!unlock) return true;
    if (unlock.stars != null && this.totalStars() < unlock.stars) return false;
    if (unlock.golds != null && this.totalGolds() < unlock.golds) return false;
    if (unlock.relics != null && this.totalRelics() < unlock.relics) return false;
    return true;
  }
  isBikeUnlocked(id) { return this.meets(BIKES.find((b) => b.id === id)?.unlock); }
  isPaintUnlocked(id) { return this.meets(PAINTS.find((b) => b.id === id)?.unlock); }
  isOutfitUnlocked(id) { return this.meets(OUTFITS.find((b) => b.id === id)?.unlock); }

  // Returns list of { kind, item } that became unlocked and haven't been announced yet.
  collectNewUnlocks() {
    const out = [];
    const seen = new Set(this.data.seenUnlocks);
    const check = (kind, item, ok) => {
      const key = kind + ':' + item.id;
      if (ok && !seen.has(key)) { out.push({ kind, item }); seen.add(key); }
    };
    BIKES.forEach((b) => check('bike', b, this.isBikeUnlocked(b.id) && b.unlock && (b.unlock.stars || b.unlock.relics)));
    PAINTS.forEach((p) => check('paint', p, this.isPaintUnlocked(p.id) && (p.unlock.stars || p.unlock.golds)));
    OUTFITS.forEach((o) => check('outfit', o, this.isOutfitUnlocked(o.id) && o.unlock.stars));
    BIOME_ORDER.forEach((b) => check('biome', BIOMES[b], BIOMES[b].unlockStars > 0 && this.isBiomeUnlocked(b)));
    this.data.seenUnlocks = [...seen];
    return out;
  }

  saveGhost(trailId, encoded) {
    // keep the whole save well inside the data module's storage limit
    if (!encoded || encoded.length > 48000) return;
    try { SDK.setItem(GHOST_PREFIX + trailId, encoded); } catch (e) { /* noop */ }
  }
  loadGhost(trailId) {
    try { return SDK.getItem(GHOST_PREFIX + trailId); } catch (e) { return null; }
  }
}

export const Save = new SaveData();
