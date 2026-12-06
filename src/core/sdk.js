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

// Ad callbacks that always restore the "ad playing" flag (and with it the
// game's audio and pause state), even when an ad starts late or errors.
function adCallbacks(onEnd) {
  let ended = false;
  const end = (ok) => {
    if (state.adPlaying) {
      state.adPlaying = false;
      state.adListeners.forEach((fn) => fn(false));
    }
    if (!ended) { ended = true; onEnd(ok); }
  };
  return {
    adStarted: () => {
      state.adPlaying = true;
      state.adListeners.forEach((fn) => fn(true));
    },
    adFinished: () => end(true),
    adError: () => end(false),
  };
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
      const settle = (ok) => {
        if (done) return;
        done = true;
        resolve(ok);
      };
      try {
        sdk().ad.requestAd('midgame', adCallbacks((ok) => settle(ok)));
        // an ad that never starts must not hold up the next run
        setTimeout(() => { if (!state.adPlaying) settle(false); }, 9000);
      } catch (e) {
        settle(false);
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
      try {
        sdk().ad.requestAd('rewarded', adCallbacks(resolve));
      } catch (e) {
        resolve(false);
      }
    });
  },

  // Persistent data. On CrazyGames the SDK data module is the only store: it
  // keeps progress in the player's account (and locally for guests), so it
  // follows them across devices. localStorage is used only when the SDK is
  // not running (local builds, other hosts), and read once as a fallback so a
  // save made before the data module existed is not lost.
  get cloudSave() { return !!(state.ready && sdk() && sdk().data && sdk().data.setItem); },
  getItem(key) {
    if (SDK.cloudSave) {
      try {
        const v = sdk().data.getItem(key);
        if (v != null) return v;
      } catch (e) { /* fall through to the local copy */ }
    }
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  },
  setItem(key, value) {
    if (SDK.cloudSave) {
      try { sdk().data.setItem(key, value); return; } catch (e) { /* fall back to local */ }
    }
    try { window.localStorage.setItem(key, value); } catch (e) { /* noop */ }
  },
};
