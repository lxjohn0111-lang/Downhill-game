// CrazyGames SDK v3 wrapper. Every call is guarded so the game runs anywhere
// (locally, offline, or on CrazyGames) without throwing.

const state = {
  sdk: null,
  ready: false,
  env: 'none',
  gameplay: false,
  loading: false,
  adPlaying: false,
  lastMidgame: -1e9,
  muteFromPlatform: false,
  listeners: new Set(),
  adListeners: new Set(),
};

function sdk() {
  return state.sdk;
}

export async function initSDK() {
  try {
    const cg = window.CrazyGames && window.CrazyGames.SDK;
    if (!cg) return false;
    state.sdk = cg;
    await Promise.race([cg.init(), new Promise((_, rej) => setTimeout(() => rej(new Error('sdk timeout')), 6000))]);
    state.env = cg.environment || 'unknown';
    state.ready = state.env !== 'disabled';
    try {
      const s = cg.game && cg.game.settings;
      if (s) state.muteFromPlatform = !!s.muteAudio;
      if (cg.game && cg.game.addSettingsChangeListener) {
        cg.game.addSettingsChangeListener((ns) => {
          state.muteFromPlatform = !!(ns && ns.muteAudio);
          state.listeners.forEach((fn) => fn({ muteAudio: state.muteFromPlatform }));
        });
      }
    } catch (e) { /* ignore */ }
    return state.ready;
  } catch (e) {
    console.warn('[sdk] init failed, running standalone', e);
    state.sdk = null;
    state.ready = false;
    return false;
  }
}

export const SDK = {
  get ready() { return state.ready; },
  get env() { return state.env; },
  get platformMuted() { return state.muteFromPlatform; },
  get adPlaying() { return state.adPlaying; },
  onSettings(fn) { state.listeners.add(fn); },
  onAd(fn) { state.adListeners.add(fn); },

  loadingStart() {
    if (state.loading) return;
    state.loading = true;
    try { state.ready && sdk().game.loadingStart(); } catch (e) { /* noop */ }
  },
  loadingStop() {
    if (!state.loading) return;
    state.loading = false;
    try { state.ready && sdk().game.loadingStop(); } catch (e) { /* noop */ }
  },
  gameplayStart() {
    if (state.gameplay || state.adPlaying) return;
    state.gameplay = true;
    try { state.ready && sdk().game.gameplayStart(); } catch (e) { /* noop */ }
  },
  gameplayStop() {
    if (!state.gameplay) return;
    state.gameplay = false;
    try { state.ready && sdk().game.gameplayStop(); } catch (e) { /* noop */ }
  },
  happytime() {
    try { state.ready && sdk().game.happytime && sdk().game.happytime(); } catch (e) { /* noop */ }
  },

  // Midgame ad between runs. Always resolves (never blocks the game).
  midgame(minGapSec = 150) {
    return new Promise((resolve) => {
      const now = performance.now() / 1000;
      if (!state.ready || now - state.lastMidgame < minGapSec) return resolve(false);
      state.lastMidgame = now;
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        state.adPlaying = false;
        state.adListeners.forEach((fn) => fn(false));
        resolve(ok);
      };
      try {
        sdk().ad.requestAd('midgame', {
          adStarted: () => {
            state.adPlaying = true;
            state.adListeners.forEach((fn) => fn(true));
          },
          adFinished: () => finish(true),
          adError: () => finish(false),
        });
        setTimeout(() => { if (!state.adPlaying) finish(false); }, 9000);
      } catch (e) {
        finish(false);
      }
    });
  },

  // Rewarded ad. Resolves true only when the ad finished.
  rewarded() {
    return new Promise((resolve) => {
      if (!state.ready) {
        // Local/dev: grant the reward so the feature can be tested.
        return resolve(state.env === 'local' || !state.sdk);
      }
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        state.adPlaying = false;
        state.adListeners.forEach((fn) => fn(false));
        resolve(ok);
      };
      try {
        sdk().ad.requestAd('rewarded', {
          adStarted: () => {
            state.adPlaying = true;
            state.adListeners.forEach((fn) => fn(true));
          },
          adFinished: () => finish(true),
          adError: () => finish(false),
        });
      } catch (e) {
        finish(false);
      }
    });
  },

  // Persistent data: SDK data module when available, localStorage otherwise.
  getItem(key) {
    try {
      if (state.ready && sdk().data && sdk().data.getItem) {
        const v = sdk().data.getItem(key);
        if (v != null) return v;
      }
    } catch (e) { /* noop */ }
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  },
  setItem(key, value) {
    try {
      if (state.ready && sdk().data && sdk().data.setItem) sdk().data.setItem(key, value);
    } catch (e) { /* noop */ }
    try { window.localStorage.setItem(key, value); } catch (e) { /* noop */ }
  },
};
