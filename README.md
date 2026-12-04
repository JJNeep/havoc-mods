# Havoc City mods

Mods for [Havoc City](https://gooberguy811-del.github.io/havoc-city/). Everything loads straight from this repo, so pushing a new version here updates every install. There's nothing to reinstall.

| Mod | What it does |
| --- | --- |
| **Havoc Replay** (`mods/havoc-replay.js`) | Instant replay of the last 15 s to 5 min, plus unlimited manual recording. Free cam (hold right mouse to fly), orbit and game cams, slow-mo, and saving or opening `.hcr` replay files. Press `` ` `` in game for the menu. |

## Option 1: Chrome extension (loads mods automatically)

1. Download this repo (Code → Download ZIP) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked** and pick the `extension` folder.
3. Open Havoc City. That's it.
   Your mods load on their own every time, always the newest version from GitHub. Use the popup to switch mods on or off.

To play a downloaded copy of the game (`Havoc-City.html`), also turn on **Allow access to file URLs** in the extension's details.

## Option 2: Bookmarklet (one click per session)

Make a new bookmark called **Havoc Mods** and paste this as its URL:

```
javascript:(async()=>{const B='https://raw.githubusercontent.com/JJNeep/havoc-mods/main/';window.__HAVOC_MODS_BASE=B;const t=await(await fetch(B+'loader.js?t='+Date.now(),{cache:'no-store'})).text();const s=document.createElement('script');s.textContent=t;document.head.appendChild(s);s.remove()})()
```

Click it once the game page is open. Clicking it again opens the replay menu.

## Adding or updating a mod

- Put the mod's code in `mods/your-mod.js` and add an entry to `mods.json`:
  ```json
  { "id": "your-mod", "name": "Your Mod", "version": "1.0", "file": "mods/your-mod.js", "description": "What it does", "default": true }
  ```
  `"default": false` means a mod starts switched off until you tick it in the popup.
- Bump `version` when you change a mod. The popup and the in-game message show it, so you can tell the new code arrived.
- Each mod runs in the game page, the same as pasting it into the console. If a mod can be loaded twice, it should guard against that itself (Havoc Replay does).

GitHub's raw file server can take a few minutes to show a fresh push. The loaders ask it not to cache, but if an update doesn't show up straight away, wait a minute and reload.
