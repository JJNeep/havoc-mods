// Havoc Mod API: what every Havoc City mod shares, and the Mods menu.
// Loaded first by the Mods bookmark, by the Chrome extension (as the page opens), and by each single-mod bookmark;
// a mod that finds it missing loads it itself. Everything is on window.HavocMods. API.md in the repo explains it all.
(() => {
  'use strict';
  if (window.HavocMods) return;
  const DEFAULT_BASE = 'https://raw.githubusercontent.com/JJNeep/havoc-mods/main/';
  const HOST = window.__HAVOC_MODS_HOST || null;   // the Chrome extension leaves this before running us
  const H = window.HavocMods = { api: '1.0', host: HOST ? 'extension' : 'bookmark', base: (HOST && HOST.base) || window.__HAVOC_MODS_BASE || DEFAULT_BASE };
  const $ = id => document.getElementById(id);
  const now = () => performance.now();
  const shown = el => !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const domReady = () => document.readyState === 'loading' ? new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true })) : Promise.resolve();
  const newer = (a, b) => { const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

  // ---------------------------------------------------------------------
  //  EVENTS: 'register' (a mod arrived), 'audio' (the game's sound was found), 'menu' (the Mods menu opened or closed)
  // ---------------------------------------------------------------------
  const EV = {};
  H.on = (ev, fn) => { (EV[ev] || (EV[ev] = new Set())).add(fn); return () => EV[ev].delete(fn); };
  H.emit = (ev, ...a) => { for (const fn of [...(EV[ev] || [])]) { try { fn(...a); } catch (e) { console.error('[havoc-mods] ' + ev, e); } } };

  // ---------------------------------------------------------------------
  //  SETTINGS: one saved object per key, with .save()
  // ---------------------------------------------------------------------
  H.store = (key, defaults) => {
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { }
    const o = Object.assign({}, defaults, saved);
    Object.defineProperty(o, 'save', { value() { try { localStorage.setItem(key, JSON.stringify(o)); } catch (e) { } } });
    return o;
  };

  // ---------------------------------------------------------------------
  //  WHICH MODS LOAD BY THEMSELVES: mods.json's "default" says, unless you've ticked or unticked one.
  //  Kept in this page's storage for the bookmark, in Chrome's for the extension (it hands them over)
  // ---------------------------------------------------------------------
  const list = k => { try { return (localStorage.getItem(k) || '').split(',').filter(Boolean); } catch (e) { return []; } };
  let sel = HOST && HOST.sel ? { on: [...(HOST.sel.on || [])], off: [...(HOST.sel.off || [])] } : { on: list('havocMods.on'), off: list('havocMods.off') };
  const byDefault = m => m.default !== false;
  H.wanted = m => byDefault(m) ? !sel.off.includes(m.id) : sel.on.includes(m.id);
  H.setWanted = (m, on) => {
    sel.on = sel.on.filter(x => x !== m.id); sel.off = sel.off.filter(x => x !== m.id);
    if (on !== byDefault(m)) (on ? sel.on : sel.off).push(m.id);
    if (HOST && HOST.save) HOST.save({ on: sel.on, off: sel.off });
    else { try { localStorage.setItem('havocMods.on', sel.on.join(',')); localStorage.setItem('havocMods.off', sel.off.join(',')); } catch (e) { } }
  };
  H._setSel = s => { sel = { on: [...(s.on || [])], off: [...(s.off || [])] }; drawMenu(); };   // (the extension's popup changed them)

  // ---------------------------------------------------------------------
  //  THE MOD LIST AND LOADING
  // ---------------------------------------------------------------------
  let catP = null;
  H.catalog = fresh => {
    if (!catP || fresh) {
      catP = fetch(H.base + 'mods.json?t=' + Date.now(), { cache: 'no-store' })
        .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(j => (H._cat = (Array.isArray(j.mods) ? j.mods : []).filter(m => /^[a-z0-9_-]+$/i.test(m.id || '') && m.file)));
      catP.catch(() => { catP = null; });
    }
    return catP;
  };
  const MODS = {};                                                      // registered mods: id -> what they told us
  const LOADED = (window.__havocMods || (window.__havocMods = { loaded: {} })).loaded;   // id -> version (older loaders kept this too)
  const STATE = {};                                                     // id -> 'loading' | 'error'
  H.register = meta => {
    if (!meta || !meta.id) throw new Error('HavocMods.register needs an id');
    const m = MODS[meta.id] = Object.assign({ name: meta.id, version: '' }, MODS[meta.id], meta);
    LOADED[m.id] = m.version; delete STATE[m.id];
    if (m.overlay) H.ui.overlay(m.id, m.overlay);
    H.emit('register', m); drawMenu();
    return m;
  };
  H.mods = () => Object.values(MODS);
  H.mod = id => MODS[id] || null;
  H.isLoaded = id => !!(MODS[id] || LOADED[id]);
  H.openMenu = id => {
    const m = MODS[id]; if (!m || typeof m.menu !== 'function') return false;
    closeMenu(); setTimeout(() => { try { m.menu(); } catch (e) { console.error('[havoc-mods] ' + id + ' menu', e); } }, 0);
    return true;
  };
  function run(code, id) {   // into the page itself, like the game's own scripts
    const s = document.createElement('script');
    s.textContent = code + '\n//# sourceURL=havoc-mod-' + id + '.js';
    (document.head || document.documentElement).appendChild(s); s.remove();
  }
  const pending = {};
  H.load = (id, opts = {}) => {
    if (H.isLoaded(id)) { if (opts.open) H.openMenu(id); return Promise.resolve(MODS[id] || null); }
    if (pending[id]) return pending[id];
    STATE[id] = 'loading'; drawMenu();
    pending[id] = (async () => {
      const m = (await H.catalog()).find(x => x.id === id); if (!m) throw new Error('"' + id + '" is not in the mod list');
      const r = await fetch(H.base + m.file + '?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status);
      const code = await r.text();
      LOADED[id] = m.version; run(code, id);
      await new Promise(res => {   // a mod registers once it's up (it may have things to fetch first)
        if (MODS[id]) return res();
        const off = H.on('register', x => { if (x.id === id) { off(); res(); } }); setTimeout(() => { off(); res(); }, 15000);
      });
      return MODS[id] || null;
    })().then(m => { delete pending[id]; delete STATE[id]; drawMenu(); return m; },
      e => { delete pending[id]; delete LOADED[id]; STATE[id] = 'error'; drawMenu(); console.error('[havoc-mods] ' + id, e); throw e; });
    return pending[id];
  };
  let booted = false;
  H.boot = async (how, opt = {}) => {   // how: 'menu' (the Mods bookmark), 'one' (a single-mod bookmark), 'extension'
    await domReady();
    if (how === 'one') {
      const again = H.isLoaded(opt.id);
      try { const m = await H.load(opt.id, { open: again }); if (!again) H.ui.toast((m ? m.name + ' ' + m.version : opt.id) + ' loaded'); }
      catch (e) { H.ui.toast('Couldn\'t load ' + opt.id + ': ' + (e.message || e)); }
      return;
    }
    if (booted) { if (how === 'menu') H.menu.toggle(); return; }
    booted = true;
    let cat; try { cat = await H.catalog(); } catch (e) { H.ui.toast('Havoc mods: couldn\'t reach the mod list'); if (how === 'menu') H.menu.open(); return; }
    const got = [];
    for (const m of cat.filter(m => H.wanted(m) && !H.isLoaded(m.id))) {
      try { await H.load(m.id); got.push(m.name); } catch (e) { H.ui.toast('Couldn\'t load ' + m.name); }
    }
    if (how === 'menu') H.menu.open();
    else if (got.length) H.ui.toast('Mods: ' + got.join(', ') + '. F2 for the Mods menu');
  };

  // ---------------------------------------------------------------------
  //  THREE.JS: one hook on the game's renders, shared. fn(renderer, scene, camera) before every scene is drawn
  // ---------------------------------------------------------------------
  const RF = new Set();
  const three = H.three = { THREE: null, renderer: null, scene: null, camera: null, onRender(fn) { RF.add(fn); hookThree(); return () => RF.delete(fn); } };
  function hookThree() {
    const T = window.THREE; if (!T || !T.Scene) return false;
    three.THREE = T; const P = T.Scene.prototype; if (P.__havocMods) return true;
    const prev = P.onBeforeRender;
    P.onBeforeRender = function (r, sc, cam) {
      if (cam && cam.isPerspectiveCamera) { three.renderer = r; three.scene = sc; three.camera = cam; }
      for (const fn of RF) { try { fn.apply(this, arguments); } catch (e) { console.error('[havoc-mods] render hook', e); } }
      return prev.apply(this, arguments);
    };
    Object.defineProperty(P, '__havocMods', { value: true });
    return true;
  }
  if (!hookThree()) { const t = setInterval(() => { if (hookThree()) clearInterval(t); }, 100); }   // (the extension gets here before three.js)

  // ---------------------------------------------------------------------
  //  THE GAME: pausing, which menu is open, what you're in, the HUD's numbers
  // ---------------------------------------------------------------------
  const OVER = [];   // [key, () => element]: mods' menus first, then the Mods menu, then the game's own
  const GAME_OVER = [['mods', () => $('hmods')], ['settings', () => $('settings')], ['friends', () => $('friends')], ['inv', () => $('inv')], ['jobs', () => $('jobs')],
    ['quests', () => $('qboard')], ['bench', () => $('bench')], ['map', () => $('bigmap')], ['pause', () => $('pause')], ['garage', () => $('garage')], ['menu', () => $('menu')]];
  let quiet = false, scanT = 0, scan = null;
  H.game = {
    // paused: by its pause menu, or quietly by a mod (the pause menu kept out of sight)
    paused: () => { const p = $('pause'); return quiet || (!!p && !p.hidden); },
    pause(o = {}) {   // true if this paused it (then you resume it)
      if (H.game.paused()) return false;
      const b = $('pauseBtn'); if (!b) return false; b.click();
      const p = $('pause'); if (!p || p.hidden) return false;
      if (o.quiet) { p.hidden = true; quiet = true; }
      return true;
    },
    resume() { quiet = false; const r = $('resumeBtn'); if (r) r.click(); },
    // the menu that's open (a mod's, or the game's), checked a few times a second: { key, el } or null
    overlay() {
      const t = now(); if (t < scanT) return scan;
      scanT = t + 100; scan = null;
      for (const [key, f] of OVER.concat(GAME_OVER)) { let el = null; try { el = f(); } catch (e) { } if (el && shown(el)) { scan = { key, el }; break; } }
      return scan;
    },
    mode() {   // 'menu' | 'plane' | 'foot' | 'car'
      if (H.game.overlay()) return 'menu';
      const ui = $('ui'), sr = $('spdrow');
      return ui && ui.classList.contains('flying') ? 'plane' : sr && sr.hidden ? 'foot' : 'car';
    },
    hud() {   // what the HUD shows: speed in km/h, health and nitro 0-1, gear, weapon, rounds in the magazine (-1: none), wanted stars
      const txt = id => { const e = $(id); return e ? e.textContent : ''; }, pc = id => { const e = $(id); return e && e.style.width ? parseFloat(e.style.width) / 100 : null; };
      let kmh = parseFloat(txt('spd')) || 0; if (/mph/i.test(txt('unit'))) kmh *= 1.609;
      const wp = $('wpn'), am = /^(\d+)\s*\/\s*(\d+)/.exec(txt('wpnAmmo')), st = $('stars');
      return { kmh, hp: pc('hpFill') ?? 1, nitro: pc('nitroFill') ?? 0, gear: txt('gear'), weapon: wp && !wp.hidden ? txt('wpnName') : '', mag: am ? +am[1] : -1,
        reloading: /reload/i.test(txt('wpnAmmo')), stars: st ? st.querySelectorAll('svg.on').length : 0 };
    }
  };

  // ---------------------------------------------------------------------
  //  KEYS: press the game's keyboard keys for it (for things it only has on the keyboard)
  // ---------------------------------------------------------------------
  const held = new Map();
  const KEYCHAR = { Space: ' ', Tab: 'Tab', Escape: 'Escape', Slash: '/', Backquote: '`', Enter: 'Enter' };
  const keyName = code => KEYCHAR[code] || (code.startsWith('Key') ? code.slice(3).toLowerCase() : code.startsWith('Digit') ? code.slice(5) : code);
  H.input = {
    key(code, on) {   // hold (on: true) or let go of a key
      if (!!held.get(code) === !!on) return;
      if (on) held.set(code, now()); else held.delete(code);
      const a = document.activeElement, tgt = a && a !== document.body && !/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) ? a : document.body;
      tgt.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, key: keyName(code), bubbles: true, cancelable: true, composed: true }));
    },
    tap(code) { H.input.key(code, true); setTimeout(() => H.input.key(code, false), 70); },
    releaseAll() { for (const code of [...held.keys()]) H.input.key(code, false); },
    held: () => [...held.keys()]
  };
  setInterval(() => {   // a held key is said again now and then, in case the game dropped it (it clears keys when the window blurs)
    const t = now();
    for (const [code, t0] of held) if (t - t0 > 300) { held.set(code, t); document.body.dispatchEvent(new KeyboardEvent('keydown', { code, key: keyName(code), repeat: true, bubbles: true, cancelable: true })); }
  }, 150);

  // ---------------------------------------------------------------------
  //  SOUND: the game's audio, found by watching what it connects. Here first (the extension): its last node before the
  //  speakers. Here later: the gain every sound feeds. Mods connect a copy from it.
  // ---------------------------------------------------------------------
  const ignored = new WeakSet();
  const AU = H.audio = { node: null, context: null, ignore: ctx => ignored.add(ctx), onReady(fn) { if (AU.node) { try { fn(AU.node); } catch (e) { console.error(e); } return () => { }; } return H.on('audio', fn); } };
  if (window.AudioNode) {
    const P = AudioNode.prototype, orig = P.connect, seen = new WeakMap();
    const found = n => { AU.node = n; AU.context = n.context; H.emit('audio', n); };
    P.connect = function (dst) {
      const r = orig.apply(this, arguments);
      try {
        if (!AU.node && dst instanceof AudioNode && !ignored.has(this.context)) {
          if (dst instanceof AudioDestinationNode) found(this);
          else if (dst instanceof GainNode) { const n = (seen.get(dst) || 0) + 1; seen.set(dst, n); if (n >= 3) found(dst); }
        }
      } catch (e) { }
      return r;
    };
  }

  // ---------------------------------------------------------------------
  //  UI: toasts, styles, and telling everyone which elements are your menus (so a controller's cursor works in them)
  // ---------------------------------------------------------------------
  let root = null;
  const css = (id, text) => { if ($(id)) return; const s = document.createElement('style'); s.id = id; s.textContent = text; (document.head || document.documentElement).appendChild(s); };
  function ensureRoot() {
    if (root && root.isConnected) return root;
    css('hmods-css', CSS);
    root = document.createElement('div'); root.id = 'havoc-mods'; document.body.appendChild(root);
    return root;
  }
  let toastT = 0;
  H.ui = {
    css,
    toast(text, ms = 3500) {
      if (!document.body) return; ensureRoot();
      let t = root.querySelector('.hm-toast'); if (!t) { t = document.createElement('div'); t.className = 'hm-toast'; root.appendChild(t); }
      t.textContent = text; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
    },
    overlay(key, find) {   // find: a CSS selector, an element, or a function giving the element. Several: an array
      const fs = [].concat(find).map(f => typeof f === 'string' ? () => [...document.querySelectorAll(f)].find(shown) || null : typeof f === 'function' ? f : () => f);
      OVER.push([key, () => { for (const f of fs) { const el = f(); if (el && shown(el)) return el; } return null; }]); scanT = 0;
    }
  };

  // ---------------------------------------------------------------------
  //  THE MODS MENU: every mod in the list, tick to load (now, and every time), open each one's own menu
  // ---------------------------------------------------------------------
  let menuEl = null, menuPaused = false, menuErr = '';
  const keyLabel = k => ({ Backquote: '`', Slash: '/', Space: 'Space' })[k] || (String(k).startsWith('Key') ? String(k).slice(3) : k);
  function openMenu() {
    if (!document.body) return; ensureRoot();
    if (!menuEl) {
      menuEl = document.createElement('div'); menuEl.id = 'hmods'; menuEl.hidden = true; root.appendChild(menuEl);
      menuEl.addEventListener('click', onMenuClick); menuEl.addEventListener('change', onMenuChange);
    }
    if (!menuEl.hidden) return;
    menuPaused = H.game.pause({ quiet: true });
    menuEl.hidden = false; drawMenu();
    H.catalog(true).then(() => { menuErr = ''; drawMenu(); }, () => { menuErr = 'Couldn\'t reach the mod list. Mods that are already running still work.'; drawMenu(); });
    H.emit('menu', true);
  }
  function closeMenu() {
    if (!menuEl || menuEl.hidden) return;
    menuEl.hidden = true;
    if (menuPaused) { menuPaused = false; H.game.resume(); }
    H.emit('menu', false);
  }
  H.menu = { open: openMenu, close: closeMenu, toggle: () => (menuEl && !menuEl.hidden ? closeMenu() : openMenu()), isOpen: () => !!menuEl && !menuEl.hidden };
  function drawMenu() {
    if (!menuEl || menuEl.hidden) return;
    const cat = H._cat || [], ids = new Set(cat.map(m => m.id));
    const rows = cat.concat(H.mods().filter(m => !ids.has(m.id)).map(m => Object.assign({ local: true }, m)));   // (and mods loaded some other way)
    const keep = menuEl.querySelector('.hm-list'), top = keep ? keep.scrollTop : 0;
    menuEl.innerHTML = `<div class="hm-head"><h2>Mods</h2><button class="hm-x" data-a="close" aria-label="Close">×</button></div>
<div class="hm-sub">Tick a mod to load it now and every time you open the game. Open a mod's menu from here.</div>
${menuErr ? `<div class="hm-err">${esc(menuErr)}</div>` : ''}
<div class="hm-list">${rows.length ? rows.map(row).join('') : `<div class="hm-empty">${menuErr ? '' : 'Getting the mod list...'}</div>`}</div>
<div class="hm-foot">Mod API ${esc(H.api)} · ${H.host === 'extension' ? 'Chrome extension' : 'bookmark'} · F2 opens this</div>`;
    const l = menuEl.querySelector('.hm-list'); if (l) l.scrollTop = top;
  }
  function row(m) {
    const reg = MODS[m.id], on = H.isLoaded(m.id), st = STATE[m.id], want = m.local ? true : H.wanted(m);
    const running = reg ? reg.version : LOADED[m.id];
    let status = st === 'loading' ? 'Loading...' : st === 'error' ? 'Couldn\'t load' : on ? 'Running' + (running && running !== m.version ? ' ' + running : '') : '';
    let note = '';
    if (on && !m.local && m.version && newer(m.version, running)) note = 'Version ' + m.version + ' is out: refresh the page to get it';
    else if (on && !want) note = 'Won\'t load next time (refresh the page to switch it off now)';
    const keys = reg && reg.keys ? reg.keys.map(([k, what]) => `<kbd>${esc(keyLabel(k))}</kbd> ${esc(what)}`).join(' · ') : '';
    const img = m.image && !m.local ? `<div class="hm-img" style="background-image:url('${esc(H.base + m.image)}')"></div>` : `<div class="hm-img hm-noimg">${esc((m.name || m.id).slice(0, 1))}</div>`;
    return `<div class="hm-mod${on ? ' hm-on' : ''}" data-id="${esc(m.id)}">${img}<div class="hm-txt">
<div class="hm-name"><b>${esc(m.name || m.id)}</b>${m.version ? `<span class="hm-ver">${esc(m.version)}</span>` : ''}${status ? `<span class="hm-st${st === 'error' ? ' hm-bad' : ''}">${esc(status)}</span>` : ''}</div>
<div class="hm-desc">${esc(m.description || '')}</div>${keys ? `<div class="hm-keys">${keys}</div>` : ''}${note ? `<div class="hm-note">${esc(note)}</div>` : ''}</div>
<div class="hm-side">${m.local ? '' : `<label class="hm-sw" title="Load this mod"><input type="checkbox" data-a="want"${want ? ' checked' : ''}><span></span></label>`}
${reg && reg.menu ? `<button data-a="menu">Menu</button>` : ''}</div></div>`;
  }
  function onMenuClick(e) {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a, id = b.closest('[data-id]') && b.closest('[data-id]').dataset.id;
    if (a === 'close') closeMenu();
    else if (a === 'menu' && id) H.openMenu(id);
  }
  function onMenuChange(e) {
    const c = e.target; if (c.dataset.a !== 'want') return;
    const id = c.closest('[data-id]').dataset.id, m = (H._cat || []).find(x => x.id === id); if (!m) return;
    H.setWanted(m, c.checked);
    if (c.checked && !H.isLoaded(id)) H.load(id).then(x => H.ui.toast((x ? x.name : m.name) + ' loaded'), () => H.ui.toast('Couldn\'t load ' + m.name));
    else drawMenu();
  }
  addEventListener('keydown', e => {
    if (!e.isTrusted) return;
    const a = document.activeElement;
    if (e.code === 'F2' && !(a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !(menuEl && menuEl.contains(a)))) { e.preventDefault(); e.stopImmediatePropagation(); H.menu.toggle(); }
    else if (H.menu.isOpen() && e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeMenu(); }
  }, true);
  // a controller pressing Escape (Havoc Pad's circle) closes it too
  addEventListener('keydown', e => { if (!e.isTrusted && e.code === 'Escape' && H.menu.isOpen()) { e.stopImmediatePropagation(); e.preventDefault(); closeMenu(); } }, true);

  const CSS = `
#havoc-mods{position:fixed;inset:0;pointer-events:none;z-index:2147482990;font-family:var(--ui,'Barlow Semi Condensed','Arial Narrow',system-ui,sans-serif);color:#eef1f5}
#havoc-mods .hm-toast{position:absolute;left:50%;top:18px;transform:translate(-50%,-8px);max-width:min(560px,90vw);background:rgba(18,21,28,.94);border-radius:8px;padding:8px 14px;font-size:14.5px;font-weight:600;box-shadow:0 6px 20px rgba(0,0,0,.45);opacity:0;transition:opacity .25s,transform .25s}
#havoc-mods .hm-toast.on{opacity:1;transform:translate(-50%,0)}
#hmods{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(620px,94vw);max-height:88vh;display:flex;flex-direction:column;background:rgba(14,16,21,.97);border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,.6),inset 0 0 0 1px rgba(255,255,255,.07);pointer-events:auto;padding:16px 18px 12px}
#hmods[hidden]{display:none}
#hmods .hm-head{display:flex;align-items:center}
#hmods h2{flex:1;margin:0;font:400 28px var(--display,'Anton',Impact,sans-serif);letter-spacing:.03em}
#hmods .hm-x{background:transparent;border:0;color:#8e97a8;font:400 30px/1 system-ui,sans-serif;cursor:pointer;padding:0 4px}
#hmods .hm-x:hover{color:#fff}
#hmods .hm-sub{font-size:14px;color:#8e97a8;margin:2px 0 10px}
#hmods .hm-err{font-size:14px;color:#ff8a7a;margin-bottom:8px}
#hmods .hm-list{overflow:auto;min-height:60px;margin:0 -4px;padding:0 4px}
#hmods .hm-empty{color:#8e97a8;padding:18px 0}
#hmods .hm-mod{display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid #242a36}
#hmods .hm-img{flex:none;width:92px;height:52px;border-radius:6px;background:#22262f center/cover no-repeat;filter:saturate(.6) brightness(.75)}
#hmods .hm-on .hm-img{filter:none}
#hmods .hm-noimg{display:flex;align-items:center;justify-content:center;font:400 26px var(--display,'Anton',Impact,sans-serif);color:#5c6472;filter:none}
#hmods .hm-txt{flex:1;min-width:0}
#hmods .hm-name{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
#hmods .hm-name b{font-size:17px}
#hmods .hm-ver{font-size:12px;color:#8e97a8}
#hmods .hm-st{font-size:12px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#7fdc8a}
#hmods .hm-st.hm-bad{color:#ff8a7a}
#hmods .hm-desc{font-size:13.5px;color:#a9b1bf;line-height:1.3;margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#hmods .hm-keys{font-size:12.5px;color:#8e97a8;margin-top:3px}
#hmods kbd{font:600 11px ui-monospace,Consolas,monospace;background:#242a36;border-radius:4px;padding:1px 5px;color:#dfe4ec}
#hmods .hm-note{font-size:12.5px;color:#ffb21e;margin-top:3px}
#hmods .hm-side{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:8px}
#hmods button[data-a=menu]{font:600 14px var(--ui,'Barlow Semi Condensed',system-ui,sans-serif);color:#16130b;background:#ffb21e;border:0;border-radius:6px;padding:5px 12px;cursor:pointer}
#hmods .hm-sw{position:relative;display:inline-block;width:42px;height:24px;cursor:pointer}
#hmods .hm-sw input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}
#hmods .hm-sw span{position:absolute;inset:0;border-radius:12px;background:#3a4150;transition:background .15s;pointer-events:none}
#hmods .hm-sw span::after{content:'';position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#cfd6e0;transition:transform .15s}
#hmods .hm-sw input:checked+span{background:#ffb21e}
#hmods .hm-sw input:checked+span::after{transform:translateX(18px);background:#16130b}
#hmods .hm-foot{font-size:12px;color:#6c7483;margin-top:8px;padding-top:8px;border-top:1px solid #242a36}`;
})();
