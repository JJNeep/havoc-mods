// Runs inside the game page itself (Chrome blocks script tags added from the extension's own side): starts the Havoc
// Mod API as the page opens, with the code and your mod choices content.js brings, and answers the popup's buttons.
// Only listens to messages from this same window, not from frames.
(() => {
  window.addEventListener('message', e => {
    const d = e.data;
    if (e.source !== window || !d || typeof d.type !== 'string') return;
    if (d.type === 'havoc-mods-api' && typeof d.code === 'string') {
      if (!window.HavocMods) {
        window.__HAVOC_MODS_HOST = { base: d.base, sel: d.sel || {}, save: sel => window.postMessage({ type: 'havoc-mods-save', sel }, '*') };
        const s = document.createElement('script');
        s.textContent = d.code + '\n//# sourceURL=havoc-mods-api.js';
        (document.head || document.documentElement).appendChild(s); s.remove();
      }
      if (window.HavocMods) window.HavocMods.boot('extension');
    } else if (d.type === 'havoc-mods-sel' && window.HavocMods && d.sel) window.HavocMods._setSel(d.sel);
    else if (d.type === 'havoc-mods-cmd') answer(d);
  });
  async function answer(d) {
    const H = window.HavocMods; let data;
    try {
      if (!H) data = { error: 'The mod API isn\'t running on this page' };
      else if (d.cmd === 'state') data = { api: H.api, loaded: Object.assign({}, (window.__havocMods || {}).loaded), menuOpen: H.menu.isOpen(),
        mods: H.mods().map(m => ({ id: m.id, name: m.name, version: m.version, menu: typeof m.menu === 'function' })) };
      else if (d.cmd === 'load') { await H.load(d.id); data = { ok: true }; }
      else if (d.cmd === 'menu') data = { ok: H.openMenu(d.id) };
      else if (d.cmd === 'mods') { H.menu.open(); data = { ok: true }; }
      else data = { error: 'unknown command' };
    } catch (err) { data = { error: String(err && err.message || err) }; }
    window.postMessage({ type: 'havoc-mods-reply', n: d.n, data }, '*');
  }
})();
