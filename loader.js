// Havoc City mod loader, run by the bookmarks from the mod browser (https://jjneep.github.io/havoc-mods/).
// Reads mods.json from the repo and runs the newest code, so bookmarks never need reinstalling.
//   window.__HAVOC_MODS_BASE  raw address of the repo (set by the bookmark)
//   window.__HAVOC_MODS_ONLY  a mod id to load just that one; unset = every enabled mod
// Clicking a bookmark again runs the mod again; each mod guards against loading twice (Havoc Replay opens its menu).
(async () => {
  const base = window.__HAVOC_MODS_BASE, only = window.__HAVOC_MODS_ONLY;
  window.__HAVOC_MODS_ONLY = null;
  const W = window.__havocMods || (window.__havocMods = { loaded: {} });
  const note = msg => {   // small corner message so you know what loaded
    const d = document.createElement('div');
    d.textContent = msg;
    d.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;background:rgba(12,12,16,.88);color:#eee;font:12px system-ui,sans-serif;padding:7px 11px;border-radius:8px;pointer-events:none;transition:opacity .4s';
    document.body.appendChild(d); setTimeout(() => { d.style.opacity = 0; }, 3500); setTimeout(() => d.remove(), 4200);
  };
  if (!base) return note('Havoc mods: no repo address set');
  const bust = '?t=' + Date.now();   // skip caches so a new push is picked up straight away
  let list;
  try {
    const r = await fetch(base + 'mods.json' + bust, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    list = (await r.json()).mods; if (!Array.isArray(list)) throw new Error('no mods list');
  } catch (e) { console.error('[havoc-mods]', e); return note('Havoc mods: could not reach the mod repo'); }
  const off = (localStorage.getItem('havocMods.off') || '').split(',').filter(Boolean);
  const on = (localStorage.getItem('havocMods.on') || '').split(',').filter(Boolean);
  const pick = only ? list.filter(m => m.id === only) : list.filter(m => m.default === false ? on.includes(m.id) : !off.includes(m.id));
  if (only && !pick.length) return note('Havoc mods: "' + only + '" is not in the mod list any more');
  const fresh = [];
  for (const m of pick) {
    try {
      const r = await fetch(base + m.file + bust, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const code = await r.text(), again = !!W.loaded[m.id];
      W.loaded[m.id] = m.version;
      const s = document.createElement('script');
      s.textContent = code + '\n//# sourceURL=havoc-mod-' + m.id + '.js';
      document.head.appendChild(s); s.remove();
      if (!again) fresh.push(m.name + ' ' + m.version);
    } catch (e) { console.error('[havoc-mods] ' + m.id, e); note('Havoc mods: could not load ' + m.name); }
  }
  if (fresh.length) note('Havoc mods loaded: ' + fresh.join(', '));
  else if (!pick.length) note('Havoc mods: nothing enabled');
})();
