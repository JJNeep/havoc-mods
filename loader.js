// Havoc City mod loader (used by the bookmarklet). Fetches mods.json from the mod repo and runs every enabled mod,
// always the latest version on GitHub. Mods can be switched off with: localStorage['havocMods.off'] = 'mod-id,other-id'
(async () => {
  const base = window.__HAVOC_MODS_BASE;
  const W = window.__havocMods || (window.__havocMods = { loaded: {} });
  const note = msg => {   // small corner message so you know what loaded
    const d = document.createElement('div');
    d.textContent = msg;
    d.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;background:rgba(12,12,16,.88);color:#eee;font:12px system-ui,sans-serif;padding:7px 11px;border-radius:8px;pointer-events:none;transition:opacity .4s';
    document.body.appendChild(d); setTimeout(() => { d.style.opacity = 0; }, 3500); setTimeout(() => d.remove(), 4200);
  };
  if (!base) return note('Havoc mods: no repo address set');
  if (Object.keys(W.loaded).length) {   // clicked again: open the replay menu instead of loading twice
    if (window.__hcr) window.__hcr.toggle(); else note('Havoc mods already loaded');
    return;
  }
  const bust = '?t=' + Date.now();   // skip caches so a new push is picked up straight away
  let list;
  try { const r = await fetch(base + 'mods.json' + bust, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); list = (await r.json()).mods; if (!Array.isArray(list)) throw new Error('no mods list'); }
  catch (e) { console.error('[havoc-mods]', e); return note('Havoc mods: could not reach the mod repo'); }
  const off = (localStorage.getItem('havocMods.off') || '').split(',').filter(Boolean);
  const done = [];
  for (const m of list) {
    if (off.includes(m.id) || (m.default === false && !(localStorage.getItem('havocMods.on') || '').split(',').includes(m.id))) continue;
    try {
      const r = await fetch(base + m.file + bust, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); const code = await r.text();
      const s = document.createElement('script');
      s.textContent = code + '\n//# sourceURL=havoc-mod-' + m.id + '.js';
      document.head.appendChild(s); s.remove();
      W.loaded[m.id] = m.version; done.push(m.name + ' ' + m.version);
    } catch (e) { console.error('[havoc-mods] ' + m.id, e); }
  }
  note(done.length ? 'Havoc mods loaded: ' + done.join(', ') : 'Havoc mods: nothing enabled');
})();
