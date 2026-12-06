# Loamline

A downhill mountain-bike game for the browser, built for CrazyGames with three.js.
Twelve procedurally built trails across four biomes (Pinecrest Meadows, Ember Canyon,
Fogwood Hollow, Frostpeak), with bermed corners, jump lines, rock gardens, creeks and
bridges, checkpoints, hidden relics, ghosts of your best run, medals, five bikes,
paints and outfits.

The game drops you straight onto the first trail after loading; menus only appear
when you pause or finish.

## Controls

| Key | Action |
| --- | --- |
| W / ↑ | Pedal; pull back in the air |
| S / ↓ | Brake; push forward in the air |
| A D / ← → | Steer |
| Space | Hold to preload, release to bunny hop |
| R | Back to last checkpoint |
| T | Restart run |
| Esc | Pause |

Touch screens get on-screen buttons; gamepads work too.

## Development

```sh
npm install
npm run dev     # http://localhost:5173
npm run build   # production build in dist/
npm run zip     # build one self-contained index.html, zipped into crazygames-upload/
npm run build:artifact  # standalone build in dist-artifact/: three.js from jsDelivr, no SDK
```

Upload `crazygames-upload/loamline-crazygames.zip` to the CrazyGames developer portal as an HTML5
game. The zip holds a single `index.html` with all code and styles inlined; only the CrazyGames
SDK script is loaded from the platform. The listing text and gameplay videos are in the same folder.

## CrazyGames SDK

The SDK v3 script is loaded in `index.html`; `src/core/sdk.js` wraps it so the game
also runs without it (locally or offline). It uses:

- `loadingStart` / `loadingStop` around every trail load
- `gameplayStart` / `gameplayStop` when riding starts, and on pause, results and ads
- `happytime` on personal bests and gold medals
- midgame ads between runs (at most one every 150 s), with audio muted during the ad
- a rewarded ad to try a locked bike for one run
- the SDK data module for all saves (progress, settings, ghosts), so progress follows a
  logged-in player across devices; `localStorage` is used only when the SDK is not running
- the platform mute setting
