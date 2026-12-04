// Runs inside the game page itself (Chrome blocks script tags added by the extension's isolated script),
// and runs mod code handed over by content.js. Only accepts messages from this same window, not from iframes.
window.addEventListener('message', e => {
  const d = e.data;
  if (e.source !== window || !d || d.type !== 'havoc-mod' || typeof d.code !== 'string') return;
  (window.__havocMods = window.__havocMods || { loaded: {} }).loaded[d.id] = d.version;
  const s = document.createElement('script');
  s.textContent = d.code + '\n//# sourceURL=havoc-mod-' + d.id + '.js';
  (document.head || document.documentElement).appendChild(s); s.remove();
});
