// Runs on the Havoc City page: fetch the mod list from GitHub and run every enabled mod in the page.
(async () => {
  const DEFAULT_BASE = 'https://raw.githubusercontent.com/JJNeep/havoc-mods/main/';
  const { base = DEFAULT_BASE, off = [], on = [] } = await chrome.storage.sync.get(['base', 'off', 'on']);
  const bust = '?t=' + Date.now();   // always the latest push
  let mods;
  try { const r = await fetch(base + 'mods.json' + bust, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); mods = (await r.json()).mods; if (!Array.isArray(mods)) throw new Error('mods.json has no mods list'); }
  catch (e) { console.warn('[havoc-mods] could not load the mod list from ' + base, e); return; }
  for (const m of mods) {
    const enabled = m.default === false ? on.includes(m.id) : !off.includes(m.id);
    if (!enabled) continue;
    try {
      const r = await fetch(base + m.file + bust, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); const code = await r.text();
      window.postMessage({ type: 'havoc-mod', id: m.id, version: m.version, code }, '*');   // main.js runs it inside the page
      console.log('[havoc-mods] loaded ' + m.name + ' ' + m.version);
    } catch (e) { console.warn('[havoc-mods] could not load ' + m.id, e); }
  }
})();
