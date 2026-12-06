# Havoc City mods

Mods for [Havoc City](https://gooberguy811-del.github.io/havoc-city/). Everything loads straight from this repo, so pushing a new version here updates every install. There's nothing to reinstall.

**Get the mods: https://jjneep.github.io/havoc-mods/**. The mod browser lists every mod in `mods.json` with a drag-to-bookmarks button for each.

| Mod | What it does |
| --- | --- |
| **Havoc Replay** (`mods/havoc-replay.js`) | Instant replay of the last 15 s to 5 min, plus unlimited manual recording. Free cam (hold right mouse to fly), orbit and game cams, slow-mo, and saving or opening `.hcr` replay files. Press `` ` `` in game for the menu. |
| **Havoc GPS** (`mods/havoc-gps.js`) | Sat-nav for the real Perth map. Press `/` to search suburbs, streets, shops and landmarks, or right-click the big map (`M`) to drop a pin. Routes along the real roads, keeping to one-way streets, with turn-by-turn directions, a line on the road and the minimap, an optional floating arrow and voice, and it routes you to job markers by itself. Only works on the real Perth map, not the legacy maps. |
| **Havoc Pad** (`mods/havoc-pad.js`) | Controller support built for the PS5 DualSense: rumble from crashes, gunfire, explosions and the engine, adaptive triggers (the throttle stiffens the faster you go, each gun has its own trigger feel), the light bar (your health, police lights when you're wanted) and steering that gets heavier with speed. In a car, square flies (the thrusters) and D-pad up is the horn; Create opens the backpack; a tap on the touchpad opens the map, where the touchpad is a trackpad, the left stick moves the map, the right stick zooms, ✕ clicks, □ drops a GPS pin and △ finds you. Hold L1 for the weapon wheel, hold the touchpad for the action wheel (Menus, Vehicle, Combat, Extras, each its own wheel); the game pauses while a wheel is up. With a USB cable the game's sound can also play on the controller's speaker (or headphones plugged into it), alongside your computer's or instead of it, with its own volume; Chrome asks about the microphone once, because that's what lets a page list the controller's speaker. A cursor works every menu. Xbox and other controllers get everything except the triggers, the light bar, the trackpad and the speaker. The DualSense extras need Chrome or Edge on a computer and one click on **Turn on** the first time. |

## Option 1: Chrome extension (loads mods automatically)

1. Download this repo (Code → Download ZIP) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked** and pick the `extension` folder.
3. Open Havoc City. That's it.
   Your mods load on their own every time, always the newest version from GitHub. Use the popup to switch mods on or off.

To play a downloaded copy of the game (`Havoc-City.html`), also turn on **Allow access to file URLs** in the extension's details.

## Option 2: Bookmarks (one click per session)

Open the [mod browser](https://jjneep.github.io/havoc-mods/) and drag a mod's red button, or **All mods**, onto your bookmarks bar. Then click it on the game page. Clicking it again opens the mod's menu (Havoc Replay) instead of loading it twice.

The browser builds every button from `mods.json` when the page loads, so a new mod gets a button as soon as it's pushed.

## Adding or updating a mod

- Put the mod's code in `mods/your-mod.js` and add an entry to `mods.json`:
  ```json
  { "id": "your-mod", "name": "Your Mod", "version": "1.0", "file": "mods/your-mod.js", "description": "What it does", "default": true,
    "image": "images/your-mod.jpg", "howto": "How to use it in game", "tags": ["camera"] }
  ```
  `image`, `howto` and `tags` are optional and only used by the mod browser. `id` may only use letters, numbers, `-` and `_`.
  `"default": false` means a mod starts switched off until you tick it in the popup.
- Bump `version` when you change a mod. The popup and the in-game message show it, so you can tell the new code arrived.
- Each mod runs in the game page, the same as pasting it into the console. If a mod can be loaded twice, it should guard against that itself (Havoc Replay does).

GitHub's raw file server can take a few minutes to show a fresh push. The loaders ask it not to cache, but if an update doesn't show up straight away, wait a minute and reload.
