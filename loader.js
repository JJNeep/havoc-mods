// Havoc City mod loader, run by the bookmarks from the mod browser (https://jjneep.github.io/havoc-mods/).
// Brings in the Havoc Mod API (api.js), then either opens the Mods menu (the Mods bookmark: your ticked mods load first)
// or loads one mod on its own (a single-mod bookmark). It reads the newest code from the repo every time, so
// bookmarks never need reinstalling.
//   window.__HAVOC_MODS_BASE  raw address of the repo (set by the bookmark)
//   window.__HAVOC_MODS_ONLY  a mod id: load just that one (clicking again opens its menu)
(async () => {
  const base = window.__HAVOC_MODS_BASE || 'https://raw.githubusercontent.com/JJNeep/havoc-mods/main/', only = window.__HAVOC_MODS_ONLY;
  window.__HAVOC_MODS_BASE = base; window.__HAVOC_MODS_ONLY = null;
  if (!window.HavocMods) {
    try {
      const r = await fetch(base + 'api.js?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const s = document.createElement('script');
      s.textContent = (await r.text()) + '\n//# sourceURL=havoc-mods-api.js';
      (document.head || document.documentElement).appendChild(s); s.remove();
    } catch (e) { console.error('[havoc-mods]', e); alert('Havoc mods: couldn\'t reach the mod repo (' + (e.message || e) + ').'); return; }
  }
  window.HavocMods.boot(only ? 'one' : 'menu', { id: only });
})();
