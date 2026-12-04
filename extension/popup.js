const $ = id => document.getElementById(id);
const status = (msg, err) => { $('status').textContent = msg; $('status').className = 'status' + (err ? ' err' : ''); };

async function load() {
  const { base = HAVOC_DEFAULT_BASE, off = [], on = [] } = await chrome.storage.sync.get(['base', 'off', 'on']);
  $('base').value = base;
  $('mods').textContent = '';
  status('Checking ' + base + ' ...');
  let mods;
  try { const r = await fetch(base + 'mods.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); mods = (await r.json()).mods; if (!Array.isArray(mods)) throw new Error('no mods list'); }
  catch (e) { return status('Could not read mods.json from that repo. Is the link right and the repo public?', true); }
  status(mods.length + ' mod' + (mods.length === 1 ? '' : 's') + ' in your repo');
  for (const m of mods) {
    const enabled = m.default === false ? on.includes(m.id) : !off.includes(m.id);
    const row = document.createElement('label'); row.className = 'mod';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = enabled; cb.dataset.id = m.id; cb.dataset.def = m.default === false ? '0' : '1';
    const txt = document.createElement('div');
    const b = document.createElement('b'); b.textContent = m.name + ' ' + (m.version || '');
    const s = document.createElement('span'); s.textContent = m.description || '';
    txt.append(b, s); row.append(cb, txt); $('mods').append(row);
    cb.addEventListener('change', saveToggles);
  }
}
async function saveToggles() {
  const off = [], on = [];
  for (const cb of document.querySelectorAll('#mods input')) {
    if (cb.dataset.def === '1' && !cb.checked) off.push(cb.dataset.id);
    if (cb.dataset.def === '0' && cb.checked) on.push(cb.dataset.id);
  }
  await chrome.storage.sync.set({ off, on });
  status('Saved. Reload the game to apply.');
}
$('saveBase').addEventListener('click', async () => { await chrome.storage.sync.set({ base: havocBase($('base').value) }); load(); });
$('reload').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.tabs.reload(tab.id);
  window.close();
});
load();
