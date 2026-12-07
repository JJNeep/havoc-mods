// Havoc City replay mod. Runs on the Havoc Mod API (api.js). Always records the last 30 s of the world; press ` to open the replay.
// Save writes a .hcr file (full copy of the world at the first frame + every change after it); Open plays one back.
// Needs the Havoc Mod API (api.js): the Mods bookmark, the extension and the single-mod bookmarks bring it first;
// loaded any other way, this fetches it before going on.
(main => {
  if (window.HavocMods) return main(window.HavocMods);
  const base = window.__HAVOC_MODS_BASE || 'https://raw.githubusercontent.com/JJNeep/havoc-mods/main/';
  const p = window.__havocModsApiP || (window.__havocModsApiP = fetch(base + 'api.js?t=' + Date.now(), { cache: 'no-store' })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
    .then(code => { if (window.HavocMods) return; const s = document.createElement('script'); s.textContent = code + '\n//# sourceURL=havoc-mods-api.js'; (document.head || document.documentElement).appendChild(s); s.remove(); }));
  p.then(() => main(window.HavocMods), e => { console.error('[havoc-mods] could not load the mod API', e); alert('This Havoc City mod needs the Havoc Mod API, and it could not be downloaded.'); });
})(api => {
  'use strict';
  if (window.__hcr) { if (window.__hcr.v === 5) window.__hcr.toggle(); else alert('An older Havoc Replay is still running on this page. Refresh the page, then click the bookmark again.'); return; }
  const T = window.THREE;
  if (!T || !T.Scene) { alert('Havoc Replay: open Havoc City first (three.js not found on this page).'); return; }

  const HZ = 30, LENS = [15, 30, 60, 120, 300];   // samples per second; instant-replay lengths to pick from
  const rcfg = api.store('hcr.cfg', { len: +localStorage.getItem('hcr.len') || 30 });
  let instLen = rcfg.len, recMode = 'instant', recStart = 0, clip = null, menuOpen = false, menuPaused = false, pauseVis = '';
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const mkSess = () => ({ scene: null, E: new Map(), BE: new Map(), ME: new Map(), LT: new Set(), frames: [], ord: [] });
  const live = mkSess();                  // what is being recorded now
  let S = live;                           // what is being played back (live, or a loaded file)
  let gcam = null, gr = null, started = false, stamp = 0;
  let rt = 0, lastS = -1, lastNow = 0, lastMain = 0, curF = 0, cur = -1;
  let replay = false, pt = 0, playing = true, scrub = false, speed = 1, loop = true, mode = 'game', uiHidden = false, weP = false, pauseTry = 0, busy = false;
  let target = null, track = false, liveFilter = '';
  const NS = 16, NM = 9, stk = [];
  const V = () => new T.Vector3(), tmp = new Float32Array(NS), tmpM = new Float32Array(NM);
  const _p = V(), _p2 = V(), _s = V(), _q = new T.Quaternion(), _q2 = new T.Quaternion(), _m = new T.Matrix4(), ONE = new T.Vector3(1, 1, 1), UP = new T.Vector3(0, 1, 0), _e = new T.Euler(0, 0, 0, 'YXZ');
  const rc = new T.PerspectiveCamera();
  const fc = { p: V(), v: V(), yaw: 0, pitch: 0, ty: 0, tp: 0, fov: 60, spd: 12 };
  const oc = { yaw: 0, pitch: 0.3, ty: 0, tp: 0.3, d: 8, td: 8 };
  const view = { p: V(), q: new T.Quaternion(), fov: 60 };
  const keys = {};
  const SPEEDS = [0.1, 0.25, 0.5, 1, 2];
  const paused = api.game.paused;

  // ---------- state of one object: pos, quat, scale, visible, light intensity, instance/draw count, light colour ----------
  function readS(o, s) {
    const p = o.position, q = o.quaternion, k = o.scale;
    s[0] = p.x; s[1] = p.y; s[2] = p.z; s[3] = q.x; s[4] = q.y; s[5] = q.z; s[6] = q.w; s[7] = k.x; s[8] = k.y; s[9] = k.z;
    s[10] = o.visible ? 1 : 0; s[11] = o.isLight ? o.intensity : 0;
    s[12] = o.isInstancedMesh ? o.count : (o.geometry && o.geometry.drawRange ? o.geometry.drawRange.count : 0);
    if (o.isLight && o.color) { s[13] = o.color.r; s[14] = o.color.g; s[15] = o.color.b; } else s[13] = s[14] = s[15] = 0;
    return s;
  }
  function readM(m, s) {   // material: colour, emissive, emissive strength, opacity, visible
    const c = m.color, e = m.emissive;
    s[0] = c ? c.r : 0; s[1] = c ? c.g : 0; s[2] = c ? c.b : 0; s[3] = e ? e.r : 0; s[4] = e ? e.g : 0; s[5] = e ? e.b : 0;
    s[6] = m.emissiveIntensity || 0; s[7] = m.opacity; s[8] = m.visible ? 1 : 0;
    return s;
  }
  const same = (a, b, n) => { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; };
  function applyT(o, s) { o.position.set(s[0], s[1], s[2]); o.quaternion.set(s[3], s[4], s[5], s[6]); o.scale.set(s[7], s[8], s[9]); if (!o.matrixAutoUpdate) o.updateMatrix(); }
  function applyO(o, s, p, g, mt) {
    applyT(o, s); o.visible = s[10] > 0.5;
    if (o.isLight) { o.intensity = s[11]; if (o.color) o.color.setRGB(s[13], s[14], s[15]); }
    if (g && o.geometry !== g) o.geometry = g;
    if (mt && o.material !== mt) o.material = mt;
    if (o.isInstancedMesh) o.count = s[12]; else if (o.geometry && o.geometry.drawRange) o.geometry.drawRange.count = s[12];
    if (o.parent !== p) { if (p) p.add(o); else o.parent.remove(o); }
  }
  function applyM(m, s) {
    if (m.color) m.color.setRGB(s[0], s[1], s[2]); if (m.emissive) m.emissive.setRGB(s[3], s[4], s[5]);
    if (m.emissiveIntensity !== undefined) m.emissiveIntensity = s[6]; m.opacity = s[7]; m.visible = s[8] > 0.5;
  }
  const dirty = a => { a.needsUpdate = true; if (a.updateRange) { a.updateRange.offset = 0; a.updateRange.count = -1; } };
  function applyBD(A, d, n) { const I = d.i, D = d.d; for (let k = 0; k < I.length; k++) { const o = I[k] * n; if (o + n > A.length) continue; for (let j = 0; j < n; j++) A[o + j] = D[k * n + j]; } }

  // ---------- recording: delta frames on top of a full base copy that rolls forward ----------
  function push(fr, e) { fr.o.push({ e, s: e.s, p: e.p, g: e.g, mt: e.mt }); e.r++; }
  const baseOf = e => ({ s: e.s, p: e.p, g: e.g, mt: e.mt });
  function trackB(a, fr, lp) {   // any geometry buffer: building damage, debris, people, particles...
    let be = live.BE.get(a);
    if (!be) { be = { a, v: a.version, l: a.array.slice(), n: a.itemSize, st: stamp, b: null, r: 0, lp }; live.BE.set(a, be); return be; }
    chkB(be, fr); return be;
  }
  function chkB(be, fr) {
    if (be.st === stamp) return; be.st = stamp;
    const a = be.a; if (a.version === be.v) return; be.v = a.version;
    const A = a.array, L = be.l, n = be.n;
    if (A.length !== L.length) { be.l = A.slice(); return; }
    const idx = [];
    for (let i = 0, m = A.length / n; i < m; i++) { const o = i * n; for (let j = 0; j < n; j++) if (A[o + j] !== L[o + j]) { idx.push(i); break; } }
    if (!idx.length) return;
    if (!be.b) be.b = L.slice();
    const D = new A.constructor(idx.length * n);
    for (let k = 0; k < idx.length; k++) { const o = idx[k] * n; for (let j = 0; j < n; j++) D[k * n + j] = L[o + j] = A[o + j]; }
    fr.b.push({ e: be, i: Int32Array.from(idx), d: D }); be.r++;
  }
  function trackM(m, fr) {
    let e = live.ME.get(m);
    if (!e) { readM(m, tmpM); e = { m, s: tmpM.slice(), st: stamp, b: null, r: 0 }; live.ME.set(m, e); return e; }
    chkM(e, fr); return e;
  }
  function chkM(e, fr) {
    if (e.st === stamp) return; e.st = stamp;
    readM(e.m, tmpM);
    if (!same(tmpM, e.s, NM)) { if (!e.b) e.b = e.s; e.s = tmpM.slice(); fr.m.push({ e, s: e.s }); e.r++; }
  }
  function visit(o, fr, slot) {
    let e = live.ord[slot]; if (!e || e.o !== o || e.dead) { e = live.E.get(o); live.ord[slot] = e; }   // (same place in the scene as last time: no lookup)
    // quiet for 2 s (most of a big map's buildings): every sample, only what changes in an instant (shown, hidden, moved,
    // given another parent, geometry or material, more or fewer instances, broken); rotation, scale, colours one sample in sixteen
    if (e && e.cold && (stamp + e.k) & 15) {
      e.st = stamp;
      if (o.visible === e.vis && o.parent === e.p) {
        const p = o.position, es = e.s, f = Math.fround;
        if (f(p.x) === es[0] && f(p.z) === es[2] && f(p.y) === es[1] && (!e.bi || (o.count === es[12] && o.instanceMatrix === e.bi))) {
          const bl = e.bl; let ok = true;
          for (let i = 0; i < bl.length; i++) { const be = bl[i]; if (stamp - be.st > 30) { ok = false; break; } chkB(be, fr); }
          if (ok) return e;
        }
      }
    }
    readS(o, tmp);
    if (!e) {
      e = { o, s: tmp.slice(), p: o.parent, g: o.geometry, mt: o.material, st: stamp, b: null, r: 0, k: (Math.random() * 240) | 0, lc: stamp, cold: false, vis: o.visible, bl: null, ml: null, isL: !!o.isLight }; live.E.set(o, e); live.ord[slot] = e;
      if (started) { e.b = { s: e.s, p: null, g: e.g, mt: e.mt }; push(fr, e); }
    } else {
      e.st = stamp;
      if (o.parent !== e.p || o.geometry !== e.g || o.material !== e.mt || !same(tmp, e.s, NS)) {
        if (!e.b) e.b = baseOf(e);
        e.s = tmp.slice(); e.p = o.parent; e.g = o.geometry; e.mt = o.material; e.vis = o.visible; e.lc = stamp; e.cold = false; push(fr, e);
      } else if (!e.cold && stamp - e.lc > 60) e.cold = true;
    }
    // its buffers and materials: looked up again only when they change (and once a second anyway), so big maps stay cheap
    const g = o.geometry, at = g && g.attributes, pa = at ? at.position : null, ix = g ? g.index : null, im = o.isInstancedMesh ? o.instanceMatrix : null, ic = im ? o.instanceColor : null, ms = o.material;
    if (e.bl && e.bg === g && e.bp === pa && e.bx === ix && e.bi === im && e.bc === ic && e.bm === ms && (stamp + e.k) % 240 !== 0) {
      let ok = true;
      for (let i = 0; i < e.bl.length; i++) { const be = e.bl[i]; if (stamp - be.st > 30) { ok = false; break; } chkB(be, fr); }
      if (ok) for (let i = 0; i < e.ml.length; i++) { const me = e.ml[i]; if (stamp - me.st > 30) { ok = false; break; } chkM(me, fr); }
      if (ok) return e;
    }
    e.bg = g; e.bp = pa; e.bx = ix; e.bi = im; e.bc = ic; e.bm = ms; const bl = e.bl = [], ml = e.ml = [];
    if (im) { bl.push(trackB(im, fr, true)); if (ic) bl.push(trackB(ic, fr, false)); }
    if (at) {
      for (const k in at) { const a = at[k]; if (a.array && !a.isInterleavedBufferAttribute) bl.push(trackB(a, fr, a.usage === 35048)); }
      if (ix) bl.push(trackB(ix, fr, false));
    }
    if (ms) { if (Array.isArray(ms)) { for (const m of ms) ml.push(trackM(m, fr)); } else ml.push(trackM(ms, fr)); }
    return e;
  }
  function camS() { gcam.matrixWorld.decompose(_p, _q, _s); return [_p.x, _p.y, _p.z, _q.x, _q.y, _q.z, _q.w, gcam.fov]; }
  function sample() {
    stamp++;
    const fr = { t: rt, c: camS(), cf: gr ? gr.domElement.style.filter || '' : '', o: [], b: [], m: [] };   // cf: the game's screen filter (Wasted grey, slow-mo)
    const st = stk; st.length = 0; let n = 0; const c0 = live.scene.children; for (let i = c0.length - 1; i >= 0; i--) st.push(c0[i]);
    while (st.length) {   // (the same order as scene.traverse, without a call per object)
      const o = st.pop(), e = visit(o, fr, n++);
      if (e.isL && o.target && o.target.isObject3D && !o.target.parent) { visit(o.target, fr, n++); live.LT.add(o.target); }
      const ch = o.children; for (let i = ch.length - 1; i >= 0; i--) st.push(ch[i]);
    }
    for (const e of live.E.values()) if (e.st !== stamp && e.o.parent !== e.p) { if (!e.b) e.b = baseOf(e); e.p = e.o.parent; push(fr, e); }
    fr.sz = fr.o.length * 180 + fr.m.length * 140; for (const d of fr.b) fr.sz += d.i.byteLength + d.d.byteLength + 150;
    if (started) { live.frames.push(fr); live.bytes = (live.bytes || 0) + fr.sz; }
    started = true;
  }
  function fold() {
    const f = live.frames.shift(); live.bytes -= f.sz || 0;
    for (const d of f.o) { const e = d.e; e.b = { s: d.s, p: d.p, g: d.g, mt: d.mt }; if (--e.r === 0) { e.b = null; if (!e.p) { live.E.delete(e.o); e.dead = true; } } }
    for (const d of f.b) { const be = d.e; if (be.b) applyBD(be.b, d, be.n); if (--be.r === 0) be.b = null; }
    for (const d of f.m) { const e = d.e; e.b = d.s; if (--e.r === 0) e.b = null; }
  }
  function sweep() {
    for (const [o, e] of live.E) if (!e.r && stamp - e.st > 60) { live.E.delete(o); live.LT.delete(o); e.dead = true; }
    for (const [a, b] of live.BE) if (!b.r && stamp - b.st > 60) live.BE.delete(a);
    for (const [m, e] of live.ME) if (!e.r && stamp - e.st > 60) live.ME.delete(m);
  }

  // ---------- playback ----------
  function resetBase() {   // put the world back to the full copy taken at the first frame
    for (const e of S.E.values()) if (e.b) applyO(e.o, e.b.s, e.b.p, e.b.g, e.b.mt);
    for (const be of S.BE.values()) if (be.b && be.b.length === be.a.array.length) { be.a.array.set(be.b); dirty(be.a); }
    for (const e of S.ME.values()) if (e.b) applyM(e.m, e.b);
    cur = -1;
  }
  function seek(f) {
    if (f < cur) resetBase();
    for (let k = cur + 1; k <= f; k++) {
      const fr = S.frames[k];
      for (const d of fr.o) applyO(d.e.o, d.s, d.p, d.g, d.mt);
      for (const d of fr.b) { applyBD(d.e.a.array, d, d.e.n); dirty(d.e.a); }
      for (const d of fr.m) applyM(d.e.m, d.s);
    }
    cur = f;
  }
  const savO = [], savB = [];
  function interp(fr, a) {   // blend toward the next sample so slow-mo stays smooth
    for (const d of fr.o) {
      const o = d.e.o, s1 = d.s; if (o.parent !== d.p || !o.visible) continue;
      const jx = s1[0] - o.position.x, jy = s1[1] - o.position.y, jz = s1[2] - o.position.z;
      if (jx * jx + jy * jy + jz * jz > 64) continue;   // a teleport or a recycled object: snap, don't smear
      const s0 = readS(o, new Float32Array(NS)); savO.push(o, s0);
      const b = 1 - a;
      o.position.set(s0[0] * b + s1[0] * a, s0[1] * b + s1[1] * a, s0[2] * b + s1[2] * a);
      o.quaternion.set(s0[3], s0[4], s0[5], s0[6]).slerp(_q2.set(s1[3], s1[4], s1[5], s1[6]), a);
      o.scale.set(s0[7] * b + s1[7] * a, s0[8] * b + s1[8] * a, s0[9] * b + s1[9] * a);
      if (!o.matrixAutoUpdate) o.updateMatrix();
    }
    for (const d of fr.b) {
      const be = d.e, A = be.a.array, n = be.n, I = d.i, D = d.d;
      if (!be.lp || !(A instanceof Float32Array)) continue;
      const sv = new Float32Array(I.length * n);
      for (let k = 0; k < I.length; k++) {
        const o = I[k] * n, q = k * n; if (o + n > A.length) continue;
        for (let j = 0; j < n; j++) sv[q + j] = A[o + j];
        if (n === 16) {   // instance matrix: snap when a slot is reused far away or a piece appears/disappears
          const tx = D[q + 12] - A[o + 12], ty = D[q + 13] - A[o + 13], tz = D[q + 14] - A[o + 14];
          const s0 = A[o] * A[o] + A[o + 1] * A[o + 1] + A[o + 2] * A[o + 2], s1 = D[q] * D[q] + D[q + 1] * D[q + 1] + D[q + 2] * D[q + 2];
          if (tx * tx + ty * ty + tz * tz > 16 || (s0 < 1e-8) !== (s1 < 1e-8) || s1 > s0 * 4 || s0 > s1 * 4) continue;
        } else if (n === 3) { const tx = D[q] - A[o], ty = D[q + 1] - A[o + 1], tz = D[q + 2] - A[o + 2]; if (tx * tx + ty * ty + tz * tz > 16) continue; }
        for (let j = 0; j < n; j++) A[o + j] += (D[q + j] - A[o + j]) * a;
      }
      savB.push(be.a, I, sv, n); dirty(be.a);
    }
  }
  function unInterp() {
    for (let i = 0; i < savO.length; i += 2) applyT(savO[i], savO[i + 1]);
    for (let i = 0; i < savB.length; i += 4) {
      const a = savB[i], I = savB[i + 1], sv = savB[i + 2], n = savB[i + 3], A = a.array;
      for (let k = 0; k < I.length; k++) { const o = I[k] * n; if (o + n > A.length) continue; for (let j = 0; j < n; j++) A[o + j] = sv[k * n + j]; }
      dirty(a);
    }
    savO.length = 0; savB.length = 0;
  }

  function tpos(out) {
    const t = target; if (!t) return false;
    if (t.pt) { out.copy(t.pt); return true; }
    if (t.i != null) { t.o.getMatrixAt(t.i, _m); out.setFromMatrixPosition(_m).applyMatrix4(t.o.matrixWorld); out.y += 0.4; return true; }
    t.o.getWorldPosition(out); out.y += 1; return true;
  }
  function placeCam(dt, f, a) {
    const k = 1 - Math.exp(-10 * dt), F = S.frames;
    if (mode === 'game') {
      const c0 = F[f].c, c1 = (F[f + 1] || F[f]).c;
      view.p.set(c0[0], c0[1], c0[2]).lerp(_p.set(c1[0], c1[1], c1[2]), a);
      view.q.set(c0[3], c0[4], c0[5], c0[6]).slerp(_q.set(c1[3], c1[4], c1[5], c1[6]), a);
      view.fov = c0[7] + (c1[7] - c0[7]) * a;
    } else if (mode === 'free') {
      fc.yaw += (fc.ty - fc.yaw) * k; fc.pitch += (fc.tp - fc.pitch) * k;
      _q.setFromEuler(_e.set(fc.pitch, fc.yaw, 0));
      const mv = rmb ? 1 : 0;   // only fly while right mouse is held; otherwise the camera stays locked
      _p.set(((keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0)) * mv, 0, ((keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0)) * mv).applyQuaternion(_q);
      _p.y += ((keys.Space || keys.KeyE ? 1 : 0) - (keys.ShiftLeft || keys.ShiftRight || keys.KeyQ ? 1 : 0)) * mv;
      if (_p.lengthSq() > 1) _p.normalize();
      fc.v.lerp(_p.multiplyScalar(fc.spd), k);
      fc.p.addScaledVector(fc.v, dt); view.p.copy(fc.p);
      if (track && tpos(_p2)) { _m.lookAt(view.p, _p2, UP); view.q.slerp(_q.setFromRotationMatrix(_m), k); _e.setFromQuaternion(view.q, 'YXZ'); fc.yaw = fc.ty = _e.y; fc.pitch = fc.tp = _e.x; }
      else view.q.copy(_q);
      view.fov += (fc.fov - view.fov) * k;
    } else {
      if (!tpos(_p2)) { setMode('free'); return placeCam(dt, f, a); }
      oc.yaw += (oc.ty - oc.yaw) * k; oc.pitch += (oc.tp - oc.pitch) * k; oc.d += (oc.td - oc.d) * k;
      const cp = Math.cos(oc.pitch);
      view.p.set(Math.sin(oc.yaw) * cp, Math.sin(oc.pitch), Math.cos(oc.yaw) * cp).multiplyScalar(oc.d).add(_p2);
      _m.lookAt(view.p, _p2, UP); view.q.setFromRotationMatrix(_m);
      view.fov += (fc.fov - view.fov) * k;
    }
    gcam.matrixWorld.compose(view.p, view.q, ONE); gcam.matrixWorldInverse.copy(gcam.matrixWorld).invert();
    rc.fov = view.fov; rc.aspect = gcam.aspect; rc.near = gcam.near; rc.far = gcam.far; rc.zoom = gcam.zoom; rc.updateProjectionMatrix();
    gcam.projectionMatrix.copy(rc.projectionMatrix); gcam.projectionMatrixInverse.copy(rc.projectionMatrixInverse);
  }
  function replayFrame(dt) {
    if (busy) return;
    if (!paused() && performance.now() > pauseTry) { pauseTry = performance.now() + 1000; api.game.pause(); }
    const F = S.frames, t0 = F[0].t, t1 = F[F.length - 1].t;
    if (playing && !scrub) { pt += dt * speed; if (pt >= t1) { if (loop) pt = t0; else { pt = t1; playing = false; } } }
    pt = clamp(pt, t0, t1);
    let lo = 0, hi = F.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (F[m].t <= pt) lo = m; else hi = m - 1; }
    curF = lo;
    unInterp(); seek(lo);
    const nx = F[lo + 1], a = nx ? clamp((pt - F[lo].t) / (nx.t - F[lo].t), 0, 1) : 0;
    if (a > 0.001) interp(nx, a);
    S.scene.updateMatrixWorld();
    for (const t of S.LT) t.updateMatrixWorld();
    placeCam(dt, lo, a);
    const cf = F[lo].cf; if (cf !== undefined && gr.domElement.style.filter !== cf) gr.domElement.style.filter = cf;
    updUI(t0, t1);
  }

  // ---------- render hooks ----------
  api.three.onRender((r, sc, cam) => {   // (before each scene is drawn)
    try { if (cam && cam.isPerspectiveCamera) hook(r, sc, cam); } catch (err) { console.error('[havoc-replay]', err); }
  });
  function wrapRender(r) {   // while a saved file plays, draw its world instead of the game's
    r.__hcrW = true; const orig = r.render;
    r.render = function (s, c) { if (replay && S !== live && s === live.scene) s = S.scene; return orig.call(this, s, c); };
  }
  function tick() { const now = performance.now() / 1000, dt = Math.min(0.1, Math.max(0, now - lastNow)); lastNow = now; lastMain = now; return dt; }
  function hook(r, sc, cam) {
    if (!r.__hcrW) wrapRender(r);
    if (sc.__hcrLoaded) { if (replay && S.scene === sc) { gr = r; gcam = cam; replayFrame(tick()); } return; }
    if (sc !== live.scene) {
      if (replay || (live.scene && sc.children.length <= live.scene.children.length)) return;
      Object.assign(live, mkSess()); live.scene = sc; started = false;
    }
    gr = r; gcam = cam;
    const dt = tick();
    if (replay) { if (S === live) replayFrame(dt); return; }
    if (paused()) return;
    rt += dt;
    if (rt - lastS < 1 / HZ - 0.004) return;
    lastS = rt; sample();
    while (recMode === 'instant' && live.frames.length > 2 && rt - live.frames[0].t > instLen) fold();   // a manual recording keeps everything
    recUI();
    if (stamp % 300 === 0) sweep();
  }

  // ---------- enter / exit ----------
  function autoTarget() {   // the moving thing nearest the middle of the game camera's view (usually you)
    const F = S.frames, c = F[F.length - 1].c, cp = V().set(c[0], c[1], c[2]);
    const fwd = V().set(0, 0, -1).applyQuaternion(_q.set(c[3], c[4], c[5], c[6]));
    let best = null, bs = 1e9;
    for (const e of S.E.values()) {
      const o = e.o;
      if (!e.b || !o.parent || o.isLight || o.isCamera || o.isPoints || o.isInstancedMesh) continue;
      const pe = S.E.get(o.parent); if (pe && pe.b) continue;
      let mesh = false; o.traverse(x => { if (x.isMesh && !x.isInstancedMesh) mesh = true; }); if (!mesh) continue;
      o.getWorldPosition(_p).sub(cp);
      const along = _p.dot(fwd); if (along < 0.5 || along > 40) continue;
      const sc = Math.sqrt(Math.max(0, _p.lengthSq() - along * along)) + along * 0.15;
      if (sc < bs) { bs = sc; best = o; }
    }
    return best ? { o: best } : null;
  }
  const inGame = () => live.scene && gr && performance.now() / 1000 - lastMain < 3;
  function beginReplay() {   // pause the game, hide its HUD, show the panel
    if (!replay) { const r = menuOpen ? closeMenu(true) : false; liveFilter = gr.domElement.style.filter; weP = r || !paused(); if (!paused()) api.game.pause(); hud(true); recUI(); }
    replay = true; pauseTry = performance.now() + 1000;
    const F = S.frames; pt = F[0].t; playing = true; scrub = false;
    S.scene.updateMatrixWorld();
    const c = F[F.length - 1].c; view.p.set(c[0], c[1], c[2]); view.q.set(c[3], c[4], c[5], c[6]); view.fov = c[7];
    target = autoTarget(); track = false;
    setMode('game'); showBar(true);
  }
  function enter() {
    if (!inGame() || !started) return toast('Get into the game first - replay works while you are driving or walking around.');
    if (live.frames.length < 10) return toast('Not enough recorded yet - play for a few seconds first.');
    rt += 0.001; sample();                       // live state becomes the last frame, so exiting puts everything back
    S = live; cur = live.frames.length - 1;
    beginReplay();
  }
  function leaveSession() {   // undo whatever the current playback did to its world
    unInterp();
    if (S === live) { seek(S.frames.length - 1); live.scene.updateMatrixWorld(); for (const t of live.LT) t.updateMatrixWorld(); }
    else { S.cur = cur; if (S !== clip) disposeSess(S); S = live; }
  }
  function exit() {
    if (busy) return;
    leaveSession();
    replay = false; drag = null; releaseRmb();
    gcam.updateProjectionMatrix(); gcam.updateMatrixWorld();
    gr.domElement.style.filter = liveFilter;
    hud(false); showBar(false);
    if (weP) api.game.resume();
    lastS = rt; recUI();
  }
  const toggle = () => replay ? exit() : toggleMenu();

  // ---------- recorder: instant replay in the background, or a manual recording with no time limit ----------
  const fmt = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  function resetLive(mode) { const sc = live.scene; Object.assign(live, mkSess()); live.scene = sc; live.bytes = 0; started = false; lastS = -1; recMode = mode; }
  function startRec() {
    if (busy) return; if (!inGame()) return toast('Get into the game first.');
    resetLive('rec'); recStart = rt; closeMenu(); toast('Recording - press ` for the menu to stop it');
  }
  function cancelRec() {
    if (recMode === 'rec') { resetLive('instant'); toast('Recording thrown away'); }
    else if (clip) { disposeSess(clip); clip = null; toast('Clip thrown away'); }
    renderMenu(); recUI();
  }
  async function stopRec(thenView) {
    if (recMode !== 'rec' || busy) return;
    if (live.frames.length < 10) { toast('That recording is too short - play a bit longer.'); return; }
    busy = true; toast('Finishing the clip...'); renderMenu(); await new Promise(r => setTimeout(r, 30));
    let out;
    try {   // copy the recording into its own world (same as saving + opening a file), so the game can carry on
      rt += 0.001; sample(); S = live; cur = live.frames.length - 1;
      unInterp(); resetBase(); try { out = serialize(live); } finally { seek(live.frames.length - 1); }
    } catch (err) { console.error('[havoc-replay]', err); busy = false; toast('Could not finish the clip: ' + err.message); renderMenu(); return; }
    resetLive('instant');
    try { const sess = await parseReplay(out.buffer); if (clip) disposeSess(clip); clip = sess; }
    catch (err) { console.error('[havoc-replay]', err); busy = false; toast('Could not finish the clip: ' + err.message); renderMenu(); return; }
    busy = false; const F = clip.frames; toast('Clip ready (' + fmt(F[F.length - 1].t - F[0].t) + ')');
    renderMenu(); recUI();
    if (thenView) openSession(clip, 'Watching your clip');
  }
  function openViewer() {
    if (busy) return;
    if (recMode === 'rec') return stopRec(true);
    if (clip) return openSession(clip, 'Watching your clip');
    enter();
  }
  function toggleMenu() { menuOpen ? closeMenu() : openMenu(); }
  function openMenu() {
    if (replay || busy) return; if (!inGame()) return toast('Get into the game first.');
    menuPaused = !paused(); if (menuPaused) api.game.pause();
    const pz = $('pause'); if (pz) { pauseVis = pz.style.visibility; pz.style.visibility = 'hidden'; }
    menuOpen = true; renderMenu(); menuEl.style.display = 'block'; recUI();
  }
  function closeMenu(keepPaused) {   // returns true if the menu paused the game (the caller then owns resuming it)
    if (!menuOpen) return false;
    menuOpen = false; menuEl.style.display = 'none';
    const pz = $('pause'); if (pz) pz.style.visibility = pauseVis;
    const mp = menuPaused; menuPaused = false;
    if (mp && !keepPaused) api.game.resume();
    recUI(); return mp && !!keepPaused;
  }
  function renderMenu() {
    if (!menuEl) return;
    const rec = recMode === 'rec', F = live.frames, got = F.length > 1 ? F[F.length - 1].t - F[0].t : 0, mb = Math.round((live.bytes || 0) / 1e6);
    const cl = clip && clip.frames, clen = cl ? cl[cl.length - 1].t - cl[0].t : 0;
    menuEl.querySelector('.ms').textContent = busy ? 'Working...' : rec ? 'Recording ' + fmt(rt - recStart) + ' (about ' + mb + ' MB so far)'
      : clip ? 'Clip ready: ' + fmt(clen) + '. Instant replay is keeping the last ' + instLen + ' s too.' : 'Instant replay: keeping the last ' + instLen + ' s (' + Math.round(got) + ' s so far).';
    const show = (k, on, label) => { const b = menuEl.querySelector('[data-r=' + k + ']'); b.style.display = on ? '' : 'none'; if (label) b.firstChild.textContent = label; };
    show('start', !rec, clip ? 'Start a new recording' : 'Start recording');
    show('stop', rec, 'Stop recording');
    show('cancel', rec || !!clip, rec ? 'Cancel recording' : 'Throw away clip');
    show('view', true, rec ? 'Stop and open viewer' : clip ? 'Open viewer (your clip)' : 'Open viewer (instant replay)');
    show('len', true, 'Instant replay length: ' + (instLen < 60 ? instLen + ' s' : instLen / 60 + ' min'));
  }
  let recTick = 0;
  function recUI() {   // small REC readout while a recording runs
    if (!recEl) return; const n = performance.now(); if (n - recTick < 250 && recMode === 'rec' && !menuOpen) return; recTick = n;
    const on = recMode === 'rec' && !replay;
    recEl.style.display = on ? 'block' : 'none';
    if (on) recEl.innerHTML = '<b>&#9679;</b> REC ' + fmt(rt - recStart) + ' &middot; ' + Math.round((live.bytes || 0) / 1e6) + ' MB';
    if (menuOpen) renderMenu();
  }
  function menuAct(r) {
    if (r === 'start') startRec(); else if (r === 'stop') stopRec(false); else if (r === 'cancel') cancelRec(); else if (r === 'view') openViewer();
    else if (r === 'file') fileEl.click(); else if (r === 'close') closeMenu();
    else if (r === 'len') { instLen = LENS[(LENS.indexOf(instLen) + 1) % LENS.length] || 30; rcfg.len = instLen; rcfg.save(); renderMenu(); }
  }

  function setMode(m) {
    if (m === 'orbit' && !target) { toast('Click a car or person first to pick what to orbit'); return; }
    if (m === 'free') { fc.p.copy(view.p); _e.setFromQuaternion(view.q, 'YXZ'); fc.yaw = fc.ty = _e.y; fc.pitch = fc.tp = _e.x; fc.v.set(0, 0, 0); fc.fov = view.fov; }
    if (m === 'orbit') {
      tpos(_p2); _p.copy(view.p).sub(_p2); const L = Math.max(_p.length(), 1e-3);
      oc.d = oc.td = clamp(L, 2, 60); oc.yaw = oc.ty = Math.atan2(_p.x, _p.z); oc.pitch = oc.tp = Math.asin(clamp(_p.y / L, -1, 1)); fc.fov = view.fov;
    }
    mode = m; updButtons();
  }
  function pickAt(x, y) {
    const cv = gr.domElement, r = cv.getBoundingClientRect();
    const ray = new T.Raycaster(); ray.setFromCamera({ x: (x - r.left) / r.width * 2 - 1, y: -(y - r.top) / r.height * 2 + 1 }, gcam);
    ray.far = 600;
    const cand = [];   // only solid, visible meshes: not the sky, clouds, glows, particles or lines
    S.scene.traverseVisible(o => { if (!o.isMesh) return; const mt = Array.isArray(o.material) ? o.material[0] : o.material;
      if (mt && !(mt.side === T.BackSide || mt.depthWrite === false || mt.transparent && mt.opacity < 0.95)) cand.push(o); });
    const ce = console.error; let hits = [];
    console.error = () => {};   // some hidden game objects hold junk positions; three.js would complain while measuring them
    try { hits = ray.intersectObjects(cand, false); } finally { console.error = ce; }
    for (const h of hits) {
      const o = h.object;
      if (o.isInstancedMesh && h.instanceId != null) { const be = S.BE.get(o.instanceMatrix); target = be && be.b ? { o, i: h.instanceId } : { pt: h.point.clone() }; }
      else { let best = null; for (let a = o; a && a !== S.scene; a = a.parent) { const e = S.E.get(a); if (e && e.b) best = a; } target = best ? { o: best } : { pt: h.point.clone() }; }
      toast(target.pt ? 'Target: that spot' : 'Target locked - orbiting it'); if (mode !== 'free') setMode('orbit'); else updButtons();
      return;
    }
  }

  // ---------- save: full copy of the world at the first frame + every change, packed into one gzipped file ----------
  const SHID = { MeshStandardMaterial: 'physical', MeshPhysicalMaterial: 'physical', MeshBasicMaterial: 'basic', MeshLambertMaterial: 'lambert', MeshPhongMaterial: 'phong', MeshToonMaterial: 'toon', PointsMaterial: 'points', LineBasicMaterial: 'basic', MeshMatcapMaterial: 'matcap', SpriteMaterial: 'sprite' };
  const encU = v => Array.isArray(v) ? { a: v.map(encU) } : v && v.isVector4 ? { v4: v.toArray() } : v && v.isVector3 ? { v3: v.toArray() } : v && v.isVector2 ? { v2: v.toArray() } : v && v.isColor ? { c: v.toArray() } : v && (v.isMatrix4 || v.isMatrix3) ? { mx: v.toArray(), k: v.isMatrix4 ? 4 : 3 } : (typeof v === 'number' || typeof v === 'boolean') ? { n: v } : null;
  const decU = j => !j ? null : j.a ? j.a.map(decU) : j.v4 ? new T.Vector4().fromArray(j.v4) : j.v3 ? new T.Vector3().fromArray(j.v3) : j.v2 ? new T.Vector2().fromArray(j.v2) : j.c ? new T.Color().fromArray(j.c) : j.mx ? (j.k === 4 ? new T.Matrix4() : new T.Matrix3()).fromArray(j.mx) : j.n;
  function captureShader(m) {   // the game patches some shaders (voxel buildings); store the patched result
    const lib = T.ShaderLib[SHID[m.type]]; if (!lib) return null;
    const sh = { uniforms: T.UniformsUtils.clone(lib.uniforms), vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    try { m.onBeforeCompile(sh, gr); } catch (e) { return null; }
    const U = {}; for (const k in sh.uniforms) if (!(k in lib.uniforms)) U[k] = encU(sh.uniforms[k].value);
    return { vs: sh.vertexShader, fs: sh.fragmentShader, u: U, key: m.customProgramCacheKey ? String(m.customProgramCacheKey()) : '' };
  }
  // three.js r128 leaves an InstancedMesh's .type as 'Mesh', so go by the is* flags
  const kindOf = o => o.isInstancedMesh ? 'InstancedMesh' : o.isSkinnedMesh || o.isMesh ? 'Mesh' : o.isPoints ? 'Points' : o.isLineSegments ? 'LineSegments' : o.isLineLoop ? 'LineLoop' : o.isLine ? 'Line' : o.isSprite ? 'Sprite' : o.isLight ? o.type : o.isGroup ? 'Group' : 'Object3D';
  function grabEnv(tex) {   // copy the reflection map (a GPU texture) back to bytes so a file keeps its own lighting
    if (!tex || !gr || !tex.image || !tex.image.width) return null;
    const w = tex.image.width, h = tex.image.height, prev = gr.getRenderTarget();
    const rt = new T.WebGLRenderTarget(w, h, { minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false, depthBuffer: false, type: T.UnsignedByteType, format: T.RGBAFormat });
    const mat = new T.ShaderMaterial({ uniforms: { t: { value: tex } }, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D t; varying vec2 u; void main(){ gl_FragColor = texture2D(t, u); }' });
    const sc = new T.Scene(), q = new T.Mesh(new T.PlaneGeometry(2, 2), mat); q.frustumCulled = false; sc.add(q);
    const px = new Uint8Array(w * h * 4);
    try { gr.setRenderTarget(rt); gr.render(sc, new T.Camera()); gr.readRenderTargetPixels(rt, 0, 0, w, h, px); }
    catch (e) { console.warn('[havoc-replay] could not copy the reflection map', e); return null; }
    finally { gr.setRenderTarget(prev); rt.dispose(); mat.dispose(); q.geometry.dispose(); }
    return { w, h, enc: tex.encoding, map: tex.mapping, px };
  }
  function serialize(SS) {
    const J = { v: 1, objects: [], geometries: [], buffers: [], frames: [] };
    const blobs = [], oi = new Map(), gi = new Map(), mi = new Map(), bi = new Map(), matJ = [], meta = { textures: {}, images: {} }, objs = [];
    const blob = ta => { blobs.push(ta); return blobs.length - 1; };
    const addB = a => {
      if (bi.has(a)) return bi.get(a);
      const k = J.buffers.length; bi.set(a, k); const be = SS.BE.get(a);
      J.buffers.push({ d: blob(a.array), is: a.itemSize, nm: !!a.normalized, u: a.usage, inst: !!a.isInstancedBufferAttribute, mpa: a.meshPerAttribute || 1, lp: be ? !!be.lp : a.usage === 35048 });
      return k;
    };
    const addG = g => {
      if (!g || !g.attributes) return -1; if (gi.has(g)) return gi.get(g);
      const k = J.geometries.length; gi.set(g, k); const at = {}; J.geometries.push(null);
      for (const n in g.attributes) { const a = g.attributes[n]; if (a.array && !a.isInterleavedBufferAttribute) at[n] = addB(a); }
      const bs = g.boundingSphere, bb = g.boundingBox;   // the game sets its own culling bounds on tiles, trees and props
      J.geometries[k] = { at, ix: g.index ? addB(g.index) : -1, gr: g.groups.map(x => [x.start, x.count, x.materialIndex || 0]), dr: [g.drawRange.start, g.drawRange.count === Infinity ? -1 : g.drawRange.count],
        bs: bs ? [bs.center.x, bs.center.y, bs.center.z, bs.radius] : null, bb: bb && !bb.isEmpty() ? [...bb.min.toArray(), ...bb.max.toArray()] : null };
      return k;
    };
    const addM = m => {
      if (mi.has(m)) return mi.get(m);
      const k = matJ.length; mi.set(m, k); let j;
      try { j = m.toJSON(meta); } catch (e) { j = new T.MeshBasicMaterial({ color: 0x888888 }).toJSON(meta); }
      j.hcrX = {}; for (const key of Object.keys(m)) { const v = m[key]; if (key[0] !== '_' && key !== 'uuid' && key !== 'version' && key !== 'type' && (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string')) j.hcrX[key] = v; }
      if (m.onBeforeCompile && m.onBeforeCompile !== T.Material.prototype.onBeforeCompile) j.hcrShader = captureShader(m);
      matJ.push(j); return k;
    };
    const addO = (o, pIdx) => {
      const k = objs.length; oi.set(o, k); objs.push(o);
      const j = { ty: kindOf(o), nm: o.name, p: pIdx, s: Array.from(readS(o, new Float32Array(NS))), cs: o.castShadow, rs: o.receiveShadow, fc: o.frustumCulled, ro: o.renderOrder, mau: o.matrixAutoUpdate, ly: o.layers.mask };
      J.objects.push(j);
      if (!o.matrixAutoUpdate) j.mx = o.matrix.toArray();
      if (o.geometry && !o.isSprite) j.g = addG(o.geometry);
      if (o.material) j.m = Array.isArray(o.material) ? o.material.map(addM) : addM(o.material);
      if (o.isInstancedMesh) { j.im = addB(o.instanceMatrix); if (o.instanceColor) j.ic = addB(o.instanceColor); }
      if (o.isLight) {
        j.L = { c: o.color.getHex(), i: o.intensity, gc: o.groundColor ? o.groundColor.getHex() : null, d: o.distance, a: o.angle, pe: o.penumbra, de: o.decay };
        if (o.shadow) { const c = o.shadow.camera; j.L.sh = { b: o.shadow.bias, nb: o.shadow.normalBias, r: o.shadow.radius, ms: [o.shadow.mapSize.x, o.shadow.mapSize.y], c: [c.left, c.right, c.top, c.bottom, c.near, c.far, c.fov] }; }
      }
      for (const c of o.children) addO(c, k);
    };
    const idxO = o => {   // objects that are not in the world at the first frame get stored detached
      if (!oi.has(o)) { let r = o; while (r.parent && r.parent !== SS.scene) r = r.parent; if (!oi.has(r)) addO(r, r.parent === SS.scene ? -1 : -2); }
      return oi.has(o) ? oi.get(o) : -1;
    };
    for (const c of SS.scene.children.slice()) addO(c, -1);
    for (const f of SS.frames) for (const d of f.o) { idxO(d.e.o); if (d.p && d.p !== SS.scene) idxO(d.p); }
    for (let k = 0; k < objs.length; k++) { const o = objs[k]; if (o.isLight && o.target && o.target.isObject3D) J.objects[k].tg = idxO(o.target); }
    for (const f of SS.frames) {
      const n = f.o.length, I = new Int32Array(n * 4), F = new Float32Array(n * NS);
      f.o.forEach((d, k) => {
        I[k * 4] = oi.get(d.e.o); I[k * 4 + 1] = !d.p ? -1 : d.p === SS.scene ? -3 : idxO(d.p);
        I[k * 4 + 2] = d.g ? addG(d.g) : -1; I[k * 4 + 3] = d.mt && !Array.isArray(d.mt) ? addM(d.mt) : -1; F.set(d.s, k * NS);
      });
      const B = []; for (const d of f.b) { const k = bi.get(d.e.a); if (k !== undefined) B.push([k, blob(d.i), blob(d.d)]); }
      const MI = new Int32Array(f.m.length), MF = new Float32Array(f.m.length * NM);
      f.m.forEach((d, k) => { MI[k] = addM(d.e.m); MF.set(d.s, k * NM); });
      J.frames.push({ t: f.t, c: f.c, cf: f.cf || undefined, oi: blob(I), of: blob(F), b: B, mi: blob(MI), mf: blob(MF) });
    }
    const fg = SS.scene.fog, bgc = SS.scene.background;
    const env = grabEnv(SS.scene.environment);
    if (env) J.env = { w: env.w, h: env.h, enc: env.enc, map: env.map, d: blob(env.px) };
    J.scene = { fog: fg ? { exp: !!fg.isFogExp2, c: fg.color.getHex(), n: fg.near, f: fg.far, d: fg.density } : null, bg: bgc && bgc.isColor ? bgc.getHex() : null };
    J.materials = matJ; J.textures = Object.values(meta.textures); J.images = Object.values(meta.images);
    let total = 0; const offs = blobs.map(b => { const o = total; total += Math.ceil(b.byteLength / 8) * 8; return o; });
    J.blobs = blobs.map((b, k) => [offs[k], b.length, b.constructor.name]);
    const js = new TextEncoder().encode(JSON.stringify(J)), base = 16 + Math.ceil(js.length / 8) * 8;
    const out = new Uint8Array(base + total);
    out.set([72, 67, 82, 49]); new DataView(out.buffer).setUint32(4, js.length, true); out.set(js, 16);
    blobs.forEach((b, k) => out.set(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), base + offs[k]));
    return out;
  }
  async function saveReplay() {
    if (busy || !replay) return; busy = true;
    toast('Saving replay...'); await new Promise(r => setTimeout(r, 50));
    let out;
    try { unInterp(); const keep = cur; resetBase(); try { out = serialize(S); } finally { seek(keep); } }
    catch (err) { console.error('[havoc-replay]', err); toast('Save failed: ' + err.message); busy = false; return; }
    busy = false;
    let blob = new Blob([out]);
    if (window.CompressionStream) {   // compress in chunks so big saves show progress instead of looking frozen
      const cs = new CompressionStream('gzip'), w = cs.writable.getWriter(), res = new Response(cs.readable).blob(), CH = 1 << 22;
      for (let o = 0; o < out.length; o += CH) { await w.write(out.subarray(o, o + CH)); toast('Saving replay... ' + Math.round(Math.min(1, (o + CH) / out.length) * 100) + '%'); }
      await w.close(); blob = await res;
    }
    const d = new Date(), z = n => String(n).padStart(2, '0');
    const name = `havoc-replay-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.hcr`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
    toast('Saved ' + name + ' (' + (blob.size / 1e6).toFixed(1) + ' MB)');
  }

  // ---------- open a saved file: rebuild its world and play it instead of the game's ----------
  async function loadReplay(file) {
    if (busy) return;
    if (!inGame()) return toast('Get into the game first, then open the replay file.');
    busy = true; toast('Loading ' + file.name + '...');
    try { const sess = await parseReplay(await file.arrayBuffer()); busy = false; openSession(sess, 'Playing ' + file.name); }
    catch (err) { console.error('[havoc-replay]', err); busy = false; toast('Could not open replay: ' + err.message); }
  }
  function openSession(sess, msg) {
    if (replay) leaveSession();
    S = sess; cur = sess.cur != null ? sess.cur : -1;
    seek(sess.frames.length - 1);   // end state, so the auto target matches the last camera
    beginReplay(); toast(msg);
  }
  async function parseReplay(buf) {
    {
      const u = new Uint8Array(buf, 0, 4);
      if (u[0] === 0x1f && u[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      const dv = new DataView(buf);
      if (dv.getUint32(0, true) !== 0x31524348) throw new Error('not a Havoc Replay file');
      const jl = dv.getUint32(4, true), J = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 16, jl))), base = 16 + Math.ceil(jl / 8) * 8;
      const blob = k => { const [o, n, ty] = J.blobs[k]; return new window[ty](buf, base + o, n); };
      const L = new T.ObjectLoader();
      const images = await new Promise(res => {
        let im = null, fired = false; const fin = () => { if (!fired) { fired = true; res(im); } };
        im = L.parseImages(J.images, () => setTimeout(fin, 0));
        if (!J.images.some(i => typeof i.url === 'string')) fin();
        setTimeout(fin, 15000);
      });
      const matMap = L.parseMaterials(J.materials, L.parseTextures(J.textures, images));
      const fixU = v => Array.isArray(v) ? v.map(fixU) : v && typeof v === 'object' && !v.isTexture && !v.isVector2 && !v.isVector3 && !v.isVector4 && !v.isColor && !v.isMatrix3 && !v.isMatrix4 && 'x' in v ? ('w' in v ? new T.Vector4(v.x, v.y, v.z, v.w) : 'z' in v ? new T.Vector3(v.x, v.y, v.z) : new T.Vector2(v.x, v.y)) : v;
      const mats = J.materials.map(j => {
        const m = matMap[j.uuid] || new T.MeshBasicMaterial();
        if (j.hcrX) for (const k in j.hcrX) if (typeof m[k] === typeof j.hcrX[k]) m[k] = j.hcrX[k];
        for (const k in m) { const t = m[k]; if (t && t.isTexture && !t.image) m[k] = null; }
        if (m.uniforms) for (const k in m.uniforms) { const un = m.uniforms[k]; un.value = fixU(un.value); if (un.value && un.value.isTexture && !un.value.image) un.value = null; }
        const sh = j.hcrShader;
        if (sh) { const U = {}; for (const k in sh.u) U[k] = { value: decU(sh.u[k]) }; m.onBeforeCompile = s => { Object.assign(s.uniforms, U); s.vertexShader = sh.vs; s.fragmentShader = sh.fs; }; m.customProgramCacheKey = () => 'hcr-' + sh.key; }
        m.needsUpdate = true; return m;
      });
      const bufs = J.buffers.map(b => { const arr = blob(b.d); const A = b.inst ? new T.InstancedBufferAttribute(arr, b.is, b.nm, b.mpa) : new T.BufferAttribute(arr, b.is, b.nm); A.setUsage(b.u); A.__lp = b.lp; return A; });
      const geos = J.geometries.map(g => {
        const G = new T.BufferGeometry(); for (const n in g.at) G.setAttribute(n, bufs[g.at[n]]);
        if (g.ix >= 0) G.setIndex(bufs[g.ix]); for (const [s, c, i] of g.gr) G.addGroup(s, c, i);
        G.setDrawRange(g.dr[0], g.dr[1] < 0 ? Infinity : g.dr[1]);
        if (g.bs) G.boundingSphere = new T.Sphere(new T.Vector3(g.bs[0], g.bs[1], g.bs[2]), g.bs[3]);
        if (g.bb) G.boundingBox = new T.Box3(new T.Vector3(g.bb[0], g.bb[1], g.bb[2]), new T.Vector3(g.bb[3], g.bb[4], g.bb[5]));
        return G;
      });
      const LC = { DirectionalLight: T.DirectionalLight, PointLight: T.PointLight, SpotLight: T.SpotLight, HemisphereLight: T.HemisphereLight, AmbientLight: T.AmbientLight };
      const objs = J.objects.map(j => {
        const g = j.g >= 0 ? geos[j.g] : undefined, m = j.m == null ? undefined : Array.isArray(j.m) ? j.m.map(i => mats[i]) : mats[j.m];
        let o;
        if (j.ty === 'InstancedMesh') { o = new T.InstancedMesh(g, m, 1); o.instanceMatrix = bufs[j.im]; if (j.ic != null) o.instanceColor = bufs[j.ic]; }
        else if (j.ty === 'Mesh' || j.ty === 'SkinnedMesh') o = new T.Mesh(g, m);
        else if (j.ty === 'Points') o = new T.Points(g, m);
        else if (j.ty === 'LineSegments') o = new T.LineSegments(g, m);
        else if (j.ty === 'Line' || j.ty === 'LineLoop') o = new T[j.ty](g, m);
        else if (j.ty === 'Sprite') o = new T.Sprite(m);
        else if (LC[j.ty]) {
          o = new LC[j.ty](); const Lj = j.L; o.color.setHex(Lj.c); o.intensity = Lj.i;
          if (Lj.gc != null && o.groundColor) o.groundColor.setHex(Lj.gc);
          if ('distance' in o) o.distance = Lj.d; if ('angle' in o) o.angle = Lj.a; if ('penumbra' in o) o.penumbra = Lj.pe; if ('decay' in o) o.decay = Lj.de;
          if (Lj.sh && o.shadow) { const sh = Lj.sh, c = o.shadow.camera; o.shadow.bias = sh.b; o.shadow.normalBias = sh.nb || 0; o.shadow.radius = sh.r; o.shadow.mapSize.set(sh.ms[0], sh.ms[1]);
            if (c.isOrthographicCamera) { c.left = sh.c[0]; c.right = sh.c[1]; c.top = sh.c[2]; c.bottom = sh.c[3]; } else if (sh.c[6]) c.fov = sh.c[6];
            c.near = sh.c[4]; c.far = sh.c[5]; c.updateProjectionMatrix(); }
        }
        else if (j.ty === 'Group') o = new T.Group();
        else o = new T.Object3D();
        o.name = j.nm || ''; o.castShadow = j.cs; o.receiveShadow = j.rs; o.frustumCulled = j.fc; o.renderOrder = j.ro; o.layers.mask = j.ly; o.matrixAutoUpdate = j.mau !== false;
        applyO(o, Float32Array.from(j.s, v => v === null ? Infinity : v), null);   // JSON stores Infinity as null
        if (j.mx) o.matrix.fromArray(j.mx);
        return o;
      });
      const scene = new T.Scene(); scene.__hcrLoaded = true;
      scene.environment = live.scene.environment; scene.background = live.scene.background; scene.fog = live.scene.fog;
      if (J.scene) {   // fog and background as they were when it was recorded
        const f = J.scene.fog; scene.fog = !f ? null : f.exp ? new T.FogExp2(f.c, f.d) : new T.Fog(f.c, f.n, f.f);
        scene.background = J.scene.bg != null ? new T.Color(J.scene.bg) : (live.scene.background && !live.scene.background.isColor ? live.scene.background : null);
      }
      if (J.env) {   // the reflection lighting it was recorded with
        const e = J.env, t = new T.DataTexture(blob(e.d), e.w, e.h, T.RGBAFormat, T.UnsignedByteType, e.map, T.ClampToEdgeWrapping, T.ClampToEdgeWrapping, T.NearestFilter, T.NearestFilter);
        t.encoding = e.enc; t.generateMipmaps = false; t.flipY = false; t.needsUpdate = true; scene.environment = t; mats.envTex = t;
      }
      const sess = mkSess(); sess.scene = scene; sess.all = { objs, geos, mats };
      J.objects.forEach((j, k) => { if (j.p >= 0) objs[j.p].add(objs[k]); else if (j.p === -1) scene.add(objs[k]); });
      J.objects.forEach((j, k) => { if (j.tg != null && j.tg >= 0) { const t = objs[j.tg]; objs[k].target = t; if (!t.parent) sess.LT.add(t); } });
      const eO = o => { let e = sess.E.get(o); if (!e) { const s = readS(o, new Float32Array(NS)); e = { o, s, b: { s, p: o.parent, g: o.geometry, mt: o.material }, r: 1 }; sess.E.set(o, e); } return e; };
      const eB = a => { let e = sess.BE.get(a); if (!e) { e = { a, n: a.itemSize, b: a.array.slice(), r: 1, lp: a.__lp }; sess.BE.set(a, e); } return e; };
      const eM = m => { let e = sess.ME.get(m); if (!e) { e = { m, b: readM(m, new Float32Array(NM)), r: 1 }; sess.ME.set(m, e); } return e; };
      for (const f of J.frames) {
        const I = blob(f.oi), Fs = blob(f.of), o = [];
        for (let k = 0; k < I.length / 4; k++) {
          const ob = objs[I[k * 4]]; if (!ob) continue; const pi = I[k * 4 + 1];
          o.push({ e: eO(ob), s: Fs.subarray(k * NS, k * NS + NS), p: pi === -3 ? scene : pi >= 0 ? objs[pi] : null, g: I[k * 4 + 2] >= 0 ? geos[I[k * 4 + 2]] : undefined, mt: I[k * 4 + 3] >= 0 ? mats[I[k * 4 + 3]] : undefined });
        }
        const b = f.b.map(([k, ii, dd]) => ({ e: eB(bufs[k]), i: blob(ii), d: blob(dd) }));
        const MI = blob(f.mi), MF = blob(f.mf), m = [];
        for (let k = 0; k < MI.length; k++) m.push({ e: eM(mats[MI[k]]), s: MF.subarray(k * NM, k * NM + NM) });
        sess.frames.push({ t: f.t, c: f.c, cf: f.cf || '', o, b, m });
      }
      if (sess.frames.length < 2) throw new Error('file has no frames');
      return sess;
    }
  }
  function disposeSess(s) {
    if (!s.all) return; const tex = new Set();
    for (const g of s.all.geos) g.dispose();
    for (const m of s.all.mats) { for (const k in m) if (m[k] && m[k].isTexture) tex.add(m[k]); m.dispose(); }
    for (const t of tex) t.dispose();
    if (s.all.mats.envTex) s.all.mats.envTex.dispose();
    s.all = null;
  }

  // ---------- input (only swallowed while the replay is open) ----------
  let drag = null, rmb = false;
  const onCanvas = e => replay && gr && e.target === gr.domElement;
  const cursor = () => { if (gr) gr.domElement.style.cursor = replay && (rmb || uiHidden) ? 'none' : ''; };
  function releaseRmb() { if (!rmb) return; rmb = false; fc.v.set(0, 0, 0); cursor(); }
  addEventListener('pointerdown', e => {
    if (!onCanvas(e)) return; e.stopImmediatePropagation(); e.preventDefault();
    drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, btn: e.button };
    if (e.button === 2) { if (mode === 'game') setMode('free'); rmb = true; cursor(); }
  }, true);
  addEventListener('pointermove', e => {
    if (!replay || !drag) return; e.stopImmediatePropagation();
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.moved && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 5) drag.moved = true;
    if (!drag.moved) return;
    if (mode === 'free' && drag.btn === 2) { fc.ty -= dx * 0.004; fc.tp = clamp(fc.tp - dy * 0.004, -1.5, 1.5); if (track) { track = false; updButtons(); } }
    else if (mode === 'orbit') { oc.ty -= dx * 0.006; oc.tp = clamp(oc.tp + dy * 0.005, -1.2, 1.45); }
  }, true);
  addEventListener('pointerup', e => {
    if (!replay || !drag) return; e.stopImmediatePropagation();
    if (drag.btn === 2) releaseRmb();
    else if (!drag.moved && e.target === gr.domElement) pickAt(e.clientX, e.clientY);
    drag = null;
  }, true);
  addEventListener('contextmenu', e => { if (replay) e.preventDefault(); }, true);
  addEventListener('wheel', e => {
    if (!onCanvas(e)) return; e.stopImmediatePropagation(); e.preventDefault();
    if (mode === 'orbit') oc.td = clamp(oc.td * Math.exp(e.deltaY * 0.0012), 1.5, 150);
    else if (mode === 'free' && rmb) { fc.spd = clamp(fc.spd * Math.exp(-e.deltaY * 0.0015), 1, 300); toast('Fly speed ' + fc.spd.toFixed(1)); }
    else if (mode === 'free') fc.fov = clamp(fc.fov * Math.exp(e.deltaY * 0.0008), 10, 110);
  }, { capture: true, passive: false });
  const typing = t => !!t && (t.tagName === 'TEXTAREA' || t.isContentEditable || (t.tagName === 'INPUT' && /^(text|search|email|url|tel|password|number)$/i.test(t.type || 'text')));
  addEventListener('keydown', e => {
    if (typing(e.target)) return;   // typing in chat or another mod's search box
    if (e.code === 'Backquote') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) { if (e.shiftKey) fileEl.click(); else toggle(); } return; }
    if (menuOpen) {
      e.preventDefault(); e.stopImmediatePropagation(); if (e.repeat) return;
      if (e.code === 'Escape') closeMenu(); else if (e.code === 'KeyR') menuAct(recMode === 'rec' ? 'stop' : 'start');
      else if (e.code === 'KeyX') menuAct('cancel'); else if (e.code === 'KeyV') menuAct('view'); else if (e.code === 'KeyO') menuAct('file');
      return;
    }
    if (!replay) return;
    e.preventDefault(); e.stopImmediatePropagation(); keys[e.code] = true;
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') return step(e.code === 'ArrowLeft' ? -1 : 1, e.shiftKey);
    if (e.repeat) return;
    switch (e.code) {
      case 'Escape': exit(); break;
      case 'Space': if (!rmb) act('play'); break;   // while flying, Space is "up"
      case 'Digit1': setMode('game'); break;
      case 'Digit2': setMode('free'); break;
      case 'Digit3': setMode('orbit'); break;
      case 'KeyH': act('hide'); break;
      case 'KeyL': act('loop'); break;
      case 'KeyT': act('track'); break;
      case 'BracketLeft': speed = SPEEDS[Math.max(0, SPEEDS.indexOf(speed) - 1)]; updButtons(); break;
      case 'BracketRight': speed = SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(speed) + 1)]; updButtons(); break;
      case 'Minus': fc.spd = Math.max(1, fc.spd / 1.5); toast('Fly speed ' + fc.spd.toFixed(1)); break;
      case 'Equal': fc.spd = Math.min(200, fc.spd * 1.5); toast('Fly speed ' + fc.spd.toFixed(1)); break;
      case 'Home': pt = S.frames[0].t; break;
    }
  }, true);
  addEventListener('keyup', e => { keys[e.code] = false; }, true);
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; releaseRmb(); drag = null; });
  function step(dir, big) {
    playing = false;
    if (big) pt += dir; else pt = S.frames[clamp(curF + dir, 0, S.frames.length - 1)].t;
    updButtons();
  }
  function act(a) {
    if (a === 'play') { playing = !playing; if (playing && pt >= S.frames[S.frames.length - 1].t) pt = S.frames[0].t; }
    else if (a === 'back') step(-1); else if (a === 'fwd') step(1);
    else if (a === 'speed') speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    else if (a === 'loop') loop = !loop;
    else if (a === 'track') { if (!target) return toast('Click a car or person first to pick a target'); track = !track; if (track && mode !== 'free') setMode('free'); }
    else if (a === 'hide') { uiHidden = !uiHidden; showBar(true); }
    else if (a === 'save') saveReplay();
    else if (a === 'open') fileEl.click();
    else if (a === 'exit') exit();
    updButtons();
  }

  // ---------- UI ----------
  const ui = document.createElement('div'); ui.id = 'hcr';
  ui.innerHTML = `<style>
#hcr{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font:12px/1.35 system-ui,sans-serif;color:#eee}
#hcr .bar{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);width:min(1040px,96vw);box-sizing:border-box;background:rgba(12,12,16,.84);border:1px solid #333;border-radius:10px;padding:8px 10px;pointer-events:auto;display:none}
#hcr .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
#hcr button{background:#2a2a33;color:#eee;border:1px solid #474752;border-radius:6px;padding:4px 9px;font:inherit;cursor:pointer}
#hcr button:hover{border-color:#888}#hcr button.on{background:#d22f3c;border-color:#d22f3c}
#hcr input[type=range]{flex:1;min-width:160px;accent-color:#d22f3c}
#hcr .t{font-variant-numeric:tabular-nums;min-width:92px;text-align:right}
#hcr .help{opacity:.6;margin-top:6px;font-size:11px}
#hcr .menu{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:330px;box-sizing:border-box;background:rgba(12,12,16,.93);border:1px solid #3a3a44;border-radius:12px;padding:14px;pointer-events:auto;display:none}
#hcr .menu .mt{font-weight:600;font-size:15px}#hcr .menu .ms{opacity:.75;margin:4px 0 12px;min-height:16px}
#hcr .menu .mb{display:flex;flex-direction:column;gap:6px}#hcr .menu button{display:flex;justify-content:space-between;align-items:center;padding:7px 10px;text-align:left}
#hcr .menu button[data-r=start]{background:#d22f3c;border-color:#d22f3c}#hcr kbd{opacity:.55;font:11px monospace;margin-left:10px}
#hcr .rec{position:absolute;left:12px;top:12px;background:rgba(12,12,16,.75);padding:4px 9px;border-radius:7px;display:none;font-variant-numeric:tabular-nums}#hcr .rec b{color:#ff4250}
#hcr .toast{position:absolute;left:50%;top:18px;transform:translateX(-50%);background:rgba(12,12,16,.88);padding:7px 12px;border-radius:8px;opacity:0;transition:opacity .3s;white-space:nowrap}
</style><div class="toast"></div><div class="rec"></div><div class="menu"><div class="mt">Havoc Replay</div><div class="ms"></div><div class="mb">
<button data-r="start">Start recording<kbd>R</kbd></button><button data-r="stop">Stop recording<kbd>R</kbd></button><button data-r="cancel">Cancel<kbd>X</kbd></button>
<button data-r="view">Open viewer<kbd>V</kbd></button><button data-r="file">Open a saved file<kbd>O</kbd></button><button data-r="len">Instant replay length</button><button data-r="close">Close<kbd>Esc</kbd></button></div></div><input type="file" accept=".hcr" hidden><div class="bar"><div class="row">
<button data-a="play" title="Space">Pause</button><button data-a="back" title="Left arrow">&lt;</button><button data-a="fwd" title="Right arrow">&gt;</button>
<input type="range" min="0" max="1000" value="0"><span class="t"></span>
<button data-a="speed" title="[ and ]">1x</button><button data-a="loop" title="L">Loop</button></div>
<div class="row" style="margin-top:6px"><button data-m="game">1 Game cam</button><button data-m="free">2 Free cam</button><button data-m="orbit">3 Orbit</button><button data-a="track" title="T">Track target</button>
<span style="flex:1"></span><button data-a="save" title="Download this replay as a .hcr file">Save</button><button data-a="open" title="Open a .hcr file (Shift+\`)">Open</button><button data-a="hide">H Hide UI</button><button data-a="exit">Esc Exit</button></div>
<div class="help">Free cam: hold right mouse to fly - mouse looks, WASD move, Space up, Shift down, wheel = fly speed. Let go and the camera locks (wheel = zoom). Orbit: drag to rotate, wheel = distance. Left-click a car or person to target it. Space play/pause, arrows step a frame (Shift = 1 s), [ ] playback speed.</div></div>`;
  document.body.appendChild(ui);
  const menuEl = ui.querySelector('.menu'), recEl = ui.querySelector('.rec');
  const bar = ui.querySelector('.bar'), seekEl = ui.querySelector('input[type=range]'), tEl = ui.querySelector('.t'), toastEl = ui.querySelector('.toast'), fileEl = ui.querySelector('input[type=file]');
  fileEl.addEventListener('change', () => { const f = fileEl.files[0]; fileEl.value = ''; if (f) loadReplay(f); });
  ui.addEventListener('mousedown', e => { if (e.target.tagName === 'BUTTON') e.preventDefault(); });
  ui.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.r) menuAct(b.dataset.r); else if (b.dataset.m) setMode(b.dataset.m); else act(b.dataset.a); });
  seekEl.addEventListener('input', () => { scrub = true; const F = S.frames, t0 = F[0].t, t1 = F[F.length - 1].t; pt = t0 + seekEl.value / 1000 * (t1 - t0); });
  seekEl.addEventListener('change', () => { scrub = false; seekEl.blur(); });
  let toastT = 0;
  function toast(msg) { toastEl.textContent = msg; toastEl.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => { toastEl.style.opacity = 0; }, 3000); }
  function updButtons() {
    for (const b of ui.querySelectorAll('[data-m]')) b.classList.toggle('on', b.dataset.m === mode);
    ui.querySelector('[data-a=play]').textContent = playing ? 'Pause' : 'Play';
    ui.querySelector('[data-a=speed]').textContent = speed + 'x';
    ui.querySelector('[data-a=loop]').classList.toggle('on', loop);
    ui.querySelector('[data-a=track]').classList.toggle('on', track);
  }
  let lastUI = 0;
  function updUI(t0, t1) {
    const n = performance.now(); if (n - lastUI < 50) return; lastUI = n;
    if (!scrub) seekEl.value = Math.round((pt - t0) / Math.max(1e-6, t1 - t0) * 1000);
    tEl.textContent = (S !== live ? 'File ' : '') + (pt - t0).toFixed(1) + ' / ' + (t1 - t0).toFixed(1) + ' s';
    if (playing !== (ui.querySelector('[data-a=play]').textContent === 'Pause')) updButtons();
  }
  function showBar(on) {
    bar.style.display = on && !uiHidden ? 'block' : 'none';
    cursor();
    if (!on) uiHidden = false;
  }
  let hiddenEls = [];
  function hud(on) {   // hide every page element except the 3D canvas while the replay is open
    if (on) {
      for (let n = gr.domElement; n && n.parentElement; n = n.parentElement)
        for (const s of n.parentElement.children)
          if (s !== n && s !== ui && !/^(SCRIPT|STYLE|LINK|HEAD)$/.test(s.tagName)) { hiddenEls.push([s, s.style.visibility, s.style.opacity]); s.style.visibility = 'hidden'; s.style.opacity = '0'; }
    } else { for (const [s, v, o] of hiddenEls) { s.style.visibility = v; s.style.opacity = o; } hiddenEls = []; }
  }

  window.__hcr = { v: 5, toggle, open: () => fileEl.click(), load: loadReplay, stats: () => ({ mode: recMode, clip: !!clip, menu: menuOpen, MB: Math.round((live.bytes || 0) / 1e6), frames: live.frames.length, seconds: live.frames.length ? +(live.frames[live.frames.length - 1].t - live.frames[0].t).toFixed(1) : 0, objects: live.E.size, buffers: live.BE.size, materials: live.ME.size, replay, file: S !== live }) };
  updButtons();
  api.register({ id: 'havoc-replay', name: 'Havoc Replay', short: 'Replay', version: '2.5', menu: () => { if (replay) exit(); else if (!menuOpen) openMenu(); },
    overlay: ['#hcr .menu', '#hcr .bar'], icon: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4',
    keys: [['Backquote', 'replay menu'], ['Shift+`', 'open a replay file']] });
  toast('Havoc Replay ready - instant replay is keeping the last ' + instLen + ' s. Press ` for the menu.');
});
