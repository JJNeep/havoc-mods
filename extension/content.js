// Runs on the Havoc City page, on Chrome's side of it: as the page opens, fetches the Havoc Mod API from GitHub and hands
// it to main.js with your mod choices (the API then loads your mods). Keeps your choices in Chrome's storage when you
// tick them in the game's Mods menu, and passes the popup's buttons through to the page.
(async () => {
  const DEFAULT_BASE = 'https://raw.githubusercontent.com/JJNeep/havoc-mods/main/';
  const { base = DEFAULT_BASE, off = [], on = [] } = await chrome.storage.sync.get(['base', 'off', 'on']);
  let code;
  try {
    const r = await fetch(base + 'api.js?t=' + Date.now(), { cache: 'no-store' });   // always the latest push
    if (!r.ok) throw new Error('HTTP ' + r.status);
    code = await r.text();
  } catch (e) { console.warn('[havoc-mods] could not load the mod API from ' + base, e); return; }
  window.postMessage({ type: 'havoc-mods-api', code, base, sel: { on, off } }, '*');
})();

const waiting = {}; let n = 0;
window.addEventListener('message', e => {
  const d = e.data;
  if (e.source !== window || !d) return;
  if (d.type === 'havoc-mods-save' && d.sel) {   // ticked or unticked in the game's Mods menu
    const ids = a => (Array.isArray(a) ? a : []).filter(x => typeof x === 'string' && /^[a-z0-9_-]+$/i.test(x));
    chrome.storage.sync.set({ on: ids(d.sel.on), off: ids(d.sel.off) });
  } else if (d.type === 'havoc-mods-reply' && waiting[d.n]) { waiting[d.n](d.data); delete waiting[d.n]; }
});
// changed in the popup: the page's Mods menu shows it
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'sync' || !(ch.on || ch.off)) return;
  chrome.storage.sync.get(['on', 'off']).then(s => window.postMessage({ type: 'havoc-mods-sel', sel: { on: s.on || [], off: s.off || [] } }, '*'));
});
// the popup: what's running here, load a mod now, open a mod's menu, open the Mods menu
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg.cmd !== 'string') return;
  const k = ++n; waiting[k] = reply;
  window.postMessage({ type: 'havoc-mods-cmd', n: k, cmd: msg.cmd, id: msg.id }, '*');
  setTimeout(() => { if (waiting[k]) { waiting[k]({ error: 'The page didn\'t answer' }); delete waiting[k]; } }, msg.cmd === 'load' ? 20000 : 3000);
  return true;   // (answering later)
});
