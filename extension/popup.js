const $ = id => document.getElementById(id);
const status = (msg, err) => { $('status').textContent = msg; $('status').className = 'status' + (err ? ' err' : ''); };
let tab = null, page = null, mods = [], sel = { on: [], off: [] }, base = HAVOC_DEFAULT_BASE;
// the game tab: content.js passes these through to the page (no answer: this tab isn't the game)
const send = (cmd, id) => tab ? chrome.tabs.sendMessage(tab.id, { cmd, id }).catch(() => null) : Promise.resolve(null);
const wanted = m => m.default === false ? sel.on.includes(m.id) : !sel.off.includes(m.id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

async function init() {
  const st = await chrome.storage.sync.get(['base', 'off', 'on']);
  base = st.base || HAVOC_DEFAULT_BASE; sel = { on: st.on || [], off: st.off || [] }; $('base').value = base;
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  page = await send('state');
  status('Checking ' + base + ' ...');
  try {
    const r = await fetch(base + 'mods.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status);
    mods = (await r.json()).mods; if (!Array.isArray(mods)) throw new Error('no mods list');
    status('');
  } catch (e) { mods = []; status('Could not read mods.json from that repo. Is the link right and the repo public?', true); $('repo').open = true; }
  draw();
}
function draw() {
  const g = $('game'); g.textContent = '';
  const live = page && !page.error;
  $('api').textContent = live && page.api ? 'Mod API ' + page.api : '';
  if (live) {
    const n = Object.keys(page.loaded || {}).length;
    g.append(el('span', null, n ? n + ' mod' + (n === 1 ? '' : 's') + ' running in this game' : 'No mods running in this game yet'));
    const b = el('button', 'accent', 'Open the Mods menu'); b.id = 'openMods'; b.title = 'The same list, in the game (F2)';
    b.onclick = async () => { await send('mods'); window.close(); };
    g.append(b);
  } else g.append(el('span', 'dim', page && page.error ? 'Reload the game to start the mods on it.' : 'Open Havoc City to see what\'s running and open mod menus.'));
  const list = $('mods'); list.textContent = '';
  for (const m of mods) {
    const running = live && page.loaded && page.loaded[m.id], reg = live && (page.mods || []).find(x => x.id === m.id);
    const row = el('div', 'mod' + (running ? ' on' : '')); row.dataset.id = m.id;
    const sw = el('label', 'sw'); sw.title = 'Load this mod every time the game opens';
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = wanted(m); cb.onchange = () => toggle(m, cb.checked);
    sw.append(cb, el('span'));
    const txt = el('div', 'txt'), nm = el('div', 'name');
    nm.append(el('b', null, m.name), el('span', 'ver', m.version || ''));
    if (running) nm.append(el('span', 'run', 'Running'));
    txt.append(nm, el('div', 'desc', m.description || ''));
    if (running && m.version && running !== m.version) txt.append(el('div', 'note', 'Version ' + m.version + ' is out: reload the game to get it'));
    else if (running && !cb.checked) txt.append(el('div', 'note', 'Won\'t load next time (reload the game to switch it off now)'));
    const side = el('div', 'side');
    if (reg && reg.menu) { const b = el('button', 'accent', 'Menu'); b.dataset.a = 'menu'; b.onclick = async () => { await send('menu', m.id); window.close(); }; side.append(b); }
    row.append(sw, txt, side); list.append(row);
  }
}
async function toggle(m, on) {
  sel.on = sel.on.filter(x => x !== m.id); sel.off = sel.off.filter(x => x !== m.id);
  if (on !== (m.default !== false)) (on ? sel.on : sel.off).push(m.id);
  await chrome.storage.sync.set({ on: sel.on, off: sel.off });
  if (on && page && !page.error && !(page.loaded || {})[m.id]) {   // the game's open: load it right away
    status('Loading ' + m.name + ' ...');
    const r = await send('load', m.id);
    status(r && r.ok ? m.name + ' loaded' : 'Couldn\'t load ' + m.name + (r && r.error ? ': ' + r.error : ''), !(r && r.ok));
    page = await send('state');
  } else status(page && !page.error ? 'Saved' : 'Saved. It loads next time you open the game.');
  draw();
}
$('saveBase').addEventListener('click', async () => { await chrome.storage.sync.set({ base: havocBase($('base').value) }); init(); });
$('reload').addEventListener('click', () => { if (tab) chrome.tabs.reload(tab.id); window.close(); });
init();
