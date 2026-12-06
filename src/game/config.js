// Game content definitions: biomes, trails, bikes, cosmetics.

export const GAME_NAME = 'Loamline';

// Colors are hex ints. Lighting values tuned per biome for a distinct mood.
export const BIOMES = {
  pinecrest: {
    id: 'pinecrest',
    name: 'Pinecrest Meadows',
    tagline: 'Golden-hour singletrack through alpine meadows',
    unlockStars: 0,
    sun: { elev: 21, azim: 58, color: 0xffd9a8, intensity: 3.1 },
    sky: { zenith: 0x4f86c6, horizon: 0xf3d6b0, ground: 0x9a8a6c, sunGlow: 0xffb36b, cloud: 0xfff1e0, cloudShade: 0x8f9fbf, cloudCover: 0.46 },
    fog: { color: 0xc9d4d8, sunColor: 0xffc98f, density: 0.0042, heightFalloff: 0.012, base: -40 },
    ambient: 0.9,
    exposure: 1.0,
    grade: { lift: [0.01, 0.008, 0.012], gamma: [1.0, 1.0, 1.02], gain: [1.03, 1.0, 0.97], sat: 1.08, contrast: 1.07 },
    palette: {
      grass: [0x739c3e, 0x8cae4a, 0x62893a, 0x9cb156],
      grassDry: 0xb0aa5e,
      dirt: [0xa06e44, 0x8c5c38, 0xb88456],
      dirtEdge: 0x8f8449,
      rock: [0x8d8a84, 0x7a7872, 0xa19d95],
      cliff: [0x8a8279, 0x6f6a63],
      snow: 0xf4f6fa,
      sand: 0xc9ad7a,
      moss: 0x5f7c33,
    },
    flora: { pine: 1.0, fir: 0.6, birch: 0.18, oak: 0.0, aspen: 0.12, deadTree: 0.06, bush: 0.7, fern: 0.4, flowers: 1.0, grass: 1.0, mushroom: 0.25, cactus: 0, juniper: 0, hoodoo: 0, boulder: 0.5, autumn: 0 },
    forest: 0.55,
    particles: 'pollen',
    snowLine: 99999,
    water: 0x4f8fa0,
    music: { root: 57, scale: [0, 2, 4, 7, 9], tempo: 72 },
    ambience: 'meadow',
  },
  ember: {
    id: 'ember',
    name: 'Ember Canyon',
    tagline: 'Sunset sandstone, hoodoos and loose desert dust',
    unlockStars: 6,
    sun: { elev: 19, azim: 40, color: 0xffc596, intensity: 3.1 },
    sky: { zenith: 0x4f6fb8, horizon: 0xf4c2a0, ground: 0x9a7c66, sunGlow: 0xff8a55, cloud: 0xffdcc6, cloudShade: 0x8a7098, cloudCover: 0.38 },
    fog: { color: 0xd8c4b6, sunColor: 0xffb487, density: 0.0024, heightFalloff: 0.01, base: -60 },
    ambient: 0.95,
    exposure: 1.02,
    grade: { lift: [0.012, 0.008, 0.022], gamma: [1.0, 1.0, 1.02], gain: [1.03, 1.0, 0.96], sat: 0.98, contrast: 1.07 },
    palette: {
      grass: [0xa39a62, 0x988f5a, 0xb3a36c, 0x8c8a58],
      grassDry: 0xc4ab74,
      dirt: [0xc7875a, 0xb5764b, 0xd39668],
      dirtEdge: 0xb88a5c,
      rock: [0xb8603f, 0xa4513a, 0xc8734a],
      cliff: [0xb05a3c, 0x93452f, 0xcf8250],
      snow: 0xf4f6fa,
      sand: 0xd8a66e,
      moss: 0x8c8a4a,
    },
    flora: { pine: 0.0, fir: 0, birch: 0, oak: 0, aspen: 0, deadTree: 0.25, bush: 0.6, fern: 0, flowers: 0.3, grass: 0.55, mushroom: 0, cactus: 0.7, juniper: 1.0, hoodoo: 1.0, boulder: 1.0, autumn: 0 },
    forest: 0.22,
    particles: 'dust',
    snowLine: 99999,
    water: 0x5f9a9a,
    music: { root: 52, scale: [0, 3, 5, 7, 10], tempo: 66 },
    ambience: 'canyon',
  },
  fogwood: {
    id: 'fogwood',
    name: 'Fogwood Hollow',
    tagline: 'Misty autumn forest, roots, creeks and loam',
    unlockStars: 15,
    sun: { elev: 26, azim: 75, color: 0xffe2b8, intensity: 2.7 },
    sky: { zenith: 0x7a9cc0, horizon: 0xe6dccb, ground: 0x7d7058, sunGlow: 0xffcf96, cloud: 0xf7efe6, cloudShade: 0x9ea6b5, cloudCover: 0.62 },
    fog: { color: 0xcfd2cc, sunColor: 0xffe0b0, density: 0.0085, heightFalloff: 0.018, base: -30 },
    ambient: 1.0,
    exposure: 1.02,
    grade: { lift: [0.015, 0.01, 0.0], gamma: [1.0, 1.0, 1.0], gain: [1.05, 1.0, 0.94], sat: 1.12, contrast: 1.04 },
    palette: {
      grass: [0x6f7f34, 0x8a8a3a, 0x5f7430, 0x9a8a40],
      grassDry: 0xa8843e,
      dirt: [0x6e4a30, 0x5c3d28, 0x7d5636],
      dirtEdge: 0x7a6a3a,
      rock: [0x7f8378, 0x6c7066, 0x8f9488],
      cliff: [0x777a70, 0x5f625a],
      snow: 0xf4f6fa,
      sand: 0xa89670,
      moss: 0x5a7a2c,
    },
    flora: { pine: 0.25, fir: 0.2, birch: 0.5, oak: 1.0, aspen: 0.5, deadTree: 0.1, bush: 1.0, fern: 1.0, flowers: 0.3, grass: 0.8, mushroom: 1.0, cactus: 0, juniper: 0, hoodoo: 0, boulder: 0.6, autumn: 1 },
    forest: 0.8,
    particles: 'leaves',
    snowLine: 99999,
    water: 0x4a7f7a,
    music: { root: 55, scale: [0, 2, 3, 7, 9], tempo: 64 },
    ambience: 'forest',
  },
  frost: {
    id: 'frost',
    name: 'Frostpeak',
    tagline: 'Dawn light on snowfields, ice and spruce',
    unlockStars: 26,
    sun: { elev: 13, azim: 30, color: 0xffc9a0, intensity: 2.9 },
    sky: { zenith: 0x3e64a8, horizon: 0xf2c7c0, ground: 0xb8c4d8, sunGlow: 0xff9f7a, cloud: 0xfff0ea, cloudShade: 0x8a90b8, cloudCover: 0.42 },
    fog: { color: 0xc7d2e6, sunColor: 0xffc0a0, density: 0.0045, heightFalloff: 0.011, base: -50 },
    ambient: 1.05,
    exposure: 0.98,
    grade: { lift: [0.0, 0.005, 0.02], gamma: [1.0, 1.0, 0.98], gain: [1.03, 1.0, 1.0], sat: 1.05, contrast: 1.06 },
    palette: {
      grass: [0xe9eef6, 0xdfe6f1, 0xf2f5fa, 0xd6dfee],
      grassDry: 0xcfd8e6,
      dirt: [0x8a7a72, 0x7a6a64, 0x9a8c84],
      dirtEdge: 0xc8ccd6,
      rock: [0x6f7480, 0x5d626e, 0x828894],
      cliff: [0x6a707c, 0x535865],
      snow: 0xf6f8fc,
      sand: 0xbfc6d4,
      moss: 0x7d8c6a,
    },
    flora: { pine: 0.6, fir: 1.0, birch: 0, oak: 0, aspen: 0, deadTree: 0.15, bush: 0.25, fern: 0, flowers: 0, grass: 0.25, mushroom: 0, cactus: 0, juniper: 0, hoodoo: 0, boulder: 0.8, autumn: 0, snowy: 1 },
    forest: 0.45,
    particles: 'snow',
    snowLine: -99999,
    water: 0x7fb4c8,
    music: { root: 50, scale: [0, 2, 5, 7, 9], tempo: 60 },
    ambience: 'alpine',
  },
};

export const BIOME_ORDER = ['pinecrest', 'ember', 'fogwood', 'frost'];

// Trail features weights per trail. Times are filled from par runs (seconds).
export const TRAILS = [
  { id: 'pc1', biome: 'pinecrest', name: 'Buttercup Flow', diff: 1, seed: 1307, length: 900, grade: 0.2, hw: 1.55, switchbacks: 1, wiggle: 0.6,
    features: { kicker: 3, rollers: 2, rockgarden: 1, log: 1, bridge: 1, drop: 0, stepdown: 1, boardwalk: 0 }, crashLimit: 2, gold: 73, silver: 88 },
  { id: 'pc2', biome: 'pinecrest', name: 'Hairpin Hollow', diff: 2, seed: 2207, length: 1150, grade: 0.24, hw: 1.35, switchbacks: 3, wiggle: 0.7,
    features: { kicker: 3, rollers: 1, rockgarden: 2, log: 2, bridge: 1, drop: 1, stepdown: 1, boardwalk: 1 }, crashLimit: 2, gold: 104, silver: 125 },
  { id: 'pc3', biome: 'pinecrest', name: 'Old Ridge Plunge', diff: 3, seed: 4519, length: 1350, grade: 0.27, hw: 1.2, switchbacks: 2, wiggle: 0.9,
    features: { kicker: 4, rollers: 1, rockgarden: 3, log: 2, bridge: 1, drop: 2, stepdown: 2, boardwalk: 1 }, crashLimit: 3, gold: 107, silver: 129 },

  { id: 'ec1', biome: 'ember', name: 'Dustdevil Dash', diff: 1, seed: 811, length: 1000, grade: 0.2, hw: 1.7, switchbacks: 1, wiggle: 0.7,
    features: { kicker: 4, rollers: 3, rockgarden: 1, log: 0, bridge: 0, drop: 1, stepdown: 1, boardwalk: 0 }, crashLimit: 2, gold: 85, silver: 102 },
  { id: 'ec2', biome: 'ember', name: 'Hoodoo Alley', diff: 2, seed: 9091, length: 1200, grade: 0.24, hw: 1.45, switchbacks: 2, wiggle: 0.85,
    features: { kicker: 3, rollers: 2, rockgarden: 3, log: 0, bridge: 0, drop: 2, stepdown: 2, boardwalk: 1 }, crashLimit: 2, gold: 99, silver: 120 },
  { id: 'ec3', biome: 'ember', name: 'Mesa Freefall', diff: 3, seed: 3373, length: 1400, grade: 0.28, hw: 1.3, switchbacks: 3, wiggle: 1.0,
    features: { kicker: 4, rollers: 1, rockgarden: 3, log: 0, bridge: 0, drop: 3, stepdown: 2, boardwalk: 1 }, crashLimit: 3, gold: 120, silver: 145 },

  { id: 'fw1', biome: 'fogwood', name: 'Leafpeeper Line', diff: 2, seed: 5521, length: 1050, grade: 0.22, hw: 1.3, switchbacks: 2, wiggle: 0.8,
    features: { kicker: 2, rollers: 2, rockgarden: 1, log: 3, bridge: 2, drop: 1, stepdown: 1, boardwalk: 1 }, crashLimit: 2, gold: 90, silver: 108 },
  { id: 'fw2', biome: 'fogwood', name: 'Rootstep Gully', diff: 3, seed: 6673, length: 1250, grade: 0.26, hw: 1.15, switchbacks: 3, wiggle: 1.0,
    features: { kicker: 2, rollers: 1, rockgarden: 2, log: 4, bridge: 2, drop: 2, stepdown: 1, boardwalk: 2 }, crashLimit: 3, gold: 108, silver: 130 },
  { id: 'fw3', biome: 'fogwood', name: 'Hollow Heartbreak', diff: 4, seed: 7789, length: 1450, grade: 0.29, hw: 1.05, switchbacks: 4, wiggle: 1.1,
    features: { kicker: 3, rollers: 1, rockgarden: 3, log: 4, bridge: 2, drop: 3, stepdown: 2, boardwalk: 2 }, crashLimit: 3, gold: 123, silver: 148 },

  { id: 'fp1', biome: 'frost', name: 'Powder Traverse', diff: 2, seed: 1919, length: 1100, grade: 0.22, hw: 1.5, switchbacks: 2, wiggle: 0.7,
    features: { kicker: 4, rollers: 2, rockgarden: 1, log: 1, bridge: 1, drop: 1, stepdown: 2, boardwalk: 0 }, crashLimit: 2, gold: 98, silver: 118 },
  { id: 'fp2', biome: 'frost', name: 'Icefall Switchbacks', diff: 3, seed: 2741, length: 1300, grade: 0.27, hw: 1.3, switchbacks: 4, wiggle: 0.9,
    features: { kicker: 3, rollers: 1, rockgarden: 2, log: 1, bridge: 1, drop: 2, stepdown: 2, boardwalk: 1 }, crashLimit: 3, gold: 110, silver: 132 },
  { id: 'fp3', biome: 'frost', name: 'Summit Sendoff', diff: 4, seed: 8833, length: 1550, grade: 0.3, hw: 1.15, switchbacks: 3, wiggle: 1.1,
    features: { kicker: 5, rollers: 1, rockgarden: 3, log: 1, bridge: 1, drop: 3, stepdown: 3, boardwalk: 1 }, crashLimit: 3, gold: 129, silver: 155 },
];

export const DIFF_NAMES = ['', 'Easy', 'Intermediate', 'Hard', 'Expert'];
export const DIFF_COLORS = ['', '#5cc46a', '#4a9fe8', '#2b2b2b', '#e8504a'];

// Bike stats multipliers. landing = max survivable impact speed (m/s).
export const BIKES = [
  { id: 'fernback', name: 'Fernback 140', type: 'Trail', unlock: { stars: 0 },
    stats: { accel: 1.0, top: 1.0, grip: 1.0, landing: 9.8, steer: 1.0, susp: 1.0 }, travel: 0.14,
    desc: 'A dependable all-rounder. Forgiving and playful.' },
  { id: 'sparrow', name: 'Sparrow HT', type: 'Hardtail', unlock: { stars: 4 },
    stats: { accel: 1.2, top: 0.97, grip: 0.98, landing: 8.6, steer: 1.12, susp: 0.6 }, travel: 0.1, hardtail: true,
    desc: 'Featherweight hardtail. Snappy acceleration, stiff landings.' },
  { id: 'ridgeline', name: 'Ridgeline 170', type: 'Enduro', unlock: { stars: 14 },
    stats: { accel: 0.96, top: 1.06, grip: 1.07, landing: 11.2, steer: 0.98, susp: 1.2 }, travel: 0.17,
    desc: 'Long-travel enduro sled. Eats rock gardens for breakfast.' },
  { id: 'grizzly', name: 'Grizzly DH', type: 'Downhill', unlock: { stars: 26 },
    stats: { accel: 0.86, top: 1.12, grip: 1.12, landing: 12.8, steer: 0.9, susp: 1.4 }, travel: 0.2, dualCrown: true,
    desc: 'Full downhill race machine. Fearless at speed, lazy on flats.' },
  { id: 'bamboo', name: 'Bamboo Classic', type: 'Retro', unlock: { relics: 12 },
    stats: { accel: 1.08, top: 1.04, grip: 1.15, landing: 10.4, steer: 1.1, susp: 0.9 }, travel: 0.12, retro: true,
    desc: 'Hand-built bamboo cruiser. Find every hidden relic to earn it.' },
];

export const PAINTS = [
  { id: 'moss', name: 'Moss & Copper', a: 0x3f6b3a, b: 0xd08a3a, c: 0xe9e2cf, unlock: { stars: 0 } },
  { id: 'sunset', name: 'Sunset Fade', a: 0xe8643a, b: 0xffc04a, c: 0x2a2a35, unlock: { stars: 0 } },
  { id: 'glacier', name: 'Glacier', a: 0x5fb0d8, b: 0xf4f4f4, c: 0x1f2a3a, unlock: { stars: 8 } },
  { id: 'raw', name: 'Raw Carbon', a: 0x2a2c30, b: 0xd8d8d8, c: 0xff5a3a, unlock: { stars: 12 } },
  { id: 'berry', name: 'Wild Berry', a: 0x8a2f5a, b: 0x46c0b4, c: 0xf2f2f2, unlock: { golds: 2 } },
  { id: 'lemon', name: 'Lemon Zest', a: 0xf2d43a, b: 0x2a2a2a, c: 0x56b04a, unlock: { golds: 5 } },
  { id: 'royal', name: 'Royal Ink', a: 0x2b3f9a, b: 0xe0b04a, c: 0xf0e8d8, unlock: { golds: 8 } },
  { id: 'gold', name: 'Golden Loam', a: 0xd9a53a, b: 0x3a2a1a, c: 0xfff0c0, unlock: { golds: 12 } },
];

export const OUTFITS = [
  { id: 'trail', name: 'Trail Rat', jersey: 0x3a6fa8, jersey2: 0xf2f2f2, pants: 0x2f3338, helmet: 0xe8e8e8, helmet2: 0xe8643a, gloves: 0x2a2a2a, shoes: 0x3a3a3a, pack: 0x4a5a3a, unlock: { stars: 0 } },
  { id: 'forest', name: 'Forest Ranger', jersey: 0x4a7a3a, jersey2: 0xd9c08a, pants: 0x5a4a3a, helmet: 0x2f3a2f, helmet2: 0xd08a3a, gloves: 0x6a5a3a, shoes: 0x4a3a2a, pack: 0x8a6a3a, unlock: { stars: 0 } },
  { id: 'neon', name: 'Neon Rider', jersey: 0xf2e03a, jersey2: 0x2a2a2a, pants: 0x1f1f24, helmet: 0x2a2a2a, helmet2: 0xf2e03a, gloves: 0xf2e03a, shoes: 0x2a2a2a, pack: 0x2a2a2a, unlock: { stars: 10 } },
  { id: 'retro', name: 'Retro Flannel', jersey: 0xb0393a, jersey2: 0x2a2a2a, pants: 0x3a4a6a, helmet: 0xf0e8d8, helmet2: 0xb0393a, gloves: 0x8a6a4a, shoes: 0xb0393a, pack: 0x6a4a2a, unlock: { stars: 20 } },
  { id: 'arctic', name: 'Arctic Shell', jersey: 0xf4f4f4, jersey2: 0x5fb0d8, pants: 0x3a4a5a, helmet: 0x5fb0d8, helmet2: 0xf4f4f4, gloves: 0x2a3a4a, shoes: 0xf4f4f4, pack: 0x3a4a5a, unlock: { stars: 30 } },
  { id: 'champion', name: 'Loam Legend', jersey: 0x1f1f24, jersey2: 0xd9a53a, pants: 0x1f1f24, helmet: 0xd9a53a, helmet2: 0x1f1f24, gloves: 0xd9a53a, shoes: 0xd9a53a, pack: 0x1f1f24, unlock: { stars: 44 } },
];

export function trailById(id) {
  return TRAILS.find((t) => t.id === id);
}
