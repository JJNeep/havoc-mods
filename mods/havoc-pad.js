// Havoc Pad: controller support for Havoc City, made for the PS5 DualSense.
// Rumble, adaptive triggers (the throttle stiffens the faster you go, guns click), the light bar, steering that gets heavier
// with speed, a weapon wheel (hold L1), an action wheel with sub-wheels (hold the touchpad), both pausing the game while
// you pick, the touchpad as a trackpad on the map, the game's sound on the controller's speaker (USB), and a cursor for
// every menu. Other controllers (Xbox and the like) get everything except the triggers, the light bar, the trackpad and the
// speaker.
// The DualSense extras need Chrome or Edge on a computer, and one click on "Turn on" the first time (the browser asks
// which controller to use). The game itself never knows: it just sees a better-behaved gamepad.
(() => {
  'use strict';
  const V = 3;
  if (window.__hpad) { if (window.__hpad.v === V) window.__hpad.settings(); else alert('An older Havoc Pad is still running on this page. Refresh the page, then load it again.'); return; }
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t, TAU = Math.PI * 2;
  const now = () => performance.now();
  const cfg = Object.assign({ rumble: 0.8, steer: 0.6, triggers: true, light: true, glyphs: true, helped: false, snd: 'off', sndVol: 0.7 },
    (() => { try { return JSON.parse(localStorage.getItem('hpad.cfg')) || {}; } catch (e) { return {}; } })());
  const saveCfg = () => { try { localStorage.setItem('hpad.cfg', JSON.stringify(cfg)); } catch (e) { } };
  const $ = id => document.getElementById(id);
  // the controller's speaker: where the game's sound is copied from, the second output aimed at the controller, and
  // what's been asked of the controller itself (hw: reports still to carry the speaker set-up; hp: headphones in its jack)
  const SND = { src: null, seen: new WeakMap(), tap: null, msd: null, out: null, an: null, sink: '', label: '', gameMuted: false, status: '', busy: false, hp: false, hw: 0 };
  const shown = el => !!el && !el.hidden && el.getClientRects().length > 0;   // (works for fixed-position panels too)

  // =====================================================================
  //  READING THE CONTROLLER: a DualSense over WebHID when it's switched on, else whatever the browser's Gamepad API has
  // =====================================================================
  // standard layout: 0 cross 1 circle 2 square 3 triangle 4 L1 5 R1 6 L2 7 R2 8 create 9 options 10 L3 11 R3
  //                  12 up 13 down 14 left 15 right 16 PS 17 touchpad
  const NB = 18;
  const RAW = { axes: [0, 0, 0, 0], b: new Float32Array(NB), ok: false, src: '', name: '', real: null };
  const PREV = new Float32Array(NB);
  const realGet = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : () => [];
  const isDSid = id => /054c/i.test(id) && /0ce6|0df2/i.test(id) || /dualsense/i.test(id);

  const DS = { dev: null, bt: false, simple: false, nIn: 0, lastId: 0, lastLen: 0, feat: '', v2: true, seq: 0, last: 0, axes: [0, 0, 0, 0], b: new Float32Array(NB), hit: new Uint8Array(NB), busy: false, dirty: true, lastSend: 0, sent: null,
    big: 0, small: 0, R: null, L: null, rgb: [0, 0, 0], leds: 0, setup: false, err: '' };
  const TP = { ok: false, on: false, id: -1, x: 0, y: 0, dx: 0, dy: 0 };   // the touchpad: where the finger is, and how far it's moved since the last frame
  const isDS = d => d && d.vendorId === 0x054c && (d.productId === 0x0ce6 || d.productId === 0x0df2);
  const axis = v => { const a = (v - 128) / 127; return Math.abs(a) < 0.02 ? 0 : clamp(a, -1, 1); };
  function hat(h, b) { b[12] = h === 7 || h === 0 || h === 1 ? 1 : 0; b[13] = h >= 3 && h <= 5 ? 1 : 0; b[14] = h >= 5 && h <= 7 ? 1 : 0; b[15] = h >= 1 && h <= 3 ? 1 : 0; }
  function dsInput(e) {
    const d = e.data, id = e.reportId, b = DS.b, A = DS.axes; let o, b0, b1, b2, l2, r2;
    DS.nIn++; DS.lastId = id; DS.lastLen = d.byteLength;
    if (id === 0x31 && !DS.bt) DS.bt = true;   // only Bluetooth sends these
    // which report it is goes by the connection, not the length: Chrome on Windows pads every report
    // to the longest one, so over Bluetooth the short report arrives as long as a USB one
    if (!DS.bt && id === 0x01 && d.byteLength >= 10) { o = 0; }      // USB
    else if (DS.bt && id === 0x31 && d.byteLength >= 11) { o = 1; }   // Bluetooth, full reports
    else if (DS.bt && id === 0x01 && d.byteLength >= 9) {             // Bluetooth, the basic report (before it switches, or if it never does)
      DS.simple = true; TP.ok = false; TP.on = false;   // (no touchpad fingers in this one)
      A[0] = axis(d.getUint8(0)); A[1] = axis(d.getUint8(1)); A[2] = axis(d.getUint8(2)); A[3] = axis(d.getUint8(3));
      const f = d.getUint8(4), m = d.getUint8(5), p = d.getUint8(6);
      b[2] = f & 0x10 ? 1 : 0; b[0] = f & 0x20 ? 1 : 0; b[1] = f & 0x40 ? 1 : 0; b[3] = f & 0x80 ? 1 : 0; hat(f & 15, b);
      b[4] = m & 1 ? 1 : 0; b[5] = m & 2 ? 1 : 0; b[8] = m & 16 ? 1 : 0; b[9] = m & 32 ? 1 : 0; b[10] = m & 64 ? 1 : 0; b[11] = m & 128 ? 1 : 0;
      b[16] = p & 1 ? 1 : 0; b[17] = p & 2 ? 1 : 0; b[6] = d.getUint8(7) / 255; b[7] = d.getUint8(8) / 255;
      latch(); DS.last = now(); return;
    } else return;
    DS.simple = false;
    A[0] = axis(d.getUint8(o)); A[1] = axis(d.getUint8(o + 1)); A[2] = axis(d.getUint8(o + 2)); A[3] = axis(d.getUint8(o + 3));
    l2 = d.getUint8(o + 4); r2 = d.getUint8(o + 5); b0 = d.getUint8(o + 7); b1 = d.getUint8(o + 8); b2 = d.getUint8(o + 9);
    b[2] = b0 & 0x10 ? 1 : 0; b[0] = b0 & 0x20 ? 1 : 0; b[1] = b0 & 0x40 ? 1 : 0; b[3] = b0 & 0x80 ? 1 : 0; hat(b0 & 15, b);
    b[4] = b1 & 1 ? 1 : 0; b[5] = b1 & 2 ? 1 : 0; b[8] = b1 & 16 ? 1 : 0; b[9] = b1 & 32 ? 1 : 0; b[10] = b1 & 64 ? 1 : 0; b[11] = b1 & 128 ? 1 : 0;
    b[16] = b2 & 1 ? 1 : 0; b[17] = b2 & 2 ? 1 : 0; b[6] = l2 / 255; b[7] = r2 / 255;
    // the touchpad's first finger (Linux driver layout: 4 bytes at 32; top bit set = no finger; x and y are 12 bits, 1920 x 1080)
    const c0 = d.getUint8(o + 32);
    if (!(c0 & 0x80)) {
      const x = d.getUint8(o + 33) | (d.getUint8(o + 34) & 15) << 8, y = d.getUint8(o + 34) >> 4 | d.getUint8(o + 35) << 4, fid = c0 & 0x7f;
      if (TP.on && TP.id === fid) { TP.dx += x - TP.x; TP.dy += y - TP.y; }   // a new finger starts from where it lands: no jump
      TP.on = true; TP.id = fid; TP.x = x; TP.y = y;
    } else TP.on = false;
    TP.ok = true;
    // headphones in the controller's jack (status byte 53, bit 0): the sound follows them
    const hp = !!(d.getUint8(o + 53) & 1); if (hp !== SND.hp) { SND.hp = hp; if (SND.out && !DS.bt) SND.hw = 3; }
    latch(); DS.last = now();
  }
  function latch() { for (let i = 0; i < NB; i++) if (DS.b[i] > 0.5) DS.hit[i] = 1; }   // a quick tap between two frames still counts
  async function dsOpen(dev) {
    if (!dev || DS.dev === dev) return;
    try {
      if (!dev.opened) await dev.open();
      // Bluetooth or USB: the Bluetooth reports are longer (the same test the dualsense-ts library uses)
      let bits = 0;
      for (const c of dev.collections || []) for (const r of c.inputReports || []) bits = Math.max(bits, (r.items || []).reduce((s, i) => s + (i.reportSize || 0) * (i.reportCount || 0), 0));
      const outIds = []; for (const c of dev.collections || []) for (const r of c.outputReports || []) outIds.push(r.reportId);
      DS.bt = bits >= 600 || (outIds.includes(0x31) && !outIds.includes(0x02));
      DS.dev = dev; DS.err = ''; DS.sent = null; DS.dirty = true; DS.setup = false;
      dev.addEventListener('inputreport', dsInput);
      // reading the calibration report switches a Bluetooth DualSense to full reports (as the Linux driver does)
      try { await dev.receiveFeatureReport(0x05); DS.feat = 'full reports asked for'; } catch (e) { DS.feat = 'calibration read failed: ' + (e && e.message || e); }
      // firmware 2.21 and later rumble a different way (Linux driver: use_vibration_v2)
      try { const f = await dev.receiveFeatureReport(0x20); const o = f.getUint8(0) === 0x20 ? 44 : 43; if (f.byteLength > o + 1) { const v = f.getUint16(o, true); DS.v2 = v >= 0x0215; } } catch (e) { }
      status(); toast(`PS5 controller connected (${DS.bt ? 'Bluetooth' : 'USB'}): rumble, adaptive triggers and the light bar are on`);
    } catch (e) { DS.err = String(e && e.message || e); DS.dev = null; status(); toast("Couldn't open the PS5 controller: " + DS.err, 5000); }
  }
  function dsClose(dev) { if (DS.dev && (!dev || dev === DS.dev)) { try { DS.dev.removeEventListener('inputreport', dsInput); } catch (e) { } DS.dev = null; DS.last = 0; status(); } }
  async function connectDS() {   // must come from a click: the browser asks which controller
    if (!navigator.hid) { toast('This browser has no WebHID: rumble and triggers need Chrome or Edge on a computer', 5000); return; }
    try { const [d] = await navigator.hid.requestDevice({ filters: [{ vendorId: 0x054c, productId: 0x0ce6 }, { vendorId: 0x054c, productId: 0x0df2 }] }); if (d) await dsOpen(d); }
    catch (e) { toast(e && e.name === 'SecurityError' ? 'Click that button with the mouse: the browser only asks after a real click' : "Couldn't connect: " + (e && e.message || e), 5000); }
  }
  if (navigator.hid) {
    navigator.hid.getDevices().then(ds => { const d = ds.find(isDS); if (d) dsOpen(d); }).catch(() => { });
    navigator.hid.addEventListener('connect', e => { if (isDS(e.device) && !DS.dev) dsOpen(e.device); });
    navigator.hid.addEventListener('disconnect', e => { if (e.device === DS.dev) { dsClose(e.device); toast('PS5 controller disconnected'); } });
  }

  // ---- DualSense output: rumble, adaptive triggers, light bar, player lights (layout from the Linux hid-playstation driver)
  const TRIG = {   // 11-byte trigger effects (byte layouts as documented by John "Nielk1" Klein)
    off: () => [0x05, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    // resistance from zone `pos` (0-9) to the end, strength 1-8
    feedback(pos, str) {
      str = Math.round(clamp(str, 0, 8)); pos = Math.round(clamp(pos, 0, 9)); if (!str) return TRIG.off();
      let mask = 0, f = 0; for (let i = pos; i < 10; i++) { mask |= 1 << i; f += (str - 1) * 2 ** (3 * i); }
      return [0x21, mask & 255, mask >> 8, f % 256, Math.floor(f / 256) % 256, Math.floor(f / 65536) % 256, Math.floor(f / 16777216) % 256, 0, 0, 0, 0];
    },
    // a gun trigger: a wall between zones start (2-7) and end, that snaps when you push through it
    weapon(start, end, str) {
      str = Math.round(clamp(str, 0, 8)); if (!str) return TRIG.off(); start = Math.round(clamp(start, 2, 7)); end = Math.round(clamp(end, start + 1, 8));
      const mask = (1 << start) | (1 << end); return [0x25, mask & 255, mask >> 8, str - 1, 0, 0, 0, 0, 0, 0, 0];
    },
    // buzzes from zone `pos` on, amplitude 1-8, `hz` times a second
    vibration(pos, amp, hz) {
      amp = Math.round(clamp(amp, 0, 8)); hz = Math.round(clamp(hz, 0, 255)); pos = Math.round(clamp(pos, 0, 9)); if (!amp || !hz) return TRIG.off();
      let mask = 0, f = 0; for (let i = pos; i < 10; i++) { mask |= 1 << i; f += (amp - 1) * 2 ** (3 * i); }
      return [0x26, mask & 255, mask >> 8, f % 256, Math.floor(f / 256) % 256, Math.floor(f / 65536) % 256, Math.floor(f / 16777216) % 256, 0, 0, hz, 0];
    }
  };
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (bytes, crc = 0xffffffff) => { for (const x of bytes) crc = CRC[(crc ^ x) & 255] ^ (crc >>> 8); return crc >>> 0; };
  function dsCommon() {   // the 47 bytes shared by the USB and Bluetooth reports
    const c = new Uint8Array(47);
    c[0] = 0x02 | 0x04 | 0x08;                         // haptics select, right and left trigger effects
    if (!DS.v2) c[0] |= 0x01;                          // older firmware: classic rumble flag
    c[1] = 0x04 | 0x10;                                // light bar, player lights
    c[2] = DS.small; c[3] = DS.big;                    // right (small, fast) and left (big, slow) motors
    const R = DS.R || TRIG.off(), L = DS.L || TRIG.off(); for (let i = 0; i < 11; i++) { c[10 + i] = R[i]; c[21 + i] = L[i]; }
    c[38] = DS.v2 ? 0x04 : 0;                          // newer firmware: rumble flag lives here
    if (!DS.setup) { c[1] &= ~0x04; c[38] |= 0x02; c[41] = 0x02; }   // first report: fade out the blue start-up light (as the Linux driver does), colours after
    c[43] = DS.leds; c[44] = DS.rgb[0]; c[45] = DS.rgb[1]; c[46] = DS.rgb[2];
    if (SND.hw > 0) {   // sound to the speaker, or to headphones if they're plugged into the controller (as the Linux driver does it)
      c[0] |= 0x80; c[7] = SND.hp ? 0x00 : 0x30;         // audio path: 0 = headphones left/right, 3 = speaker (it plays the right channel)
      if (!SND.hp) { c[0] |= 0x20; c[5] = 0x64; c[1] |= 0x80; c[37] = 0x02; }   // speaker volume at its top (0x64), preamp +6 dB
    }
    return c;
  }
  function outLen(id, def) {   // the report's length as the controller describes it
    let n = 0; for (const c of (DS.dev && DS.dev.collections) || []) for (const r of c.outputReports || []) if (r.reportId === id) n = Math.max(n, (r.items || []).reduce((s, i) => s + (i.reportSize || 0) * (i.reportCount || 0), 0) / 8);
    return n >= 47 ? Math.round(n) : def;
  }
  function dsReport() {
    const c = dsCommon();
    if (!DS.bt) { const d = new Uint8Array(outLen(0x02, 47)); d.set(c, 0); return { id: 0x02, d }; }
    const d = new Uint8Array(77);   // after the report id: sequence/tag, tag, common, padding, CRC32
    d[0] = (DS.seq & 15) << 4; d[1] = 0x10; d.set(c, 2); DS.seq = (DS.seq + 1) & 15;
    const crc = (~crc32(d.subarray(0, 73), crc32([0xa2, 0x31]))) >>> 0;
    d[73] = crc & 255; d[74] = (crc >>> 8) & 255; d[75] = (crc >>> 16) & 255; d[76] = (crc >>> 24) & 255;
    return { id: 0x31, d };
  }
  function dsFlush(force) {
    if (!DS.dev || !DS.dev.opened || DS.busy) return;
    const key = [DS.big, DS.small, DS.leds, ...DS.rgb, ...(DS.R || []), ...(DS.L || []), SND.hw, SND.hp].join(','), hw = SND.hw > 0;
    const t = now(), stale = t - DS.lastSend > ((DS.big || DS.small) ? 400 : 2000);
    if (!force && key === DS.sent && !stale) return;
    if (!force && t - DS.lastSend < (DS.bt ? 22 : 12)) return;
    const { id, d } = dsReport(); DS.busy = true; DS.lastSend = t; DS.sent = key;
    DS.dev.sendReport(id, d).then(() => { DS.busy = false; DS.setup = true; if (hw && SND.hw > 0) SND.hw--; }, e => { DS.busy = false; DS.err = String(e && e.message || e); });
  }
  function dsReset() { DS.big = DS.small = 0; DS.R = TRIG.off(); DS.L = TRIG.off(); DS.busy = false; dsFlush(true); }
  addEventListener('pagehide', dsReset); document.addEventListener('visibilitychange', () => { if (document.hidden) dsReset(); });

  function poll() {
    const t = now(); PREV.set(RAW.b);
    if (DS.dev && t - DS.last < 1500) {   // (a slow frame can go by without a fresh report; a real unplug comes as a disconnect)
      RAW.ok = true; RAW.src = 'ds'; RAW.name = 'PS5 controller'; RAW.b.set(DS.b); for (let i = 0; i < 4; i++) RAW.axes[i] = DS.axes[i]; RAW.real = null;
      for (let i = 0; i < NB; i++) { if (DS.hit[i] && !(RAW.b[i] > 0.5) && !(PREV[i] > 0.5)) RAW.b[i] = 1; DS.hit[i] = 0; }
      return;
    }
    let gp = null;
    for (const p of realGet() || []) { if (!p || !p.connected) continue; gp = p; if (p.mapping === 'standard') break; }
    if (!gp) { RAW.ok = false; RAW.real = null; RAW.b.fill(0); RAW.axes.fill(0); return; }
    RAW.ok = true; RAW.src = 'api'; RAW.real = gp; RAW.name = gp.id.replace(/\s*\(.*$/, '') || 'Controller';
    for (let i = 0; i < NB; i++) { const bt = gp.buttons[i]; RAW.b[i] = bt ? (bt.value || (bt.pressed ? 1 : 0)) : 0; }
    for (let i = 0; i < 4; i++) RAW.axes[i] = gp.axes[i] || 0;
  }
  const down = i => RAW.b[i] > 0.5, was = i => PREV[i] > 0.5, pressed = i => down(i) && !was(i), released = i => !down(i) && was(i);
  // a button still held from a menu or a wheel (cross on Resume, say) does nothing in the game until it's let go
  const MUTE = new Uint8Array(NB), muteHeld = () => { for (let i = 0; i < NB; i++) if (down(i)) MUTE[i] = 1; }, on = i => down(i) && !MUTE[i];

  // =====================================================================
  //  THE GAME, AS THE HUD SHOWS IT
  // =====================================================================
  const S = { mode: 'menu', modeT: 0, overlay: null, kmh: 0, hp: 1, nitro: 0, gear: '', wpn: '', mag: -1, reloading: false, stars: 0, hist: [], t: 0, lastHp: 1, lastGear: '', lastWpn: '', lastMag: -1, scan: 0 };
  // the menus the left stick works as a mouse in: the topmost one that's open
  const OVERLAYS = [['gps', () => document.querySelector('#hgps .hg-panel')], ['pad', () => $('hpadPanel')], ['replay', () => { const h = $('hcr'); return h ? [...h.querySelectorAll('.menu, .bar')].find(shown) : null; }],
    ['settings', () => $('settings')], ['friends', () => $('friends')], ['inv', () => $('inv')], ['jobs', () => $('jobs')], ['quests', () => $('qboard')], ['bench', () => $('bench')],
    ['map', () => $('bigmap')], ['pause', () => $('pause')], ['garage', () => $('garage')], ['menu', () => $('menu')]];
  function readGame() {
    const t = now();
    if (t > S.scan) {   // which menu is open (layout reads, so a few times a second)
      S.scan = t + 120; S.overlay = null;
      for (const [k, f] of OVERLAYS) { const el = f(); if (el && shown(el)) { S.overlay = { k, el }; break; } }
      const st = $('stars'); S.stars = st ? st.querySelectorAll('svg.on').length : 0;
      // the hotbar has only pictures: learn each one's name from the weapon panel while it's in your hands
      const on = document.querySelector('#hotbar .islot.on'), wn = $('wpnName');
      if (on && wn && wn.textContent && wn.textContent !== 'Fists') { const u = (/url\(["']?(.*?)["']?\)/.exec(on.style.backgroundImage || '') || [])[1], k = iconKey(u); if (k && nameCache[k] !== wn.textContent) { nameCache[k] = wn.textContent; saveNames(); } }
    }
    const ui = $('ui'), flying = ui && ui.classList.contains('flying'), sr = $('spdrow');
    const mode = S.overlay ? 'menu' : flying ? 'plane' : sr && sr.hidden ? 'foot' : 'car';
    if (mode !== S.mode) { S.hist.length = 0; S.modeT = t; S.mode = mode; }
    const sp = $('spd'), un = $('unit'); let v = sp ? parseFloat(sp.textContent) || 0 : 0; if (un && /mph/i.test(un.textContent)) v *= 1.609;
    S.kmh = S.mode === 'car' || S.mode === 'plane' ? v : 0;
    const hf = $('hpFill'); S.hp = hf && hf.style.width ? parseFloat(hf.style.width) / 100 : 1;
    const nf = $('nitroFill'); S.nitro = nf && nf.style.width ? parseFloat(nf.style.width) / 100 : 0;
    const gr = $('gear'); S.gear = gr ? gr.textContent : '';
    const wp = $('wpn'), wn = $('wpnName'), wa = $('wpnAmmo'); S.wpn = wp && !wp.hidden && wn ? wn.textContent : '';
    const am = wa ? wa.textContent : ''; const m = /^(\d+)\s*\/\s*(\d+)/.exec(am); S.mag = m ? +m[1] : -1; S.reloading = /reload/i.test(am);
    S.hist.push([t, S.kmh]); while (S.hist.length > 2 && t - S.hist[0][0] > 700) S.hist.shift();   // (long enough to see a crash between two frames of a slow computer)
  }

  // =====================================================================
  //  WHAT THE GAME SEES: a tidied-up gamepad
  // =====================================================================
  const OUT = { id: 'Havoc Pad (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: NB }, () => ({ pressed: false, touched: false, value: 0 })), vibrationActuator: null, hapticActuators: [] };
  const setB = (i, v) => { const b = OUT.buttons[i]; b.value = v; b.pressed = v > 0.5; b.touched = v > 0.05; };
  let live = false;   // a controller is in use (the game only sees OUT then)
  try {
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, writable: true, value: function () { return live ? [OUT, null, null, null] : realGet(); } });
  } catch (e) { console.warn('[havoc-pad] could not take over getGamepads', e); }

  // keys for the things the game only has on the keyboard
  const held = new Map();
  const KEYCHAR = { Space: ' ', Tab: 'Tab', Escape: 'Escape', Slash: '/', Backquote: '`' };
  function key(code, on) {
    if (!!held.get(code) === on) return;
    if (on) held.set(code, now()); else held.delete(code);
    const k = KEYCHAR[code] || (code.startsWith('Key') ? code.slice(3).toLowerCase() : code.startsWith('Digit') ? code.slice(5) : code);
    const tgt = document.activeElement && document.activeElement !== document.body && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) ? document.activeElement : document.body;
    tgt.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, key: k, bubbles: true, cancelable: true, composed: true }));
  }
  function tap(code) { key(code, true); setTimeout(() => key(code, false), 70); }
  function keepHeld() {   // a held key is said again now and then, in case the game dropped it (it clears keys when the window blurs)
    const t = now(); for (const [code, t0] of held) if (t - t0 > 300) { held.set(code, t); const tgt = document.body; tgt.dispatchEvent(new KeyboardEvent('keydown', { code, key: KEYCHAR[code] || code, repeat: true, bubbles: true, cancelable: true })); }
  }
  function releaseAll() { for (const code of [...held.keys()]) key(code, false); }

  // ---- steering: the faster you go, the less a full push of the stick turns, and the slower the wheel can swing
  const ST = { cur: 0 };
  function steer(x, kmh, dt) {
    const w = clamp(cfg.steer, 0, 1), dz = 0.08;
    let a = Math.abs(x); a = a < dz ? 0 : (a - dz) / (1 - dz);
    a = Math.pow(a, 1 + 0.6 * w);                                      // finer near the middle
    const lim = 1 - w * 0.6 * clamp((kmh - 20) / 160, 0, 1);           // full stick at 180 km/h is 64% of full lock with the default weight
    const target = Math.sign(x) * a * lim;
    const back = target * ST.cur < 0 || Math.abs(target) < Math.abs(ST.cur);
    const rate = back ? 10 : lerp(10, 3, w * clamp(kmh / 150, 0, 1));    // straightening up is always quick
    ST.cur += clamp(target - ST.cur, -rate * dt, rate * dt);
    if (Math.abs(ST.cur) < 0.015) return 0;
    return Math.sign(ST.cur) * (0.15 + 0.85 * Math.min(1, Math.abs(ST.cur)));   // the game ignores the first 15% of the stick: start just past it
  }

  // =====================================================================
  //  HAPTICS: rumble from what's happening, kicks for events
  // =====================================================================
  const KICKS = [];
  function kick(big, small, ms) { KICKS.push({ t: now(), big, small, ms }); if (KICKS.length > 24) KICKS.shift(); }
  const GUN = {   // per weapon: kick on each shot [big, small, ms], and how the R2 trigger feels
    'Pistol': [0.35, 0.5, 70, () => TRIG.weapon(4, 6, 6)],
    'SMG': [0.18, 0.4, 45, () => TRIG.vibration(3, 5, 14)],
    'Shotgun': [0.85, 0.6, 150, () => TRIG.weapon(3, 6, 8)],
    'Rocket launcher': [1, 0.5, 260, () => TRIG.weapon(3, 7, 7)],
    'AK-47': [0.3, 0.5, 60, () => TRIG.vibration(3, 6, 10)],
    'Barrett .50': [1, 0.7, 200, () => TRIG.weapon(4, 7, 8)],
    'Minigun': [0.25, 0.35, 40, () => TRIG.vibration(2, 8, 25)],
    'Grenade launcher': [0.6, 0.4, 140, () => TRIG.weapon(4, 6, 6)],
    'Flamethrower': [0.1, 0.25, 50, () => TRIG.feedback(2, 3)]
  };
  let boomL = null, boomPrev = 0, scene = null, cam = null;
  const T3 = window.THREE;
  if (T3) { const prev = T3.Scene.prototype.onBeforeRender; T3.Scene.prototype.onBeforeRender = function (r, sc, c) { if (c && c.isPerspectiveCamera && this.children.length > 50) { scene = this; cam = c; } return prev.apply(this, arguments); }; }
  let boomLook = 0;
  function findBoom() {   // the game's explosion flash: one point light it moves to each blast
    if (boomL && boomL.parent) return boomL; boomL = null; if (!scene || now() < boomLook) return null; boomLook = now() + 2000;
    scene.traverse(o => { if (!boomL && o.isPointLight && o.color && o.color.getHex() === 0xffa860) boomL = o; });
    return boomL;
  }
  function haptics(dt) {
    const t = now(); let big = 0, small = 0;
    if (WH.open) { /* paused: only the wheel's ticks */ }
    else if (S.mode === 'car') {
      const v = S.kmh, thr = RAW.b[7];
      big += 0.14 * thr * (1 - clamp(v / 220, 0, 0.9));                     // engine pulling
      if (v > 2) small += 0.03 + 0.08 * clamp(v / 150, 0, 1);               // road under the tyres
      small += 0.3 * Math.abs(ST.cur) * clamp((v - 40) / 120, 0, 1);      // a heavy wheel at speed
      if (down(1) && S.nitro > 0.01 && v > 5) { big += 0.12; small += 0.3; } // nitro
      // a crash: the speed falls faster than any brake can do it (over 170 km/h a second, about 5 g)
      const h = S.hist; let dv = 0, rate = 0;
      for (let i = h.length - 1; i > 0 && t - h[i - 1][0] < 650; i--) { const d = h[i - 1][1] - h[i][1], dt2 = Math.max(0.016, (h[i][0] - h[i - 1][0]) / 1000); dv += Math.max(0, d); rate = Math.max(rate, d / dt2); }
      if (dv > 14 && rate > 170 && !S.crashT) { S.crashT = t; kick(clamp(dv / 45, 0.35, 1), clamp(dv / 70, 0.2, 0.8), 120 + Math.min(260, dv * 4)); }
      if (S.crashT && t - S.crashT > 350) S.crashT = 0;
      if (S.gear !== S.lastGear && /^\d$/.test(S.gear) && /^\d$/.test(S.lastGear)) kick(0.3, 0.05, 60);   // a gear change
    } else if (S.mode === 'plane') { big += 0.04 + 0.08 * clamp(S.kmh / 400, 0, 1); small += 0.03; }
    if (S.mode !== 'menu' && !WH.open) {
      if (S.hp < S.lastHp - 0.004 && t - S.modeT > 300) { const d = S.lastHp - S.hp; kick(clamp(d * 9, 0.25, 1), clamp(d * 5, 0.1, 0.6), 110 + Math.min(220, d * 2000)); S.flashT = t; }
      if (S.wpn && S.wpn === S.lastWpn && S.mag >= 0 && S.lastMag > S.mag) { const g = GUN[S.wpn]; if (g) kick(g[0], g[1], g[2]); else kick(0.3, 0.4, 70); }
      const L = findBoom();
      if (L && cam) {
        const I = L.intensity;
        if (I > 2.5 && I > boomPrev + 0.8) { const d = L.position.distanceTo(cam.position), k = clamp(I / 9, 0.3, 1) / (1 + (d / 70) ** 2); if (k > 0.04) kick(clamp(k * 1.3, 0, 1), clamp(k, 0, 0.8), 220 + 420 * k); }
        boomPrev = I;
      }
    }
    S.lastHp = S.hp; S.lastWpn = S.wpn; S.lastMag = S.mag; S.lastGear = S.gear;
    for (let i = KICKS.length - 1; i >= 0; i--) { const k = KICKS[i], a = (t - k.t) / k.ms; if (a >= 1) { KICKS.splice(i, 1); continue; } const f = 1 - a * a; big = Math.max(big, k.big * f); small = Math.max(small, k.small * f); }
    if (S.mode === 'menu') { big *= 0.3; small *= 0.3; }
    const g = clamp(cfg.rumble, 0, 1); big = clamp(big * g, 0, 1); small = clamp(small * g, 0, 1);
    return [big, small];
  }
  function triggers() {
    if (!cfg.triggers || S.mode === 'menu' || WH.open) return [TRIG.off(), TRIG.off()];
    if (S.mode === 'car') {
      const v = S.kmh, boost = down(1) && S.nitro > 0.01 && v > 5;
      const R = boost ? TRIG.vibration(2, 5, 32) : TRIG.feedback(1, v < 3 ? 1 : 1 + 7 * clamp(v / 170, 0, 1));   // the throttle stiffens with speed
      const L = TRIG.feedback(3, v < 3 ? 1 : 2 + 3 * clamp(v / 160, 0, 1));                                       // a brake pedal that firms up
      return [R, L];
    }
    if (S.mode === 'foot' && S.wpn) {
      if (S.reloading) return [TRIG.feedback(0, 7), TRIG.off()];
      const g = GUN[S.wpn]; if (!g) return [TRIG.off(), TRIG.off()];
      return [S.mag === 0 ? TRIG.feedback(1, 2) : g[3](), TRIG.off()];
    }
    if (S.mode === 'plane') return [TRIG.feedback(2, 2), TRIG.feedback(2, 2)];
    return [TRIG.off(), TRIG.off()];
  }
  const PLAYER_LEDS = [0, 0x04, 0x0a, 0x15, 0x1b, 0x1f];   // 1 to 5 lights, the patterns the Linux driver uses for player numbers
  function lightbar() {
    const t = now();
    if (!cfg.light) return [[0, 0, 0], 0];
    if (S.stars > 0 && S.mode !== 'menu') { const on = Math.floor(t / 160) % 2; return [on ? [255, 20, 30] : [20, 60, 255], PLAYER_LEDS[clamp(S.stars, 0, 5)]]; }   // police lights
    if (S.flashT && t - S.flashT < 160) return [[255, 255, 255], 0];
    const h = clamp(S.hp, 0, 1); let c = h > 0.5 ? [40, 210, 110] : h > 0.25 ? [255, 160, 20] : [255, 30, 30];
    if (h <= 0.25) { const p = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t / 140)); c = c.map(x => Math.round(x * p)); }
    return [c, 0];
  }
  let apiRumbleT = 0, apiRumbling = false;
  function output(big, small) {
    if (RAW.src === 'ds' || DS.dev) {
      DS.big = Math.round(big * 255); DS.small = Math.round(small * 255);
      const [R, L] = triggers(); DS.R = R; DS.L = L;
      const [rgb, leds] = lightbar(); DS.rgb = rgb; DS.leds = leds;
      dsFlush(false);
    }
    if (RAW.src === 'api' && RAW.real && RAW.real.vibrationActuator) {   // other controllers: the browser's rumble
      const va = RAW.real.vibrationActuator, t = now(), on = big > 0.01 || small > 0.01;
      if (!on && apiRumbling) { apiRumbling = false; try { const p = va.reset && va.reset(); if (p && p.catch) p.catch(() => { }); } catch (e) { } }
      else if (on && t - apiRumbleT > 70) {
        apiRumbleT = t; apiRumbling = true;
        const fx = { startDelay: 0, duration: 120, strongMagnitude: big, weakMagnitude: small };
        const trig = va.effects && va.effects.includes('trigger-rumble');
        if (trig) { fx.rightTrigger = S.mode === 'foot' && KICKS.length ? small : S.mode === 'car' ? 0.15 * RAW.b[7] * clamp(S.kmh / 150, 0, 1) : 0; fx.leftTrigger = 0; }
        try { const p = va.playEffect(trig ? 'trigger-rumble' : 'dual-rumble', fx); if (p && p.catch) p.catch(() => { }); } catch (e) { }
      }
    }
  }

  // =====================================================================
  //  WHEELS: hold L1 for weapons (or a shop's counter), hold the touchpad for everything else (a wheel of wheels).
  //  The game pauses while one's open, and what you picked happens as it carries on.
  // =====================================================================
  const WH = { open: null, items: [], sel: -1, btn: -1, t0: 0, moved: false, holding: false, stack: [], title: '', paused: false };
  const ICON = {   // little line icons, 24x24
    map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', bag: 'M5 8h14l-1 12H6zM9 8V6a3 3 0 016 0v2', jobs: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16', quests: 'M6 3h12v18l-6-4-6 4z',
    med: 'M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z', reload: 'M20 12a8 8 0 11-3-6.2M20 4v5h-5', lock: 'M6 11h12v9H6zM8 11V8a4 4 0 018 0v3', rocket: 'M12 3c3 3 4 7 3 11h-6C8 10 9 6 12 3zM9 14l-3 4h4M15 14l3 4h-4',
    heli: 'M3 6h18M12 6v4M7 10h9a3 3 0 010 6H9l-2-6zM9 16l-1 3M15 16l1 3', broom: 'M14 3l-3 9M7 12h8l2 9H5z', cam: 'M4 7h4l2-2h4l2 2h4v12H4zM12 10a3 3 0 100 6 3 3 0 000-6z', help: 'M9 9a3 3 0 116 0c0 2-3 2-3 4M12 17v1',
    pin: 'M12 21s-7-7-7-12a7 7 0 0114 0c0 5-7 12-7 12zM12 7a2 2 0 100 4 2 2 0 000-4z', film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4', pad: 'M7 8h10a4 4 0 014 4l1 5a2 2 0 01-4 1l-2-3H8l-2 3a2 2 0 01-4-1l1-5a4 4 0 014-4zM8 11v3M6.5 12.5h3',
    fist: 'M7 10V7a2 2 0 014 0v3M11 9V6a2 2 0 014 0v4M15 10V8a2 2 0 014 0v5c0 4-3 7-7 7s-6-3-6-6v-2a2 2 0 014 0', bomb: 'M12 8a6 6 0 100 12 6 6 0 000-12zM12 8V5h3M16 4l2-2',
    grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', car: 'M5 11l2-5h10l2 5M3 11h18v6H3zM6 17v2M18 17v2M7 14h.01M17 14h.01', door: 'M6 3h10v18H6zM16 3l3 2v14l-3 2M12 12h1',
    pause: 'M8 5v14M16 5v14', carrot: 'M14 7L5 19l12-9zM14 7l3-4M15 8l5-1', more: 'M5 10a2 2 0 100 4 2 2 0 000-4zM12 10a2 2 0 100 4 2 2 0 000-4zM19 10a2 2 0 100 4 2 2 0 000-4z'
  };
  const svgI = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON[n]}"/></svg>`;
  const nameCache = (() => { try { return JSON.parse(localStorage.getItem('hpad.names')) || {}; } catch (e) { return {}; } })();
  const iconKey = url => url ? url.length + ':' + url.slice(-40) : '';
  const saveNames = () => { try { localStorage.setItem('hpad.names', JSON.stringify(nameCache)); } catch (e) { } };
  function weaponItems() {
    const out = [{ label: 'Fists', icon: svgI('fist'), go: () => tap('Digit0') }];
    const slots = document.querySelectorAll('#hotbar .islot');
    slots.forEach((el, i) => {
      const bg = el.style.backgroundImage; if (!bg || bg === 'none') return;
      const url = (/url\(["']?(.*?)["']?\)/.exec(bg) || [])[1] || '', k = iconKey(url);
      out.push({ label: nameCache[k] || 'Slot ' + (i + 1), note: el.dataset.n ? '×' + el.dataset.n : '', img: url, on: el.classList.contains('on'), go: () => {
        tap('Digit' + (i + 1));
        setTimeout(() => { const n = ($('wpnName') || {}).textContent; if (n && !/^Fists$/.test(n)) { nameCache[k] = n; saveNames(); } }, 250);
      } });
    });
    return out;
  }
  function shopItems() {
    const out = [];
    document.querySelectorAll('#buyList .buyItem').forEach(b => { const lb = b.querySelector('b'), pr = b.querySelector('em'); out.push({ label: lb ? lb.textContent : 'Item', note: pr ? pr.textContent : '', dim: b.disabled, go: () => { if (!b.disabled) b.click(); } }); });
    return out.slice(0, 12);
  }
  // the action wheel: four groups, each its own wheel. Things that can't work right now are greyed out, not hidden,
  // so every thing stays in the same place
  function actionItems() {
    const car = S.mode === 'car', plane = S.mode === 'plane', foot = S.mode === 'foot';
    const it = (label, icon, go, more) => Object.assign({ label, icon: svgI(icon), go }, more);
    const group = (label, icon, kids) => ({ label, icon: svgI(icon), note: '✕ open', kids });
    return [
      group('Menus', 'grid', () => [
        it('Map', 'map', () => tap('KeyM')),
        it('Backpack', 'bag', () => tap('Tab')),
        it('Jobs', 'jobs', () => tap('KeyU')),
        it('Quests', 'quests', () => tap('KeyY')),
        it('Pause menu', 'pause', () => tap('Escape'))
      ]),
      group('Vehicle', 'car', () => [
        it('Flip / reset car', 'reload', () => tap('KeyR'), { dim: !car }),
        it('Lock car', 'lock', () => tap('KeyL')),
        it(foot ? 'Get in' : 'Get out', 'door', () => tap('KeyF')),
        it('Bomb / rockets', 'bomb', () => tap('KeyB'), { dim: !plane, note: 'in the air' })
      ]),
      group('Combat', 'rocket', () => [
        it('Medkit', 'med', () => tap('KeyX')),
        it('Reload', 'reload', () => tap('KeyR'), { dim: !foot }),
        it('Put gun away', 'fist', () => tap('Digit0')),
        it('Homing missile', 'rocket', () => tap('KeyV'), { note: 'at the chopper' }),
        it('Gunship', 'heli', () => tap('KeyN'), { note: 'AC-130' }),
        it('Carrot', 'carrot', () => tap('KeyG'), { dim: !foot, note: 'up an exhaust' })
      ]),
      group('Extras', 'more', () => {
        const x = [it('Camera', 'cam', () => tap('KeyC')), it('Clear debris', 'broom', () => tap('KeyZ'))];
        if (window.__hgps) x.push(it('GPS', 'pin', () => window.__hgps.open(), { note: 'search' }));
        if (window.__hcr) x.push(it('Replay', 'film', () => window.__hcr.toggle()));
        x.push(it('Controller', 'pad', () => openPanel(), { note: 'settings' }));
        return x;
      })
    ];
  }
  // pausing: the game's own pause, with its menu kept out of sight
  function pauseGame() {
    const p = $('pause'), b = $('pauseBtn'); if (!p || !b || !p.hidden) return false;
    b.click(); if (p.hidden) return false;
    p.hidden = true; return true;
  }
  function resumeGame() { const r = $('resumeBtn'); if (r) r.click(); }
  function openWheel(kind, btn) {
    const items = kind === 'wpn' ? weaponItems() : kind === 'shop' ? shopItems() : actionItems();
    if (!items.length) { toast(kind === 'shop' ? 'Nothing for sale here' : 'Nothing on your hotbar'); return; }
    releaseAll();
    Object.assign(WH, { open: kind, items, btn, t0: now(), moved: false, holding: true, stack: [], title: kind === 'act' ? 'Actions' : kind === 'shop' ? 'Shop' : 'Weapons', sel: -1 });
    if (kind === 'wpn') WH.sel = Math.max(0, items.findIndex(x => x.on));
    WH.paused = pauseGame();
    drawWheel(true); ui.wheel.hidden = false; ui.shade.hidden = false;
  }
  function closeWheel(apply) {
    if (!WH.open) return; const it = apply ? WH.items[WH.sel] : null;
    WH.open = null; WH.stack = []; WH.holding = false; ui.wheel.hidden = true; ui.shade.hidden = true;
    if (WH.paused) { WH.paused = false; resumeGame(); }
    if (it && it.go && !it.on && !it.dim) setTimeout(() => it.go(), 30);   // (picking the gun you're holding would put it away)
  }
  function pick() {   // the slice you're pointing at: a group opens its wheel, a thing gets done
    const it = WH.items[WH.sel]; if (!it) return;
    if (it.dim) { kick(0.25, 0, 50); return; }
    if (it.kids) {
      WH.stack.push({ items: WH.items, sel: WH.sel, title: WH.title });
      WH.items = it.kids(); WH.title = it.label; WH.sel = -1; WH.moved = false; WH.t0 = now();
      drawWheel(true); kick(0, 0.35, 35); return;
    }
    closeWheel(true);
  }
  function back() {
    if (!WH.stack.length) { closeWheel(false); return; }
    const s = WH.stack.pop(); WH.items = s.items; WH.sel = s.sel; WH.title = s.title; WH.moved = false; drawWheel(true);
  }
  function wheelInput() {   // the game is paused and sees nothing; the buttons work the wheel
    wheelStick();
    if (WH.open === 'act') {
      // hold, point, let go: done (or into that group). Let go without pointing: the wheel stays up, press to pick
      if (WH.holding && released(WH.btn)) { WH.holding = false; if (WH.moved && WH.sel >= 0) pick(); }
      else if (!WH.holding && pressed(WH.btn)) { if (WH.sel >= 0) pick(); else closeWheel(false); }
    } else if (WH.holding && released(WH.btn)) { closeWheel(WH.moved); return; }
    if (!WH.open) return;
    if (pressed(0)) pick(); else if (pressed(1)) back(); else if (pressed(9)) closeWheel(false);
  }
  function drawWheel(full) {
    const n = WH.items.length, R = 150, r0 = 62, cx = 190, cy = 190, seg = TAU / n;
    if (full) {
      let svg = `<svg viewBox="0 0 380 380" width="380" height="380">`;
      for (let i = 0; i < n; i++) {
        const a0 = (i - 0.5) * seg - Math.PI / 2, a1 = (i + 0.5) * seg - Math.PI / 2, g = 0.012;
        const p = (r, a) => `${(cx + Math.cos(a) * r).toFixed(1)} ${(cy + Math.sin(a) * r).toFixed(1)}`;
        svg += `<path class="hp-seg" data-i="${i}" d="M${p(r0, a0 + g)} L${p(R + 30, a0 + g)} A${R + 30} ${R + 30} 0 ${seg > Math.PI ? 1 : 0} 1 ${p(R + 30, a1 - g)} L${p(r0, a1 - g)} A${r0} ${r0} 0 ${seg > Math.PI ? 1 : 0} 0 ${p(r0, a0 + g)}Z"/>`;
      }
      svg += `<circle cx="${cx}" cy="${cy}" r="${r0 - 6}" class="hp-mid"/></svg>`;
      let html = svg;
      WH.items.forEach((it, i) => {
        const a = i * seg - Math.PI / 2, x = cx + Math.cos(a) * (r0 + R + 30) / 2, y = cy + Math.sin(a) * (r0 + R + 30) / 2;
        const pic = it.img ? `<span class="hp-img" style="background-image:url('${it.img.replace(/'/g, '%27')}')"></span>` : it.icon ? `<span class="hp-ico">${it.icon}</span>` : `<span class="hp-txt">${esc(it.label)}</span>`;
        const cap = it.img ? it.note : it.icon ? it.label : it.note;   // pictures get their count, icons their name
        html += `<div class="hp-it${it.dim ? ' hp-dim' : ''}${it.kids ? ' hp-grp' : ''}" data-i="${i}" style="left:${x}px;top:${y}px">${pic}${cap ? `<small>${esc(cap)}</small>` : ''}</div>`;
      });
      html += `<div class="hp-lab"><b></b><small></small></div>`;
      const trail = WH.stack.map(s => s.title).concat(WH.title).join('  ›  ');
      html += `<div class="hp-crumb">${esc(trail)}${WH.paused ? '<span>Paused</span>' : ''}</div>`;
      ui.wheel.innerHTML = html;
    }
    ui.wheel.querySelectorAll('.hp-seg').forEach(p => p.classList.toggle('hp-on', +p.dataset.i === WH.sel));
    ui.wheel.querySelectorAll('.hp-it').forEach(p => p.classList.toggle('hp-on', +p.dataset.i === WH.sel));
    const it = WH.items[WH.sel], lb = ui.wheel.querySelector('.hp-lab');
    lb.querySelector('b').textContent = it ? it.label : WH.open === 'act' ? WH.title : '';
    lb.querySelector('small').textContent = it ? (it.dim ? (it.note && /in the air/.test(it.note) ? 'Only in the air' : 'Not right now') : it.note || '') : WH.stack.length ? 'point · ○ back' : 'point with a stick';
  }
  function wheelStick() {   // either stick points (the game's paused, so the left one is free)
    let x = RAW.axes[2], y = RAW.axes[3]; if (Math.hypot(RAW.axes[0], RAW.axes[1]) > Math.hypot(x, y)) { x = RAW.axes[0]; y = RAW.axes[1]; }
    if (Math.hypot(x, y) < 0.5) return;
    const n = WH.items.length, a = (Math.atan2(x, -y) + TAU) % TAU, i = Math.round(a / (TAU / n)) % n;
    WH.moved = true; if (i !== WH.sel) { WH.sel = i; drawWheel(false); kick(0.0, 0.25, 30); }
  }

  // =====================================================================
  //  THE MENU CURSOR: the left stick (and the touchpad, like a laptop's) is a mouse, cross clicks, square right-clicks,
  //  circle goes back. On the big map the left stick moves the map, the right stick zooms, triangle finds you
  // =====================================================================
  const CU = { x: innerWidth / 2, y: innerHeight / 2, on: false, downEl: null, dragging: false, lastK: null, hideT: 0 };
  // what's under the cursor, looking through our own toast, cursor and wheel (but not the settings panel)
  function hitAt(x, y) { for (const e of document.elementsFromPoint(x, y)) if (!root.contains(e) || ui.panel.contains(e)) return e; return null; }
  function pEvt(type, x, y, button, buttons, el) {
    el = el || hitAt(x, y); if (!el) return null;
    // pointer id 1 is the mouse's: the browser always counts it as there, so a page's setPointerCapture() works with it
    const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, button, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true, view: window };
    el.dispatchEvent(new PointerEvent(type, init));
    const mt = { pointerdown: 'mousedown', pointerup: 'mouseup', pointermove: 'mousemove' }[type]; if (mt) el.dispatchEvent(new MouseEvent(mt, init));
    return el;
  }
  const CLICKABLE = 'button, a[href], label, input, select, summary, [role=button], .islot, .buyItem, .hg-row, .hg-opt, [data-a], [data-o]';
  function targets(root) {
    const out = []; if (!root) return out;
    for (const el of root.querySelectorAll('button:not([disabled]), a[href], [role=button], .islot, .buyItem, .hg-row, .hg-opt, input:not([type=hidden]), select, summary, canvas')) {
      const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2, hit = hitAt(cx, cy);
      if (el.tagName !== 'CANVAS' && hit && !el.contains(hit) && !hit.contains(el)) continue;
      out.push({ el, x: cx, y: cy, w: r.width, h: r.height });
    }
    return out;
  }
  function snapTo(dx, dy) {   // D-pad: jump to the next button that way
    const ts = targets(S.overlay && S.overlay.el).filter(t => t.el.tagName !== 'CANVAS');
    let best = null, bs = 1e9;
    for (const t of ts) {
      const vx = t.x - CU.x, vy = t.y - CU.y, along = vx * dx + vy * dy, side = Math.abs(vx * dy - vy * dx);
      if (along < 6) continue; const s = along + side * 2.2; if (s < bs) { bs = s; best = t; }
    }
    if (best) { CU.x = best.x; CU.y = best.y; hover(); }
  }
  function hover() { const el = pEvt('pointermove', CU.x, CU.y, 0, CU.dragging ? 1 : 0); if (el) el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: CU.x, clientY: CU.y })); }
  function moveCursor(dx, dy) { CU.x = clamp(CU.x + dx, 2, innerWidth - 2); CU.y = clamp(CU.y + dy, 2, innerHeight - 2); hover(); ui.cursor.style.opacity = '1'; }
  function scrollAt(dy) {
    const el = hitAt(CU.x, CU.y); if (!el) return;
    const ok = el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: CU.x, clientY: CU.y, deltaY: dy, deltaMode: 0 }));
    if (!ok) return;
    for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 2) { e.scrollTop += dy; break; } }
  }
  function cursorEnter() {
    CU.on = true; ui.cursor.hidden = false;
    const k = S.overlay && S.overlay.k; if (CU.lastK === k) return; CU.lastK = k;
    // start on the first button (Resume, Play...), or the middle of the map
    const ts = targets(S.overlay && S.overlay.el); const first = k === 'map' ? null : ts.find(t => t.el.tagName === 'BUTTON' && !/close|×/i.test(t.el.textContent + t.el.id)) || ts.find(t => t.el.tagName !== 'CANVAS');
    if (first) { CU.x = first.x; CU.y = first.y; } else { CU.x = innerWidth / 2; CU.y = innerHeight / 2; }
    hover();
  }
  function cursorLeave() { if (!CU.on) return; CU.on = false; CU.lastK = null; ui.cursor.hidden = true; if (CU.downEl) { pEvt('pointerup', CU.x, CU.y, 0, 0); CU.downEl = null; CU.dragging = false; } }
  function panMap(cv, dx, dy) {   // a tiny drag from the middle of the map, as a mouse would (cancelled, so it never counts as a click)
    const r = cv.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    pEvt('pointerdown', x, y, 0, 1, cv); pEvt('pointermove', x + dx, y + dy, 0, 1, cv); pEvt('pointercancel', x + dx, y + dy, 0, 0, cv);
  }
  function cursor(dt) {
    cursorEnter();
    const map = S.overlay && S.overlay.k === 'map', cv = map ? $('bmCv') : null;
    // the touchpad: a trackpad, with a little acceleration (a quick flick goes further)
    if (TP.dx || TP.dy) {
      const k = innerWidth / 1920; let mx = TP.dx * k, my = TP.dy * k; TP.dx = TP.dy = 0;
      const a = clamp(0.7 + Math.hypot(mx, my) / Math.max(dt, 0.008) / 1500, 0.7, 2.6); moveCursor(mx * a, my * a);
    }
    const lx = RAW.axes[0], ly = RAW.axes[1], m = Math.hypot(lx, ly), sp = 1100 * Math.pow(Math.max(0, m - 0.12) / 0.88, 2) + 60;
    if (cv) {
      // the big map: left stick moves the map, right stick zooms (on the cursor), triangle finds you
      if (m > 0.12 && !CU.downEl) panMap(cv, -lx / m * sp * dt, -ly / m * sp * dt);
      const ry = RAW.axes[3];
      if (Math.abs(ry) > 0.15) cv.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: CU.x, clientY: CU.y, deltaY: Math.sign(ry) * Math.pow((Math.abs(ry) - 0.15) / 0.85, 1.5) * 700 * dt, deltaMode: 0 }));
      if (pressed(3)) { const me = $('bmMe'); if (me) { me.click(); const r = cv.getBoundingClientRect(); CU.x = r.left + r.width / 2; CU.y = r.top + r.height / 2; hover(); kick(0, 0.2, 25); } }
      if (pressed(17)) tap('KeyM');   // the touchpad brought it up, the touchpad puts it away
    } else {
      if (m > 0.12) moveCursor(lx / m * sp * dt, ly / m * sp * dt);
      const ry = RAW.axes[3]; if (Math.abs(ry) > 0.2) scrollAt(ry * 900 * dt);
      if (pressed(8) && S.overlay && S.overlay.k === 'inv') tap('Tab');   // Create brought the backpack up, Create puts it away
    }
    // D-pad: next button that way; left/right nudge a slider under the cursor
    const under = hitAt(CU.x, CU.y), range = under && under.tagName === 'INPUT' && under.type === 'range' ? under : null;
    if (range && (pressed(14) || pressed(15))) { pressed(15) ? range.stepUp() : range.stepDown(); range.dispatchEvent(new Event('input', { bubbles: true })); range.dispatchEvent(new Event('change', { bubbles: true })); }
    else { if (pressed(12)) snapTo(0, -1); if (pressed(13)) snapTo(0, 1); if (pressed(14)) snapTo(-1, 0); if (pressed(15)) snapTo(1, 0); }
    // cross: press, drag, release = click
    if (pressed(0)) { CU.downEl = pEvt('pointerdown', CU.x, CU.y, 0, 1); CU.dragging = true; CU.dx = CU.x; CU.dy = CU.y; }
    if (released(0) && CU.downEl) {
      const el = pEvt('pointerup', CU.x, CU.y, 0, 0); CU.dragging = false;
      if (el && Math.hypot(CU.x - CU.dx, CU.y - CU.dy) < 12) {
        const c = el.closest(CLICKABLE);
        if (c && c.tagName !== 'CANVAS' && typeof c.click === 'function') { if (c.tagName === 'INPUT' && /text|search|number|email|password/.test(c.type)) c.focus(); else c.click(); }
        else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: CU.x, clientY: CU.y, view: window }));
        kick(0, 0.2, 25);
      }
      CU.downEl = null;
    }
    // square: right-click (on the big map that drops a GPS pin)
    if (pressed(2)) { const el = pEvt('pointerdown', CU.x, CU.y, 2, 2); pEvt('pointerup', CU.x, CU.y, 2, 0, el); if (el) el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: CU.x, clientY: CU.y, button: 2, view: window })); kick(0, 0.2, 25); }
    // circle and options: back out (Escape closes every menu in the game)
    if (pressed(1) || pressed(9)) tap('Escape');
    ui.cursor.style.transform = `translate(${CU.x}px, ${CU.y}px)`;
  }
  addEventListener('mousemove', e => { if (e.isTrusted && CU.on) ui.cursor.style.opacity = '0'; }, true);

  // =====================================================================
  //  EACH FRAME
  // =====================================================================
  const L1HOLD = 230, PADHOLD = 280;
  const H = { l1: 0, pad: 0, l1used: false, padUsed: false, fireLatch: false, lastMode: '', pulse: { 4: 0 }, used: false };
  let lastT = now();
  const isDSpad = () => RAW.src === 'ds' || !!(RAW.real && isDSid(RAW.real.id));
  function frame() {
    requestAnimationFrame(frame);
    const t = now(), dt = clamp((t - lastT) / 1000, 0, 0.1); lastT = t;
    poll();
    if (!RAW.ok) { if (live) { live = false; releaseAll(); cursorLeave(); closeWheel(false); } return; }
    if (!live) { live = true; const offer = RAW.src === 'api' && isDSid(RAW.real.id) && navigator.hid && !DS.dev; if (cfg.helped < 2 && !offer) { cfg.helped = 2; saveCfg(); setTimeout(() => toast(isDSpad() ? 'Controller ready: touchpad for the map (hold it for the action wheel), Create for the backpack, hold L1 for weapons' : 'Controller ready: hold L1 for weapons, hold View for the action wheel', 7000), 400); } }
    readGame();
    // a DualSense the browser can see but we can't talk to yet: offer to switch on the extras
    if (RAW.src === 'api' && isDSid(RAW.real.id) && navigator.hid && !DS.dev && !H.offered) { H.offered = true; offerConnect(); }
    for (let i = 0; i < NB; i++) setB(i, 0);
    OUT.axes[0] = OUT.axes[1] = OUT.axes[2] = OUT.axes[3] = 0; OUT.timestamp = t;
    if (S.mode === 'menu') {
      if (WH.open) closeWheel(false);
      releaseAll(); cursor(dt); muteHeld(); H.padUsed = H.l1used = true;
    } else {
      cursorLeave(); TP.dx = TP.dy = 0; play(dt, t);
    }
    keepHeld();
    const [big, small] = haptics(dt); output(big, small);
  }
  function play(dt, t) {
    const car = S.mode === 'car', foot = S.mode === 'foot', plane = S.mode === 'plane';
    if (S.mode !== H.lastMode) { if (foot && down(7)) H.fireLatch = true; H.lastMode = S.mode; }
    if (WH.open) { wheelInput(); if (!WH.open) muteHeld(); return; }   // (the game is paused and gets nothing)
    for (let i = 0; i < NB; i++) if (MUTE[i] && !down(i)) MUTE[i] = 0;
    // sticks
    OUT.axes[0] = car ? steer(RAW.axes[0], S.kmh, dt) : RAW.axes[0]; if (!car) ST.cur = 0;
    OUT.axes[1] = RAW.axes[1]; OUT.axes[2] = RAW.axes[2]; OUT.axes[3] = RAW.axes[3];
    // what the game already does with a pad: cross (handbrake, jump), circle (nitro, sprint), triangle (in and out),
    // options (pause), and square on foot (punch). In a car square is the thrusters instead of the horn
    const dsl = isDSpad(), padBtn = dsl ? 17 : 8;   // other pads: View stands in for the touchpad
    const pass = i => setB(i, MUTE[i] ? 0 : RAW.b[i]);
    for (const i of [0, 1, 3, 9]) pass(i); if (foot) pass(2);
    // triggers: driving and flying as the game has them; on foot R2 shoots instead of walking
    if (!foot) { pass(6); pass(7); }
    if (H.fireLatch && !down(7)) H.fireLatch = false;
    key('KeyQ', (foot && RAW.b[7] > 0.35 && !H.fireLatch && !MUTE[7]) || on(5));
    key('Space', foot && on(0));                                     // cross on foot: jump, and the parachute in the air
    key('KeyH', (foot && RAW.b[6] > 0.35 && !MUTE[6]) || (car && on(12)));   // L2 on foot: the grappling hook. D-pad up in a car: the horn
    key('KeyJ', car && (on(2) || on(10)));                           // square (or L3) in a car: fly, on the Roadster's and the Volt's thrusters
    if (plane && pressed(2)) tap('KeyB');                            // square in the air: bombs or rockets
    if (pressed(11)) tap('KeyC');                                    // R3: camera
    // D-pad: map on foot (the horn in a car), medkit, reload (or put the car back on its wheels), lock your car
    if (!car && pressed(12)) tap('KeyM'); if (pressed(13)) tap('KeyX'); if (pressed(14)) tap('KeyR'); if (pressed(15)) tap('KeyL');
    // L1: a tap changes weapon (the game's own), holding it opens the weapon wheel (or the shop's counter)
    if (pressed(4)) { H.l1 = t; H.l1used = false; }
    if (down(4) && !H.l1used && t - H.l1 > L1HOLD) { H.l1used = true; openWheel(shown($('buy')) && foot ? 'shop' : 'wpn', 4); return; }
    if (released(4) && !H.l1used) H.pulse[4] = 2;
    if (H.pulse[4] > 0) { setB(4, 1); H.pulse[4]--; }
    // Create: the backpack
    if (dsl && pressed(8)) tap('Tab');
    // the touchpad: tap for the map, hold for the action wheel (other pads: View, tap for the backpack)
    if (pressed(padBtn)) { H.pad = t; H.padUsed = false; }
    if (down(padBtn) && !H.padUsed && t - H.pad > PADHOLD) { H.padUsed = true; openWheel('act', padBtn); return; }
    if (released(padBtn) && !H.padUsed) tap(dsl ? 'KeyM' : 'Tab');
  }

  // =====================================================================
  //  GAME SOUND THROUGH THE CONTROLLER: its speaker, or headphones plugged into it. A USB cable only: Windows
  //  has no controller sound over Bluetooth. The game's sound is copied into a second output aimed at the
  //  controller, in mono (the speaker plays one channel). Chrome only lists other speakers to a page that may use
  //  a microphone, so it asks for that once; the microphone is let go straight away, nothing is recorded.
  // =====================================================================
  // finding the game's sound: its last node before the speakers if we're here first, else the gain every sound feeds
  (function hookAudio() {
    if (!window.AudioNode) return;
    const P = AudioNode.prototype, orig = P.connect; if (orig.__hpad) return;
    const wrapped = function (dst) {
      const r = orig.apply(this, arguments);
      try {
        if (!SND.src && dst instanceof AudioNode && this.context !== (SND.out || {})) {
          if (dst instanceof AudioDestinationNode) adopt(this);
          else if (dst instanceof GainNode) { const n = (SND.seen.get(dst) || 0) + 1; SND.seen.set(dst, n); if (n >= 3) adopt(dst); }
        }
      } catch (e) { }
      return r;
    };
    wrapped.__hpad = true; P.connect = wrapped;
  })();
  function adopt(node) { SND.src = node; SND.seen = new WeakMap(); if (cfg.snd !== 'off') sndStart(false); }
  const sndSay = t => { SND.status = t; const el = ui.panel && ui.panel.querySelector('.hp-sndst'); if (el) el.textContent = t; };
  async function findSpeaker(ask) {
    const md = navigator.mediaDevices; if (!md || !md.enumerateDevices) { sndSay('This browser can\'t pick a speaker'); return null; }
    let outs = (await md.enumerateDevices()).filter(d => d.kind === 'audiooutput');
    if (!outs.some(d => d.label)) {   // Chrome shows other speakers only once the page may use a microphone
      if (!ask) { sndSay('Turn it on in Controller settings (Chrome needs to ask you something first)'); return null; }
      sndSay('Chrome is asking about your microphone: that\'s how it lets a page choose a speaker. Nothing gets recorded.');
      try { const st = await md.getUserMedia({ audio: true }); st.getTracks().forEach(t => t.stop()); }
      catch (e) { sndSay('Chrome won\'t show the controller\'s speaker without that. Allow the microphone with the icon at the left of the address bar, then pick again.'); return null; }
      outs = (await md.enumerateDevices()).filter(d => d.kind === 'audiooutput');
    }
    const ds = outs.filter(d => /dualsense|wireless controller/i.test(d.label));
    const pick = ds.find(d => !/^(default|communications)$/.test(d.deviceId)) || ds[0];
    if (!pick) { sndSay(DS.dev && DS.bt ? 'Plug the controller in with a USB cable: Windows has no controller sound over Bluetooth' : 'Can\'t find the controller\'s speaker. Plug it in with a USB cable, and check it isn\'t switched off in Windows\' sound settings'); return null; }
    SND.label = pick.label.replace(/^(Default|Communications) - /, ''); return pick.deviceId;
  }
  async function sndStart(ask) {
    if (cfg.snd === 'off') return sndStop();
    if (SND.busy) return; SND.busy = true;
    try {
      if (!window.AudioContext || !('setSinkId' in AudioContext.prototype)) { sndSay('Needs Chrome or Edge 110 or newer'); return; }
      const id = await findSpeaker(ask);
      if (id == null) { sndUnroute(); return; }
      if (!SND.src) { sndSay('Ready: waiting for the game\'s first sound'); return; }
      const g = SND.src.context;
      if (!SND.tap) {   // the copy: mono, then a limiter so a pile-up of explosions doesn't crackle
        const tap = SND.tap = g.createGain(); tap.channelCount = 1; tap.channelCountMode = 'explicit'; tap.channelInterpretation = 'speakers';
        const lim = g.createDynamicsCompressor(); lim.threshold.value = -6; lim.knee.value = 6; lim.ratio.value = 12; lim.attack.value = 0.003; lim.release.value = 0.2;
        SND.msd = g.createMediaStreamDestination(); SND.src.connect(tap); tap.connect(lim); lim.connect(SND.msd);
      }
      SND.tap.gain.value = cfg.sndVol;
      if (!SND.out) {
        const out = SND.out = new AudioContext({ latencyHint: 'interactive' });
        SND.an = out.createAnalyser(); SND.an.fftSize = 512;
        out.createMediaStreamSource(SND.msd.stream).connect(SND.an); SND.an.connect(out.destination);   // (an analyser passes the sound through)
      }
      if (SND.sink !== id) { await SND.out.setSinkId(id); SND.sink = id; }
      if (SND.out.state !== 'running') SND.out.resume().catch(() => { });
      // only on the controller: the game's own output goes quiet (still running, feeding the controller)
      const mute = cfg.snd === 'only';
      if (mute !== SND.gameMuted) { await g.setSinkId(mute ? { type: 'none' } : ''); SND.gameMuted = mute; }
      if (DS.dev && !DS.bt) SND.hw = 3;
      sndSay((cfg.snd === 'only' ? 'Only on ' : 'Also on ') + SND.label + (SND.hp ? ' (its headphones)' : ''));
    } catch (e) { sndSay('Couldn\'t switch the sound: ' + (e && e.message || e)); }
    finally { SND.busy = false; }
  }
  function sndUnroute() {   // the copy stops, the game's own sound comes back
    if (SND.tap) { try { SND.src.disconnect(SND.tap); } catch (e) { } SND.tap = null; SND.msd = null; }
    if (SND.out) { SND.out.close().catch(() => { }); SND.out = null; SND.an = null; SND.sink = ''; }
    if (SND.gameMuted && SND.src) {   // (the default output, by its empty name or by its id)
      const g = SND.src.context; SND.gameMuted = false;
      g.setSinkId('').catch(() => g.setSinkId('default')).catch(() => sndSay('Couldn\'t give the game its sound back: reload the page'));
    }
  }
  function sndStop() { sndUnroute(); sndSay('Off'); }
  function sndLevel() {   // how loud the copy is right now (0 to 1), for the settings panel and tests
    if (!SND.an) return 0; const a = new Float32Array(SND.an.fftSize); SND.an.getFloatTimeDomainData(a);
    let m = 0; for (const v of a) m = Math.max(m, Math.abs(v)); return m;
  }
  // plugged in, unplugged, switched over: look again
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', () => { if (cfg.snd !== 'off') setTimeout(() => sndStart(false), 400); });
  // a second output can start out waiting for a click or a key: the next one gets it going
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, e => { if (e.isTrusted && SND.out && SND.out.state !== 'running') SND.out.resume().catch(() => { }); }, true);

  // =====================================================================
  //  UI: the wheel, the cursor, toasts, the settings panel, button hints
  // =====================================================================
  const css = `
#hpad{position:fixed;inset:0;pointer-events:none;z-index:2147483000;font-family:var(--ui,'Barlow Semi Condensed','Arial Narrow',system-ui,sans-serif);color:#eef1f5}
#hpad [hidden]{display:none!important}
#hpad .hp-wheel{position:absolute;left:50%;top:50%;width:380px;height:380px;transform:translate(-50%,-50%)}
#hpad .hp-seg{fill:rgba(14,16,21,.93);stroke:rgba(255,255,255,.08);stroke-width:1;transition:fill .08s}
#hpad .hp-seg.hp-on{fill:rgba(255,178,30,.92)}
#hpad .hp-mid{fill:rgba(20,23,30,.97)}
#hpad .hp-it{position:absolute;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:2px;width:84px;text-align:center;color:#eef1f5}
#hpad .hp-it.hp-on{color:#16130b}
#hpad .hp-it.hp-dim{opacity:.4}
#hpad .hp-ico svg{width:30px;height:30px;display:block}
#hpad .hp-img{width:46px;height:46px;border-radius:50%;background-color:rgba(215,222,235,.3);background-position:center;background-size:36px;background-repeat:no-repeat}
#hpad .hp-it.hp-on .hp-img{background-color:rgba(255,255,255,.55)}
#hpad .hp-txt{font-size:13px;font-weight:600;line-height:1.1;max-width:80px}
#hpad .hp-it small{font-size:11.5px;font-weight:600;opacity:.85}
#hpad .hp-lab{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:108px;text-align:center}
#hpad .hp-lab b{display:block;font-size:15px;line-height:1.15}
#hpad .hp-lab small{display:block;font-size:12px;color:#8e97a8;margin-top:2px}
#hpad .hp-row .hp-pick{display:flex;flex:none;border-radius:8px;overflow:hidden;border:1px solid #3a4150}
#hpad .hp-row .hp-pick button{border:0;border-radius:0;background:transparent;color:#cfd6e0;padding:6px 13px;font:600 14px var(--ui,'Barlow Semi Condensed',system-ui,sans-serif);cursor:pointer;margin:0;box-shadow:none}
#hpad .hp-row .hp-pick button+button{border-left:1px solid #3a4150}
#hpad .hp-row .hp-pick button.on{background:#ffb21e;color:#16130b}
#hpad .hp-sndst{font-size:12px;color:#8e97a8;margin:-2px 0 10px;min-height:15px}
#hpad .hp-shade{position:absolute;inset:0;background:radial-gradient(circle at 50% 50%,rgba(8,9,12,.55),rgba(8,9,12,.25) 60%)}
#hpad .hp-crumb{position:absolute;left:50%;top:-12px;transform:translateX(-50%);white-space:nowrap;font-size:13px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#cfd6e0;text-shadow:0 1px 3px #000;display:flex;gap:10px;align-items:center}
#hpad .hp-crumb span{font-size:11px;letter-spacing:.08em;color:#16130b;background:#cfd6e0;border-radius:4px;padding:1px 6px;text-shadow:none}
#hpad .hp-it.hp-grp small{font-weight:700}
#hpad .hp-cursor{position:absolute;left:-11px;top:-11px;width:22px;height:22px;border-radius:50%;border:2.5px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,.55),inset 0 0 0 2px rgba(0,0,0,.35);transition:opacity .15s}
#hpad .hp-cursor:after{content:'';position:absolute;left:7px;top:7px;width:4px;height:4px;border-radius:50%;background:#ffb21e}
#hpad .hp-toast{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 120px);transform:translateX(-50%);max-width:min(560px,90vw);background:rgba(18,21,28,.94);border-radius:8px;padding:9px 14px;font-size:14.5px;font-weight:600;box-shadow:0 6px 20px rgba(0,0,0,.45);display:flex;align-items:center;gap:12px;pointer-events:auto;transition:opacity .25s}
#hpad button{font:600 14px var(--ui,'Barlow Semi Condensed',system-ui,sans-serif);color:#16130b;background:#ffb21e;border:0;border-radius:6px;padding:6px 12px;cursor:pointer;white-space:nowrap}
#hpad button.hp-2{color:#eef1f5;background:#2a303d}
#hpad .hp-panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(560px,94vw);max-height:90vh;overflow:auto;background:rgba(14,16,21,.97);border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,.6),inset 0 0 0 1px rgba(255,255,255,.07);pointer-events:auto;padding:18px 20px}
#hpad h2{margin:0 0 2px;font:400 26px var(--display,'Anton',Impact,sans-serif);letter-spacing:.02em}
#hpad .hp-st{font-size:14px;color:#8e97a8;margin-bottom:6px}
#hpad .hp-diag{font:12px/1.45 ui-monospace,Consolas,monospace;color:#cfd6e0;background:#1b1f29;border-radius:6px;padding:7px 9px;margin-bottom:12px;white-space:pre-wrap}
#hpad .hp-row{display:flex;align-items:center;gap:12px;padding:8px 0;border-top:1px solid #242a36;font-size:15px}
#hpad .hp-row span{flex:1}
#hpad .hp-row small{display:block;color:#8e97a8;font-size:12.5px}
#hpad input[type=range]{width:180px;accent-color:#ffb21e}
#hpad input[type=checkbox]{width:20px;height:20px;accent-color:#ffb21e}
#hpad .hp-keys{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:10px;font-size:13.5px}
#hpad .hp-keys h3{margin:0 0 4px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#ffb21e}
#hpad .hp-keys div div{display:flex;gap:8px;padding:2px 0}
#hpad .hp-keys b{min-width:62px;color:#cfd6e0}
#hpad .hp-foot{display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap}
@media (max-width:640px){#hpad .hp-keys{grid-template-columns:1fr 1fr}}
kbd.hp-g{font-family:inherit}
`;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
  const root = document.createElement('div'); root.id = 'hpad';
  root.innerHTML = `<div class="hp-shade" hidden></div><div class="hp-wheel" hidden></div><div class="hp-cursor" hidden></div><div class="hp-toast" hidden><span></span></div><div class="hp-panel" id="hpadPanel" hidden></div>`;
  document.body.appendChild(root);
  const ui = { shade: root.querySelector('.hp-shade'), wheel: root.querySelector('.hp-wheel'), cursor: root.querySelector('.hp-cursor'), toast: root.querySelector('.hp-toast'), panel: root.querySelector('.hp-panel') };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let toastT = 0;
  function toast(msg, ms = 3200, btn) {
    ui.toast.innerHTML = `<span>${esc(msg)}</span>` + (btn ? `<button>${esc(btn.label)}</button><button class="hp-2">Not now</button>` : '');
    ui.toast.hidden = false; ui.toast.style.opacity = '1'; clearTimeout(toastT);
    if (btn) { const [a, b] = ui.toast.querySelectorAll('button'); a.onclick = () => { ui.toast.hidden = true; btn.go(); }; b.onclick = () => { ui.toast.hidden = true; }; }
    toastT = setTimeout(() => { ui.toast.style.opacity = '0'; toastT = setTimeout(() => { ui.toast.hidden = true; }, 300); }, ms);
  }
  function offerConnect() { toast('PS5 controller found. Turn on rumble, adaptive triggers and the light bar? (one click, the browser asks which controller)', 15000, { label: 'Turn on', go: connectDS }); }
  function statusText() {
    if (DS.dev) return `PS5 controller over ${DS.bt ? 'Bluetooth' : 'USB'}: rumble, adaptive triggers and light bar on` + (DS.err ? ` (last error: ${DS.err})` : '');
    if (RAW.ok) return `${RAW.name}: rumble through the browser` + (isDSid(RAW.real ? RAW.real.id : '') ? '. Turn on the PS5 extras below' : '');
    return 'No controller yet: plug one in or connect it over Bluetooth, then press a button';
  }
  function status() { const s = ui.panel.querySelector('.hp-st'); if (s) s.textContent = statusText(); }
  function openPanel() {
    const ds = isDSpad(), TPAD = ds ? 'Touchpad' : 'View';
    const KEYS_HTML = `<div class="hp-keys">
<div><h3>Driving</h3><div><b>R2 / L2</b>Throttle / brake</div><div><b>L stick</b>Steer</div><div><b>✕</b>Handbrake</div><div><b>○</b>Nitro</div><div><b>□</b>Fly (thrusters)</div><div><b>▲</b>Horn</div><div><b>△</b>Get out</div><div><b>R1</b>Shoot</div><div><b>□ in a plane</b>Bombs / rockets</div></div>
<div><h3>On foot</h3><div><b>R2 or R1</b>Shoot / punch</div><div><b>L2</b>Grappling hook</div><div><b>✕</b>Jump, parachute</div><div><b>○</b>Sprint</div><div><b>□</b>Punch</div><div><b>△</b>Get in</div><div><b>▲</b>Map</div></div>
<div><h3>Anywhere</h3><div><b>L1</b>Tap: next weapon · hold: weapon wheel</div><div><b>${TPAD}</b>${ds ? 'Tap: map · hold: action wheel' : 'Tap: backpack · hold: action wheel'}</div>${ds ? '<div><b>Create</b>Backpack</div>' : ''}<div><b>R3</b>Camera</div><div><b>D-pad</b>▼ medkit ◀ reload / flip ▶ lock car</div><div><b>Options</b>Pause</div></div>
<div><h3>Wheels (game paused)</h3><div><b>Stick</b>Point at a slice</div><div><b>✕</b>Pick, or open a group</div><div><b>Let go</b>Picks what you point at</div><div><b>○</b>Back a level, or close</div></div>
<div><h3>Big map</h3>${ds ? '<div><b>Touchpad</b>Move the cursor</div>' : ''}<div><b>L stick</b>Move the map</div><div><b>R stick</b>Zoom</div><div><b>✕</b>Click</div><div><b>□</b>Right-click (GPS pin)</div><div><b>△</b>Find yourself</div><div><b>○</b>Close</div></div>
<div><h3>Menus</h3><div><b>L stick${ds ? ' / pad' : ''}</b>Cursor</div><div><b>D-pad</b>Jump between buttons</div><div><b>R stick</b>Scroll</div><div><b>✕ / □</b>Click / right-click</div><div><b>○</b>Back</div></div></div>`;
    ui.panel.innerHTML = `<h2>Controller</h2><div class="hp-st"></div><div class="hp-diag"></div>
<div class="hp-row"><span>Rumble<small>How hard it shakes</small></span><input type="range" min="0" max="100" step="10" data-k="rumble"></div>
<div class="hp-row"><span>Steering weight<small>How much harder it is to turn at speed (0: the stick as it is)</small></span><input type="range" min="0" max="100" step="10" data-k="steer"></div>
<div class="hp-row"><span>Adaptive triggers<small>PS5 controller: the throttle stiffens with speed, guns click</small></span><input type="checkbox" data-k="triggers"></div>
<div class="hp-row"><span>Light bar<small>PS5 controller: your health, police lights when wanted</small></span><input type="checkbox" data-k="light"></div>
<div class="hp-row"><span>Button hints<small>Show controller buttons in the game's prompts</small></span><input type="checkbox" data-k="glyphs"></div>
<div class="hp-row"><span>Game sound on the controller<small>Its speaker, or headphones plugged into it. Both: the computer too. PS5 controller on a USB cable</small></span><span class="hp-pick">${[['off', 'Off'], ['both', 'Both'], ['only', 'Only']].map(([v, t]) => `<button data-snd="${v}">${t}</button>`).join('')}</span></div>
<div class="hp-row"><span>Controller volume<small>How loud the game is on the controller</small></span><input type="range" min="0" max="100" step="5" data-k="sndVol"></div>
<div class="hp-sndst"></div>
${KEYS_HTML}
<div class="hp-foot">${navigator.hid ? `<button class="hp-2" data-a="connect">${DS.dev ? 'Reconnect PS5 controller' : 'Turn on PS5 extras'}</button>` : ''}<button class="hp-2" data-a="test">Test rumble</button><button data-a="close">Done</button></div>`;
    for (const r of ui.panel.querySelectorAll('input[type=range]')) { r.value = Math.round(cfg[r.dataset.k] * 100); r.oninput = () => { cfg[r.dataset.k] = r.value / 100; saveCfg(); if (r.dataset.k === 'sndVol' && SND.tap) SND.tap.gain.value = cfg.sndVol; }; }
    const picks = ui.panel.querySelectorAll('[data-snd]'), mark = () => picks.forEach(b => b.classList.toggle('on', b.dataset.snd === cfg.snd));
    picks.forEach(b => b.onclick = () => { cfg.snd = b.dataset.snd; saveCfg(); mark(); sndStart(true); }); mark();
    sndSay(SND.status || (cfg.snd === 'off' ? 'Off' : 'Starting...'));
    for (const c of ui.panel.querySelectorAll('input[type=checkbox]')) { c.checked = !!cfg[c.dataset.k]; c.onchange = () => { cfg[c.dataset.k] = c.checked; saveCfg(); if (c.dataset.k === 'glyphs') glyphs(); }; }
    ui.panel.querySelector('[data-a=close]').onclick = closePanel;
    ui.panel.querySelector('[data-a=test]').onclick = () => { kick(1, 0.2, 300); setTimeout(() => kick(0.1, 1, 300), 380); };
    const cb = ui.panel.querySelector('[data-a=connect]'); if (cb) cb.onclick = () => connectDS().then(status);
    status(); ui.panel.hidden = false; S.scan = 0; diag();
    if (document.pointerLockElement) document.exitPointerLock();
  }
  function closePanel() { ui.panel.hidden = true; S.scan = 0; }
  const BN = ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'L3', 'R3', '▲', '▼', '◀', '▶', 'PS', 'Touchpad'];
  function diag() {   // what it's reading and what the game gets, live, for when something's off
    const el = ui.panel.querySelector('.hp-diag'); if (!el || ui.panel.hidden) return;
    const f = v => (v >= 0 ? ' ' : '') + v.toFixed(2), on = [];
    for (let i = 0; i < NB; i++) if (RAW.b[i] > 0.1) on.push(BN[i] + (i === 6 || i === 7 ? ' ' + RAW.b[i].toFixed(2) : ''));
    const src = RAW.src === 'ds' ? `PS5 controller, ${DS.bt ? 'Bluetooth' : 'USB'}, ${DS.simple ? 'basic' : 'full'} reports` : RAW.ok ? RAW.name + ' (through the browser)' : 'nothing';
    el.textContent = `Reading:   ${src}` + (DS.dev ? `\nReports:   ${DS.nIn} so far, last 0x${DS.lastId.toString(16).padStart(2, '0')} (${DS.lastLen} bytes)${DS.feat ? ', ' + DS.feat : ''}` : '') +
      (RAW.src === 'ds' ? `\nTouchpad:  ${!TP.ok ? 'no finger data in basic reports' : TP.on ? `finger at ${TP.x}, ${TP.y}` : 'no finger'}` : '') +
      (cfg.snd !== 'off' ? `\nSound:     ${SND.status}${SND.out ? `, level ${sndLevel().toFixed(2)}` : ''}` : '') +
      `\nPressed:   ${on.join('  ') || '(nothing)'}\nSticks:    L${f(RAW.axes[0])}${f(RAW.axes[1])}   R${f(RAW.axes[2])}${f(RAW.axes[3])}` +
      `\nGame gets: steer${f(OUT.axes[0])}  throttle ${OUT.buttons[7].value.toFixed(2)}  brake ${OUT.buttons[6].value.toFixed(2)}   (${S.mode === 'menu' ? 'menu: the left stick is a mouse' : S.mode})`;
    setTimeout(diag, 200);
  }
  addEventListener('keydown', e => { if (!ui.panel.hidden && e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closePanel(); } }, true);

  // the game's prompts ("F Get in") with the controller's buttons instead, while you're on the controller
  function glyph(k) {   // (the key letters the game puts in its prompts)
    const m = S.mode, ds = isDSpad();
    switch (k) {
      case 'F': case 'E': return '△';
      case 'Q': return m === 'foot' ? 'R2' : 'R1';
      case 'Space': case 'Shift': return m === 'plane' ? null : k === 'Space' ? '✕' : '○';   // (in the air those two are the left stick)
      case 'R': return '◀'; case 'X': return '▼'; case 'L': return '▶'; case 'C': return 'R3';
      case 'M': return ds ? 'Touchpad' : '▲';
      case 'Tab': return ds ? 'Create' : 'View';
      case 'B': return m === 'plane' ? '□' : null;
    }
    return null;
  }
  let glyphOn = false;
  function glyphs() {
    const p = $('prompt'); if (!p) return;
    const want = cfg.glyphs && live;
    for (const k of p.querySelectorAll('kbd')) {
      const g = want && !k.dataset.hp ? glyph(k.textContent.trim()) : null;
      if (g) { k.dataset.hp = k.textContent; k.textContent = g; k.classList.add('hp-g'); }
      else if (!want && k.dataset.hp) { k.textContent = k.dataset.hp; delete k.dataset.hp; k.classList.remove('hp-g'); }
    }
    glyphOn = want;
  }
  const pr = $('prompt'); if (pr) new MutationObserver(() => { if (cfg.glyphs && live) glyphs(); }).observe(pr, { childList: true, subtree: true, characterData: true });
  setInterval(() => { if ((cfg.glyphs && live) !== glyphOn) glyphs(); }, 500);

  // other pages and tabs: let go of everything
  addEventListener('blur', () => { releaseAll(); });
  addEventListener('gamepadconnected', e => { if (isDSid(e.gamepad.id) && navigator.hid && !DS.dev) setTimeout(() => { if (!DS.dev) offerConnect(); }, 600); });

  requestAnimationFrame(frame);
  window.__hpad = {
    v: V, settings: openPanel, connect: connectDS, trig: TRIG,
    stats: () => ({ live, src: RAW.src, name: RAW.name, mode: S.mode, overlay: S.overlay && S.overlay.k, kmh: S.kmh, hp: S.hp, wpn: S.wpn, mag: S.mag, stars: S.stars, wheel: WH.open, sel: WH.sel, items: WH.items.map(i => i.label), level: WH.title, paused: WH.paused, touch: { ok: TP.ok, on: TP.on },
      snd: { mode: cfg.snd, vol: cfg.sndVol, src: !!SND.src, sink: SND.sink, label: SND.label, status: SND.status, out: SND.out ? SND.out.state : null, level: sndLevel(), gameMuted: SND.gameMuted, mono: SND.tap ? SND.tap.channelCount : 0, gain: SND.tap ? SND.tap.gain.value : null, hp: SND.hp, hw: SND.hw },
      cursor: CU.on ? [Math.round(CU.x), Math.round(CU.y)] : null, steer: OUT.axes[0], held: [...held.keys()], ds: DS.dev ? { bt: DS.bt, v2: DS.v2, big: DS.big, small: DS.small, R: DS.R, L: DS.L, rgb: DS.rgb, leds: DS.leds, simple: DS.simple, err: DS.err } : null, cfg: Object.assign({}, cfg) }),
    _out: OUT, _ds: DS, _report: dsReport
  };
})();
