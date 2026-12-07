# Havoc Mod API

`api.js` is what every Havoc City mod in this repo shares. It lives on the page as `window.HavocMods`, and it's always there before a mod runs:

- the **Mods** bookmark (`loader.js`) loads it, then the mods you've ticked, then opens the Mods menu;
- the **Chrome extension** loads it as the game page opens, then your ticked mods;
- a **single-mod** bookmark loads it, then just that mod;
- a mod loaded any other way (pasted into the console, an old extension) fetches it first, with the preamble below.

API version: **1.0** (`HavocMods.api`).

## A mod, start to finish

```js
// My Mod: what it does.
(main => {   // the preamble: the API if it's here, else fetch it first
  if (window.HavocMods) return main(window.HavocMods);
  const base = window.__HAVOC_MODS_BASE || 'https://raw.githubusercontent.com/JJNeep/havoc-mods/main/';
  const p = window.__havocModsApiP || (window.__havocModsApiP = fetch(base + 'api.js?t=' + Date.now(), { cache: 'no-store' })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
    .then(code => { if (window.HavocMods) return; const s = document.createElement('script'); s.textContent = code; document.head.appendChild(s); s.remove(); }));
  p.then(() => main(window.HavocMods), e => alert('This mod needs the Havoc Mod API, and it could not be downloaded.'));
})(api => {
  'use strict';
  if (window.__myMod) return window.__myMod.open();   // loaded twice: open its menu instead

  const cfg = api.store('mymod.cfg', { loud: true });   // saved settings
  const panel = document.createElement('div');
  panel.id = 'mymod'; panel.hidden = true; panel.textContent = 'Hello from My Mod';
  document.body.appendChild(panel);
  const open = () => { panel.hidden = !panel.hidden; };

  api.three.onRender((renderer, scene, camera) => {
    // runs before each scene is drawn
  });

  window.__myMod = { open };
  api.register({ id: 'my-mod', name: 'My Mod', version: '1.0', menu: open, overlay: '#mymod', keys: [['KeyK', 'does a thing']] });
});
```

Then add it to `mods.json` (see the README) and it shows up in the mod browser, the Mods menu and the extension's popup.

## Reference

### Mods and the Mods menu

| | |
| --- | --- |
| `register(meta)` | Tell everyone your mod is running. `meta`: `id` (as in `mods.json`), `name`, `version`, and optionally `menu` (a function that opens your mod's menu: the Mods menu, the extension popup and Havoc Pad's action wheel get a button for it), `overlay` (your menu's element: a CSS selector, an element, a function returning one, or an array of those; Havoc Pad's controller cursor works in it and the game counts as "in a menu"), `keys` (a list of `[key, what it does]` shown in the Mods menu; key codes like `KeyK`, `Slash`, `Backquote` are shown as the key), `short` (a short name for the action wheel), `icon` (an SVG path, 24 × 24, drawn as a line, for the action wheel). Returns what it stored. |
| `mods()`, `mod(id)` | The mods that have registered. |
| `isLoaded(id)` | Whether a mod is running (or on its way). |
| `openMenu(id)` | Open that mod's menu (closes the Mods menu first). |
| `load(id)` | Load a mod from `mods.json` now. A promise of its `register` info. |
| `catalog()` | A promise of the mod list in `mods.json`. |
| `menu.open()`, `menu.close()`, `menu.toggle()`, `menu.isOpen()` | The Mods menu (<kbd>F2</kbd>). It pauses the game while it's open. |
| `wanted(m)`, `setWanted(m, on)` | Whether a mod from `mods.json` is ticked to load, and tick it. |
| `base` | The repo everything loads from. |
| `host` | `'bookmark'` or `'extension'`. |

### The game

| | |
| --- | --- |
| `three.onRender(fn)` | `fn(renderer, scene, camera)` before each scene is drawn (`this` is the scene). One shared hook, so mods don't trip over each other. Returns a function that removes it. |
| `three.THREE`, `three.renderer`, `three.scene`, `three.camera` | three.js, and the last renderer, scene and camera the game drew with. |
| `game.paused()` | Whether the game is paused (by its pause menu, or quietly by a mod). |
| `game.pause({ quiet })` | Pause it. `quiet: true` keeps the pause menu out of sight. Returns `true` if this call paused it, and then you `resume()` it. |
| `game.resume()` | Carry on. |
| `game.overlay()` | The menu that's open, `{ key, el }`, or `null`: a mod's (`key` is its id), the Mods menu (`'mods'`), or the game's: `'settings'`, `'friends'`, `'inv'`, `'jobs'`, `'quests'`, `'bench'`, `'map'`, `'pause'`, `'garage'`, `'menu'`. |
| `game.mode()` | `'menu'`, `'plane'`, `'foot'` or `'car'`. |
| `game.hud()` | What the HUD shows: `kmh`, `hp` and `nitro` (0 to 1), `gear`, `weapon`, `mag` (rounds left, -1 for none), `reloading`, `stars`. |
| `input.key(code, down)` | Hold or let go of one of the game's keyboard keys (`'KeyH'`, `'Space'`, `'Digit3'`...). Held keys are repeated now and then, as the game drops keys when the window loses focus. |
| `input.tap(code)` | Press and let go. |
| `input.releaseAll()`, `input.held()` | Let go of everything; what's held. |
| `audio.onReady(fn)` | `fn(node)` once the game's sound is found: its last node before the speakers (the API was there first, as with the extension), or the gain every sound feeds (it came later). Connect a copy from it. |
| `audio.node`, `audio.context` | The same, once found. |
| `audio.ignore(context)` | Leave your own audio context out of the search. |

### Odds and ends

| | |
| --- | --- |
| `store(key, defaults)` | A settings object kept in the page's storage under `key`, filled in from `defaults`. Change it, then call `.save()`. |
| `ui.toast(text, ms)` | A short message at the top of the screen. |
| `ui.css(id, text)` | Add a style sheet once. |
| `ui.overlay(key, find)` | Count an element as a menu (what `register`'s `overlay` does). |
| `on(event, fn)` | `'register'` (a mod registered), `'audio'` (the game's sound was found), `'menu'` (the Mods menu opened, `true`, or closed, `false`). Returns a function that stops listening. |
