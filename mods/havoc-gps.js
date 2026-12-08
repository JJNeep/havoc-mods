// Havoc GPS: sat-nav for Havoc City's real Perth map. Runs on the Havoc Mod API (api.js).
// Press / in game to search for a suburb, street, shop or landmark, or right-click the big map (M) to drop a pin.
// The route follows the real roads (one-way streets included) and shows on the minimap, the big map and the road itself,
// with turn-by-turn directions and street names. It also routes you to job and mission markers on its own.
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
  const V = 3;
  if (window.__hgps) { if (window.__hgps.v === V) window.__hgps.open(); else alert('An older Havoc GPS is still running on this page. Refresh the page, then load it again.'); return; }
  const T = window.THREE;
  const TAU = Math.PI * 2, wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const COL = '#c06bff';
  const cfg = api.store('hgps.cfg', { line: true, arrow: false, voice: false, follow: true });
  const saveCfg = () => cfg.save();

  // =====================================================================
  //  MAP DATA: read from the game page itself (the roads Perth is built from), decoded off the main thread
  // =====================================================================
  let M = null, loadP = null, loadErr = null;
  function extract() {
    let src = null;
    const K = 'const PERTH_OSM = ', K2 = K + '{';   // (built up, so this mod's own text never matches)
    for (const s of document.scripts) { if (s.src) continue; const t = s.textContent; if (t.length > 1e5 && t.indexOf(K2) >= 0) { src = t; break; } }
    if (!src) throw new Error("this page doesn't have the Perth map data");
    const a = src.indexOf(K2);
    let json = src.slice(a + K.length, src.indexOf('\n', a)).trim(); if (json.endsWith(';')) json = json.slice(0, -1);
    const bm = /PERTH_OSM\.bin\s*=\s*"([^"]*)"/.exec(src);
    const line = name => { const m = new RegExp('^const ' + name + ' = .*$', 'm').exec(src); if (!m) throw new Error(name + ' not found'); return m[0]; };
    const fn = name => {   // a whole function's source, by matching its braces (strings and comments skipped)
      const i = src.indexOf('function ' + name + '('); if (i < 0) throw new Error(name + ' not found');
      let depth = 0, q = null;
      for (let k = src.indexOf('{', i); k < src.length; k++) {
        const c = src[k];
        if (q) { if (c === '\\') k++; else if (c === q) q = null; continue; }
        if (c === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); if (k < 0) break; continue; }   // a comment can hold an apostrophe
        if (c === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k + 2) + 1; if (k <= 0) break; continue; }
        if (c === '"' || c === "'" || c === '`') q = c; else if (c === '{') depth++; else if (c === '}' && --depth === 0) return src.slice(i, k + 1);
      }
      throw new Error(name + ' is cut off');
    };
    return { json, bin: bm ? bm[1] : null, code: [line('INF_L'), line('INF_D'), fn('inflateRaw'), fn('perthOSMData')].join('\n') };
  }
  // runs in a worker (stringified), or on the page if workers aren't allowed: no outside references
  function build(inp) {
    const P = JSON.parse(inp.json); if (inp.bin) P.bin = inp.bin;
    const cl = (v, a, b) => v < a ? a : v > b ? b : v;
    // v2unpack: the game's own unpacker for its newer map sections (terrain, house types...), which routing doesn't need
    const D = new Function('PERTH_OSM', 'OSM_BT', 'clamp', 'v2Unpack', inp.code + '\nreturn perthOSMData();')(P, 256, cl, () => { });
    const nn = D.nn, ne = D.ne, nx = D.nx, nz = D.nz, ea = D.ea, eb = D.eb, ef = D.ef, en = D.en;
    const len = new Float32Array(ne), adjStart = new Int32Array(nn + 1);
    for (let i = 0; i < ne; i++) { len[i] = Math.hypot(nx[eb[i]] - nx[ea[i]], nz[eb[i]] - nz[ea[i]]); adjStart[ea[i] + 1]++; adjStart[eb[i] + 1]++; }
    for (let i = 0; i < nn; i++) adjStart[i + 1] += adjStart[i];
    const adj = new Int32Array(ne * 2), fill = adjStart.slice(0, nn);
    for (let i = 0; i < ne; i++) { adj[fill[ea[i]]++] = i; adj[fill[eb[i]]++] = i; }
    // the roads by 64 m cell, for finding the nearest one quickly
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (let i = 0; i < nn; i++) { if (nx[i] < x0) x0 = nx[i]; if (nx[i] > x1) x1 = nx[i]; if (nz[i] < z0) z0 = nz[i]; if (nz[i] > z1) z1 = nz[i]; }
    const C = 64, GX = Math.ceil((x1 - x0) / C) + 1, GZ = Math.ceil((z1 - z0) / C) + 1, start = new Int32Array(GX * GZ + 1);
    const cells = (i, f) => { const ax = nx[ea[i]], az = nz[ea[i]], bx = nx[eb[i]], bz = nz[eb[i]];
      const i0 = Math.floor((Math.min(ax, bx) - x0) / C), i1 = Math.floor((Math.max(ax, bx) - x0) / C), j0 = Math.floor((Math.min(az, bz) - z0) / C), j1 = Math.floor((Math.max(az, bz) - z0) / C);
      for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) f(j * GX + k); };
    for (let i = 0; i < ne; i++) cells(i, k => start[k + 1]++);
    for (let k = 0; k < GX * GZ; k++) start[k + 1] += start[k];
    const list = new Int32Array(start[GX * GZ]), gf = start.slice(0, GX * GZ);
    for (let i = 0; i < ne; i++) cells(i, k => { list[gf[k]++] = i; });
    // streets by name
    const NN = D.names.length, nameStart = new Int32Array(NN + 1);
    for (let i = 0; i < ne; i++) nameStart[en[i] + 1]++;
    for (let k = 0; k < NN; k++) nameStart[k + 1] += nameStart[k];
    const nameEdges = new Int32Array(ne), nf = nameStart.slice(0, NN);
    for (let i = 0; i < ne; i++) nameEdges[nf[en[i]]++] = i;
    const B = D.B, tall = [];
    for (const t of P.tall || []) { const i = t[0], o = i * 4; if (B && o + 3 < B.bx.length) tall.push({ n: t[1], x: (B.bx[o] + B.bx[o + 2]) / 2, z: (B.bx[o + 1] + B.bx[o + 3]) / 2 }); }
    return {
      nn, ne, nx, nz, ea, eb, ef, en, len, adjStart, adj, names: D.names, nameStart, nameEdges,
      grid: { x0, z0, C, GX, GZ, start, list },
      places: (P.places || []).map(p => ({ n: p[0], x: p[1], z: p[2], t: p[3] })), tall,
      poi: (D.poi || []).map(p => ({ k: p.k, n: p.n || '', x: p.x, z: p.z }))
    };
  }
  const WORKER = 'onmessage = e => { let out; try { out = build(e.data); } catch (err) { out = { err: String(err && err.message || err) }; } postMessage(out); };\n' + build.toString();
  function load() {
    if (loadP) return loadP;
    loadP = new Promise((res, rej) => {
      let inp; try { inp = extract(); } catch (e) { rej(e); return; }
      const done = d => d && !d.err ? res(d) : rej(new Error(d ? d.err : 'no data'));
      const here = () => setTimeout(() => { try { done(build(inp)); } catch (e) { rej(e); } }, 0);
      let w = null; try { w = new Worker(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }))); } catch (e) { w = null; }
      if (!w) return here();
      let over = false;
      w.onmessage = e => { if (over) return; over = true; w.terminate(); done(e.data); };
      w.onerror = e => { e.preventDefault(); if (over) return; over = true; w.terminate(); here(); };
      w.postMessage(inp);
    }).then(d => { M = d; prepSearch(); return d; }, e => { loadErr = e; console.warn('[havoc-gps]', e); throw e; });
    return loadP;
  }

  // =====================================================================
  //  ROUTING: A* over the real roads. Cars keep to one-way streets and like bigger roads; walking goes either way.
  // =====================================================================
  const FAST = [1, 0.92, 0.84, 0.8, 0.72, 0.62];   // cost per metre by road class (street ... freeway)
  const isOne = e => (M.ef[e] & 8) !== 0, cls = e => M.ef[e] & 7;
  const can = (e, from, foot) => foot || !isOne(e) || M.ea[e] === from;   // a one-way street only leads away from its start
  let stamp = null, stampN = 0;
  // the nearest road to a point: { e, t (0 at a, 1 at b), x, z, d }. h: heading, to keep to the right side of a divided road
  function nearest(x, z, o = {}) {
    const G = M.grid, { nx, nz, ea, eb, len } = M; if (!stamp) stamp = new Int32Array(M.ne);
    let best = null, bs = 1e18;
    for (let R = 48; R <= 6000; R *= 2) {
      stampN++;
      const i0 = clamp(Math.floor((x - R - G.x0) / G.C), 0, G.GX - 1), i1 = clamp(Math.floor((x + R - G.x0) / G.C), 0, G.GX - 1);
      const j0 = clamp(Math.floor((z - R - G.z0) / G.C), 0, G.GZ - 1), j1 = clamp(Math.floor((z + R - G.z0) / G.C), 0, G.GZ - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * G.GX + i;
        for (let q = G.start[k]; q < G.start[k + 1]; q++) {
          const e = G.list[q]; if (stamp[e] === stampN) continue; stamp[e] = stampN;
          const c = cls(e); if (o.noFwy && c >= 5) continue; if (o.street != null && M.en[e] !== o.street) continue;
          const ax = nx[ea[e]], az = nz[ea[e]], dx = nx[eb[e]] - ax, dz = nz[eb[e]] - az, L = len[e] || 1e-6;
          const t = clamp(((x - ax) * dx + (z - az) * dz) / (L * L), 0, 1), px = ax + dx * t, pz = az + dz * t;
          let s = (px - x) ** 2 + (pz - z) ** 2;
          if (o.h != null && isOne(e) && Math.cos(Math.atan2(dx, dz) - o.h) < -0.2) s += 900;   // the other carriageway
          if (s < bs) { bs = s; best = { e, t, x: px, z: pz, d: Math.hypot(px - x, pz - z) }; }
        }
      }
      if (best && best.d < R) break;
    }
    return best;
  }
  // every road within reach of a destination (the nearest first), so a pin next to a divided road doesn't need a U-turn
  function goals(x, z, foot) {
    const one = nearest(x, z, { noFwy: true }); if (!one) return [];
    const out = [one], G = M.grid, { nx, nz, ea, eb, len } = M, Rr = Math.max(30, one.d + 12); stampN++;
    stamp[one.e] = stampN;
    const i0 = clamp(Math.floor((x - Rr - G.x0) / G.C), 0, G.GX - 1), i1 = clamp(Math.floor((x + Rr - G.x0) / G.C), 0, G.GX - 1), j0 = clamp(Math.floor((z - Rr - G.z0) / G.C), 0, G.GZ - 1), j1 = clamp(Math.floor((z + Rr - G.z0) / G.C), 0, G.GZ - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * G.GX + i; for (let q = G.start[k]; q < G.start[k + 1]; q++) {
      const e = G.list[q]; if (stamp[e] === stampN) continue; stamp[e] = stampN; if (cls(e) >= 5) continue;
      const ax = nx[ea[e]], az = nz[ea[e]], dx = nx[eb[e]] - ax, dz = nz[eb[e]] - az, L = len[e] || 1e-6, t = clamp(((x - ax) * dx + (z - az) * dz) / (L * L), 0, 1), px = ax + dx * t, pz = az + dz * t, d = Math.hypot(px - x, pz - z);
      if (d <= Rr) out.push({ e, t, x: px, z: pz, d }); } }
    out.sort((a, b) => a.d - b.d); return out.slice(0, 16);
  }
  let gBuf = null, viaBuf = null;
  function astar(st, GL, foot, wrongWay, h) {
    const { nn, nx, nz, ea, eb, len, adjStart, adj } = M;
    if (!gBuf) { gBuf = new Float64Array(nn); viaBuf = new Int32Array(nn); }
    const g = gBuf, via = viaBuf; g.fill(Infinity); via.fill(-1);
    const gl = GL[0], reach = GL.reduce((m, q) => Math.max(m, Math.hypot(q.x - gl.x, q.z - gl.z)), 0);
    const kmin = foot ? 1 : FAST[5], tx = gl.x, tz = gl.z, hd = n => Math.max(0, Math.hypot(nx[n] - tx, nz[n] - tz) - reach) * kmin;
    const cost = e => len[e] * (foot ? 1 : FAST[cls(e)]);
    const hk = [], hv = [];
    const push = (k, v) => { let i = hk.length; hk.push(k); hv.push(v); while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = k; hv[i] = v; };
    const pop = () => { const v = hv[0], lk = hk.pop(), lv = hv.pop(), n = hk.length; if (n) { let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i, mk = lk; if (l < n && hk[l] < mk) { m = l; mk = hk[l]; } if (r < n && hk[r] < mk) m = r; if (m === i) break; hk[i] = hk[m]; hv[i] = hv[m]; i = m; } hk[i] = lk; hv[i] = lv; } return v; };
    // from the start point to either end of its road (turning round costs a bit)
    const se = st.e, sa = ea[se], sb = eb[se], back = dir => { if (h == null) return 0; const ha = Math.atan2(nx[sb] - nx[sa], nz[sb] - nz[sa]) + (dir < 0 ? Math.PI : 0); return Math.abs(wrap(h - ha)) > 2 ? 60 : 0; };
    const first = (n, c) => { if (c < g[n]) { g[n] = c; via[n] = -2; push(c + hd(n), n); } };
    const wf = (e, from) => can(e, from, foot) ? 1 : wrongWay ? 4 : 0;
    let f = wf(se, sa); if (f) first(sb, (1 - st.t) * cost(se) * f + back(1));
    f = wf(se, sb); if (f) first(sa, st.t * cost(se) * f + back(-1));
    // and the last bit, from an end of a goal road to its point (a little extra the further that is from the destination)
    const endC = new Map(), endG = new Map(), offPen = q => (q.d - gl.d) * 1.5;
    const endAt = (n, c, q) => { if (c < (endC.has(n) ? endC.get(n) : Infinity)) { endC.set(n, c); endG.set(n, q); } };
    let best = Infinity, bestEnd = -1, bestG = gl;
    for (const q of GL) {
      const fa = wf(q.e, ea[q.e]), fb = wf(q.e, eb[q.e]);
      if (fa) endAt(ea[q.e], q.t * cost(q.e) * fa + offPen(q), q);
      if (fb) endAt(eb[q.e], (1 - q.t) * cost(q.e) * fb + offPen(q), q);
      if (se === q.e) { const fw = q.t >= st.t, ff = wf(se, fw ? sa : sb); if (ff) { const c = Math.abs(q.t - st.t) * cost(se) * ff + offPen(q); if (c < best) { best = c; bestEnd = -3; bestG = q; } } }
    }
    while (hk.length) {
      const fk = hk[0], u = pop(); if (fk >= best) break;
      const gu = g[u]; if (fk - hd(u) > gu + 1e-6) continue;
      if (endC.has(u) && gu + endC.get(u) < best) { best = gu + endC.get(u); bestEnd = u; bestG = endG.get(u); }
      for (let k = adjStart[u]; k < adjStart[u + 1]; k++) {
        const e = adj[k], v = ea[e] === u ? eb[e] : ea[e];
        if (foot && cls(e) >= 5) continue;   // no walking on the freeway
        const w = wf(e, u); if (!w) continue;
        const ng = gu + cost(e) * w; if (ng < g[v]) { g[v] = ng; via[v] = e; push(ng + hd(v), v); }
      }
    }
    if (bestEnd === -1) return null;
    const gl2 = bestG, ge = gl2.e, pts = [st.x, st.z], segE = [], nodes = [-1];
    if (bestEnd === -3) segE.push(se);
    else {
      const ns = [], es = []; let n = bestEnd;
      for (let guard = 0; guard < 200000; guard++) { ns.push(n); const e = via[n]; if (e === -2) break; es.push(e); n = ea[e] === n ? eb[e] : ea[e]; }
      ns.reverse(); es.reverse();
      segE.push(se); for (const n2 of ns) { pts.push(nx[n2], nz[n2]); nodes.push(n2); } for (const e of es) segE.push(e); segE.push(ge);
    }
    pts.push(gl2.x, gl2.z); nodes.push(-1);
    // drop points sitting on top of each other (a start or goal right at a corner)
    const P2 = [pts[0], pts[1]], S2 = [], N2 = [nodes[0]];
    for (let i = 1; i < nodes.length; i++) {
      const x = pts[i * 2], z = pts[i * 2 + 1], L = P2.length;
      if (Math.hypot(x - P2[L - 2], z - P2[L - 1]) < 0.5) { if (nodes[i] >= 0) N2[N2.length - 1] = nodes[i]; if (i === nodes.length - 1) S2[S2.length - 1] = S2.length ? S2[S2.length - 1] : segE[i - 1]; continue; }
      P2.push(x, z); S2.push(segE[i - 1]); N2.push(nodes[i]);
    }
    if (P2.length < 4) { P2.push(gl2.x + 0.01, gl2.z); S2.push(ge); N2.push(-1); }
    return { pts: P2, segE: S2, nodes: N2, cost: best };
  }

  // turn-by-turn: a step wherever the route turns at a junction or changes road
  const fmtD = m => m >= 1000 ? (m < 9950 ? (m / 1000).toFixed(1) : Math.round(m / 1000)) + ' km' : (m < 100 ? Math.max(5, Math.round(m / 5) * 5) : Math.round(m / 10) * 10) + ' m';
  const sayD = m => m >= 1000 ? (m < 9950 ? (m / 1000).toFixed(1).replace(/\.0$/, '') : Math.round(m / 1000)) + ' kilometres' : (m < 100 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50) + ' metres';
  function makeRoute(raw, dest, foot) {
    const { pts, segE, nodes } = raw, n = pts.length / 2, cum = new Float32Array(n);
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
    const total = cum[n - 1];
    const at = s => { s = clamp(s, 0, total); let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; } const L = cum[hi] - cum[lo] || 1, t = (s - cum[lo]) / L; return [pts[lo * 2] + (pts[hi * 2] - pts[lo * 2]) * t, pts[lo * 2 + 1] + (pts[hi * 2 + 1] - pts[lo * 2 + 1]) * t]; };
    const head = (s0, s1) => { const [ax, az] = at(s0), [bx, bz] = at(s1); return Math.atan2(bx - ax, bz - az); };
    const name = e => M.names[M.en[e]] || '';
    const raw2 = [];
    for (let i = 1; i < n - 1; i++) {
      const eIn = segE[i - 1], eOut = segE[i]; if (eIn === eOut || nodes[i] < 0) continue;
      const nd = nodes[i], deg = M.adjStart[nd + 1] - M.adjStart[nd], same = M.en[eIn] === M.en[eOut];
      if (deg < 3 && same) continue;
      const s = cum[i], turn = -wrap(head(s, s + 18) - head(s - 18, s)) * 180 / Math.PI;   // + is a right turn
      raw2.push({ s, turn, eIn, eOut, deg, same });
    }
    // turns close together are one move (across a divided road, through a small roundabout)
    const merged = [];
    for (const r of raw2) { const p = merged[merged.length - 1]; if (p && r.s - p.s < 22) { p.turn += r.turn; p.eOut = r.eOut; p.same = M.en[p.eIn] === M.en[r.eOut]; p.s2 = r.s; continue; } merged.push(Object.assign({}, r)); }
    const steps = [];
    for (const r of merged) {
      const a = Math.abs(r.turn), side = r.turn > 0 ? 'right' : 'left', nm = name(r.eOut), onto = nm ? ' onto ' + nm : '';
      const cIn = cls(r.eIn), cOut = cls(r.eOut);
      let type, text;
      if (!foot && cOut >= 5 && cIn < 5) { type = a < 25 ? 'straight' : 'slight'; text = 'Merge onto ' + (nm || 'the freeway'); }
      else if (!foot && cIn >= 5 && cOut < 5) { type = 'slight'; text = 'Take the exit' + onto; }
      else if (r.same && a < 40) continue;   // just following the road round
      else if (a < 20) { if (!nm || r.same) continue; type = 'straight'; text = 'Continue' + onto; }
      else if (a < 45) { type = 'slight'; text = 'Keep ' + side + onto; }
      else if (a < 150) { type = 'turn'; text = r.same && nm ? 'Turn ' + side + ' to stay on ' + nm : 'Turn ' + side + onto; }
      else if (a < 168) { type = 'sharp'; text = 'Sharp ' + side + onto; }
      else { type = 'uturn'; text = 'Make a U-turn'; }
      steps.push({ s: r.s2 || r.s, turn: type === 'straight' ? 0 : r.turn, type, text, road: nm, said: 0 });
    }
    while (steps.length && total - steps[steps.length - 1].s < 25) steps.pop();   // a turn right at the end is part of arriving
    steps.push({ s: total, turn: 0, type: 'arrive', text: 'Arrive at ' + dest.name, road: dest.name, said: 0 });
    return { pts, segE, nodes, cum, n, total, steps, dest, foot, at, made: performance.now() };
  }

  // =====================================================================
  //  STATE
  // =====================================================================
  const ME = { x: 0, z: 0, h: null, camH: 0, mode: 'car', ok: false, t: 0, spd: 0, isOSM: false, noStroke: 0, mapFrames: 0 };
  let R = null;            // the active route
  let dest = null;         // { x, z, name, kind: 'user' | 'obj' }
  let prog = { i: 0, s: 0, off: 0, offT: 0 }, lastRoute = 0, arrivedT = 0, objKey = '';
  function setDest(d, quiet) {
    dest = d; R = null; prog = { i: 0, s: 0, off: 0, offT: 0 }; arrivedT = 0;
    if (!d) { updWorld(); hud(); return; }
    if (!M) { toast('Loading the map…'); load().then(() => setDest(dest, quiet), e => toast("GPS can't read this game's map: " + e.message, 5000)); return; }
    reroute(true, quiet);
  }
  function clearRoute(msg) { dest = null; R = null; updWorld(); hud(); if (msg) toast(msg); renderPanel(); bigMapRedraw(); }
  function reroute(first, quiet) {
    if (!dest || !M) return; lastRoute = performance.now();
    const foot = ME.mode === 'foot', h = foot ? null : ME.h;
    const st = nearest(ME.x, ME.z, { h, noFwy: foot }), gl = goals(dest.x, dest.z, foot);
    if (!st || !gl.length) { toast('No roads near there'); return; }
    let raw = astar(st, gl, foot, false, h) || (!foot && astar(st, gl, false, true, h));
    if (!raw) { toast("Couldn't find a way there"); return; }
    R = makeRoute(raw, dest, foot); prog = { i: 0, s: 0, off: 0, offT: 0 }; track(true);
    buildRibbon(); hud(); bigMapRedraw();
    if (first && !quiet) { toast((dest.kind === 'obj' ? 'GPS: to the marker, ' : 'GPS: ' + dest.name + ', ') + fmtD(R.total)); say('Route set. ' + nextStepText(true)); }
    else if (!first) say('Rerouting. ' + nextStepText(true));
  }
  function backwards() {   // driving along the route the wrong way (just started facing away, or turned round)
    if (!R || R.foot || ME.mode !== 'car' || ME.h == null || prog.off > 25) return false;
    const [ax, az] = R.at(prog.s - 4), [bx, bz] = R.at(prog.s + 6); return Math.abs(wrap(ME.h - Math.atan2(bx - ax, bz - az))) > 2.2;
  }
  function nextStepText(withDist) {
    if (backwards()) return 'Make a U-turn.';
    if (!R) return ''; const st = R.steps.find(q => q.s > prog.s + 2) || R.steps[R.steps.length - 1];
    const d = st.s - prog.s; return (withDist && d > 60 ? 'In ' + sayD(d) + ', ' + st.text.charAt(0).toLowerCase() + st.text.slice(1) : st.text) + '.';
  }
  // where we are along the route
  function track(full) {
    if (!R) return;
    const { pts, n, cum } = R; let bi = prog.i, bd = 1e18, bt = 0;
    const i0 = full ? 0 : Math.max(0, prog.i - 3), i1 = full ? n - 2 : Math.min(n - 2, prog.i + 60);
    for (let i = i0; i <= i1; i++) {
      const ax = pts[i * 2], az = pts[i * 2 + 1], dx = pts[i * 2 + 2] - ax, dz = pts[i * 2 + 3] - az, L2 = dx * dx + dz * dz || 1e-9;
      const t = clamp(((ME.x - ax) * dx + (ME.z - az) * dz) / L2, 0, 1), d = (ax + dx * t - ME.x) ** 2 + (az + dz * t - ME.z) ** 2;
      if (d < bd) { bd = d; bi = i; bt = t; }
    }
    if (!full && bd > 150 * 150) return track(true);
    prog.i = bi; prog.s = cum[bi] + (cum[bi + 1] - cum[bi]) * bt; prog.off = Math.sqrt(bd);
  }

  // =====================================================================
  //  MINIMAP and BIG MAP: the game draws them on 2D canvases; we watch for the world-to-map transform it sets,
  //  then draw the route on top of the map picture and under its markers
  // =====================================================================
  function tap(cv, onMap, onEnd) {
    const g = cv.getContext('2d'); if (!g || g.__hgps) return g; g.__hgps = 1;
    const st = g.setTransform; let phase = 0, X = null;
    g.setTransform = function (a, b, c, d, e, f) {
      if (arguments.length === 6) {
        const id = a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0;
        if (!id && phase === 0) { phase = 1; X = [a, b, c, d, e, f]; st.apply(this, arguments); try { onMap(this, X); } catch (err) { console.error('[havoc-gps]', err); } return; }
        if (id && phase === 1) { phase = 2; try { onEnd(this, X); } catch (err) { console.error('[havoc-gps]', err); } return st.apply(this, arguments); }
        if (id && phase === 2) phase = 0;
      }
      return st.apply(this, arguments);
    };
    return g;
  }
  const mm = document.getElementById('minimap'), bmCv = document.getElementById('bmCv');
  let mmPhase = false, rotSeen = false;
  if (mm) {
    const g = tap(mm, (g, X) => { mmPhase = true; ME.sawStrokeNow = false; }, (g, X) => { mmPhase = false; onMinimap(g, X); });
    // the legacy maps draw their roads as one path; the real map draws pictures
    const sk = g.stroke; g.stroke = function (p) { if (mmPhase && p) ME.sawStrokeNow = true; return sk.apply(this, arguments); };
    // the player's arrow: rotated by their heading, coloured by what they're in
    const rt = g.rotate; g.rotate = function (a) { if (!mmPhase) { ME.h = ME.camH - a; rotSeen = true; } return rt.apply(this, arguments); };
    const pd = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'fillStyle');
    if (pd && pd.set) Object.defineProperty(g, 'fillStyle', { configurable: true, get() { return pd.get.call(this); }, set(v) {
      if (rotSeen && typeof v === 'string') { rotSeen = false; const c = v.toLowerCase(); ME.mode = c === '#ffffff' || c === '#fff' ? 'foot' : c === '#7fd3ff' ? 'plane' : 'car'; }
      pd.set.call(this, v); } });
  }
  let BMX = null;
  if (bmCv) tap(bmCv, (g, X) => { }, (g, X) => { BMX = X; onBigMap(g, X); });

  let lastT = 0, mmPath = null, mmPathKey = '';
  function onMinimap(g, X) {
    const [a, b, c, d, e, f] = X, s = Math.hypot(a, c), half = g.canvas.width / 2, det = a * d - b * c;
    if (!det) return;
    const now = performance.now() / 1000, dt = clamp(now - lastT, 0, 0.25); lastT = now;
    const px = ((half - e) * d - c * (half - f)) / det, pz = (a * (half - f) - b * (half - e)) / det;
    if (ME.ok && dt > 0) { const v = Math.hypot(px - ME.x, pz - ME.z) / dt; if (v < 400) ME.spd += (v - ME.spd) * Math.min(1, dt * 2); }
    ME.x = px; ME.z = pz; ME.camH = Math.atan2(c, -a); ME.ok = true; ME.s = s;
    ME.mapFrames++; ME.noStroke = ME.sawStrokeNow ? 0 : ME.noStroke + 1;
    const osm = ME.noStroke > 10;   // the real map draws pictures; the others draw their roads as one path (a new game can switch)
    if (osm !== ME.isOSM) { ME.isOSM = osm; if (!osm && dest) clearRoute('GPS: this map has no real roads, so it only works on the real Perth map'); renderPanel(); }
    mmFrame = true;
    if (!ME.isOSM) return;
    if (!M && !loadP && ME.mapFrames > 90) load().catch(() => { });   // get the roads ready a few seconds in
    step(dt);
    if (!R) return;
    // the rest of the route, as a line on the map
    const key = R.made + ':' + prog.i;
    if (key !== mmPathKey) {
      mmPathKey = key; mmPath = new Path2D(); const [sx, sz] = R.at(prog.s); mmPath.moveTo(sx, sz);
      for (let i = prog.i + 1; i < R.n; i++) mmPath.lineTo(R.pts[i * 2], R.pts[i * 2 + 1]);
    }
    const k = g.canvas.width / 176;
    g.save(); g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = 'rgba(12,14,19,.8)'; g.lineWidth = 7 * k / s; g.stroke(mmPath);
    g.strokeStyle = COL; g.lineWidth = 4 * k / s; g.stroke(mmPath);
    g.restore();
    // the destination, pinned to the edge when it's off the map
    g.setTransform(1, 0, 0, 1, 0, 0);
    let sx = a * dest.x + c * dest.z + e, sy = b * dest.x + d * dest.z + f; const ex = sx - half, ey = sy - half, el = Math.hypot(ex, ey), edge = 10 * k;
    if (el > half - edge) { sx = half + ex / el * (half - edge); sy = half + ey / el * (half - edge); }
    flag(g, sx, sy, 7 * k);
  }
  function flag(g, x, y, k) {
    g.save(); g.fillStyle = COL; g.strokeStyle = '#0c0e13'; g.lineWidth = Math.max(1.5, k * 0.3);
    g.beginPath(); g.arc(x, y, k, 0, TAU); g.fill(); g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, k * 0.38, 0, TAU); g.fill(); g.restore();
  }
  function onBigMap(g, X) {
    if (!R || !ME.isOSM) return;
    const [s, , , , tx, ty] = X, u = g.canvas.width / Math.max(1, g.canvas.getBoundingClientRect().width || g.canvas.width);
    const p = new Path2D(), [sx, sz] = R.at(prog.s); p.moveTo(sx, sz);
    for (let i = prog.i + 1; i < R.n; i++) p.lineTo(R.pts[i * 2], R.pts[i * 2 + 1]);
    g.save(); g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = 'rgba(12,14,19,.85)'; g.lineWidth = 9 * u / s; g.stroke(p);
    g.strokeStyle = COL; g.lineWidth = 5.5 * u / s; g.stroke(p);
    g.restore();
    g.setTransform(1, 0, 0, 1, 0, 0);
    flag(g, dest.x * s + tx, dest.z * s + ty, 9 * u);
  }
  function bigMapRedraw() { const b = document.getElementById('bigmap'); if (b && !b.hidden) window.dispatchEvent(new Event('resize')); }
  // right-click the big map: drop a pin there
  if (bmCv) {
    const host = document.getElementById('bigmap') || bmCv.parentNode;
    host.addEventListener('pointerdown', e => { if (e.button === 2 && e.target === bmCv) { e.stopPropagation(); e.preventDefault(); } }, true);
    host.addEventListener('pointerup', e => { if (e.button === 2 && e.target === bmCv) { e.stopPropagation(); } }, true);
    host.addEventListener('contextmenu', e => {
      if (e.target !== bmCv) return; e.preventDefault(); e.stopPropagation();
      if (!BMX) return; if (!ME.isOSM) { toast('GPS only works on the real Perth map'); return; }
      const r = bmCv.getBoundingClientRect(), px = (e.clientX - r.left) * bmCv.width / r.width, py = (e.clientY - r.top) * bmCv.height / r.height;
      const [s, , , , tx, ty] = BMX, x = (px - tx) / s, z = (py - ty) / s;
      const go = () => { const nr = nearest(x, z, { noFwy: true }); const nm = nr ? M.names[M.en[nr.e]] : ''; setDest({ x, z, name: nm ? nm + (suburb(x, z) ? ', ' + suburb(x, z) : '') : 'Pin' + (suburb(x, z) ? ' in ' + suburb(x, z) : ''), kind: 'user' }); };
      if (M) go(); else { toast('Loading the map…'); load().then(go, err => toast("GPS can't read this game's map: " + err.message, 5000)); }
    }, true);
    const hint = document.createElement('div'); hint.id = 'hgpsHint'; hint.textContent = 'Right-click: set GPS · / search';
    host.appendChild(hint);
  }

  // =====================================================================
  //  EACH FRAME
  // =====================================================================
  let beamRef = null, scene = null, cam = null, mmFrame = false;
  function findBeam() {   // the game's own marker beam (jobs with GPS set, mission objectives)
    if (!scene) return null;
    if (beamRef && beamRef.parent === scene) return beamRef;
    beamRef = null;
    for (const o of scene.children) { const m = o.material; if (o.isMesh && o !== W.beam && o.renderOrder === 5 && !o.frustumCulled && m && m.blending === T.AdditiveBlending && m.side === T.DoubleSide && m.depthWrite === false && o.geometry && /Cylinder/.test(o.geometry.type)) { beamRef = o; break; } }
    return beamRef;
  }
  function step(dt) {
    // follow the game's markers when you haven't picked somewhere yourself
    const bm = findBeam();
    if (cfg.follow && bm && M && (!dest || dest.kind === 'obj')) {
      if (bm.visible) {
        const key = Math.round(bm.position.x / 25) + ',' + Math.round(bm.position.z / 25), far = Math.hypot(bm.position.x - ME.x, bm.position.z - ME.z) > 60;
        if ((!dest || key !== objKey || (!R && far)) && (!dest || performance.now() - lastRoute > 1500)) { objKey = key; setDest({ x: bm.position.x, z: bm.position.z, name: 'the marker', kind: 'obj' }, !!dest); }
      } else if (dest && dest.kind === 'obj' && Math.hypot(dest.x - ME.x, dest.z - ME.z) > 90) { objKey = ''; clearRoute(); }
    } else if (dest && dest.kind === 'obj' && (!cfg.follow || !bm)) { objKey = ''; clearRoute(); }
    if (!R) { if (arrivedT && performance.now() - arrivedT > 4000) { arrivedT = 0; hud(); } return; }
    if (ME.mode !== 'plane') {
      track(false);
      const lim = R.foot ? 22 : 30;
      if (prog.off > lim) prog.offT += dt; else prog.offT = 0;
      const wantFoot = ME.mode === 'foot';
      if ((prog.offT > 1.0 || wantFoot !== R.foot) && performance.now() - lastRoute > 1500) { reroute(false); return; }
    }
    const left = ME.mode === 'plane' ? Math.hypot(dest.x - ME.x, dest.z - ME.z) : R.total - prog.s;
    if (left < (R.foot ? 12 : 22) && (ME.mode === 'plane' || prog.off < 40)) {
      say('You have arrived.'); const nm = dest.name; arrivedT = performance.now();
      if (dest.kind === 'obj') { R = null; updWorld(); hud(); } else clearRoute();
      toastNav('Arrived' + (nm && nm !== 'the marker' ? ': ' + nm : '')); return;
    }
    // voice prompts
    const bw = backwards(); if (bw && !R.uSaid) { R.uSaid = 1; say('Make a U-turn.'); } else if (!bw && R.uSaid && prog.s > 30) R.uSaid = 0;
    if (cfg.voice && ME.mode !== 'plane' && !bw) {
      const st = R.steps.find(q => q.s > prog.s + 2);
      if (st) { const d = st.s - prog.s, v = Math.max(ME.spd, R.foot ? 1.5 : 8), early = clamp(v * 9, 80, 450), now = clamp(v * 2.2, 18, 70);
        if (st.said < 1 && d < early && d > now * 1.6 && st.type !== 'arrive') { st.said = 1; say('In ' + sayD(d) + ', ' + st.text.charAt(0).toLowerCase() + st.text.slice(1) + '.'); }
        else if (st.said < 2 && d < now) { st.said = 2; if (st.type !== 'arrive') say(st.text + '.'); } }
    }
    hud();
  }
  // the 3D bits: a line along the road and a beam over the destination
  const W = { ribbon: null, beam: null, tex: null };
  function attach(sc) {
    scene = sc; beamRef = null;
    if (W.ribbon) sc.add(W.ribbon); if (W.beam) sc.add(W.beam);
  }
  function chevrons() {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 64, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.18, 'rgba(255,255,255,.42)'); gr.addColorStop(0.82, 'rgba(255,255,255,.42)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(32, 8); g.lineTo(58, 34); g.lineTo(46, 34); g.lineTo(32, 20); g.lineTo(18, 34); g.lineTo(6, 34); g.closePath(); g.fill();
    const t = new T.CanvasTexture(c); t.wrapS = T.ClampToEdgeWrapping; t.wrapT = T.RepeatWrapping; t.anisotropy = 4; return t;
  }
  function buildRibbon() {
    if (W.ribbon) { W.ribbon.geometry.dispose(); }
    if (!R || !T) return updWorld();
    const { pts, n, cum } = R, hw = 0.75, Y = 0.2, pos = new Float32Array((n - 1) * 18), uv = new Float32Array((n - 1) * 12);
    const L = [], Rr = [];
    for (let i = 0; i < n; i++) {
      const pi = Math.max(0, i - 1), ni = Math.min(n - 1, i + 1);
      let dx0 = pts[i * 2] - pts[pi * 2], dz0 = pts[i * 2 + 1] - pts[pi * 2 + 1], dx1 = pts[ni * 2] - pts[i * 2], dz1 = pts[ni * 2 + 1] - pts[i * 2 + 1];
      let l0 = Math.hypot(dx0, dz0), l1 = Math.hypot(dx1, dz1); if (!l0) { dx0 = dx1; dz0 = dz1; l0 = l1; } if (!l1) { dx1 = dx0; dz1 = dz0; l1 = l0; }
      const n0x = -dz0 / l0, n0z = dx0 / l0, n1x = -dz1 / l1, n1z = dx1 / l1; let mx = n0x + n1x, mz = n0z + n1z; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
      const k = Math.min(2.5, 1 / Math.max(0.4, mx * n1x + mz * n1z));
      L.push(pts[i * 2] + mx * hw * k, pts[i * 2 + 1] + mz * hw * k); Rr.push(pts[i * 2] - mx * hw * k, pts[i * 2 + 1] - mz * hw * k);
    }
    for (let i = 0; i < n - 1; i++) {   // stored from the far end back, so the part still to drive is always the first N (replays keep that)
      const v0 = cum[i] / 4, v1 = cum[i + 1] / 4, slot = n - 2 - i, o = slot * 18, q = slot * 12, j = i + 1;
      const P = [L[i * 2], L[i * 2 + 1], v0, 0, Rr[i * 2], Rr[i * 2 + 1], v0, 1, L[j * 2], L[j * 2 + 1], v1, 0, Rr[i * 2], Rr[i * 2 + 1], v0, 1, Rr[j * 2], Rr[j * 2 + 1], v1, 1, L[j * 2], L[j * 2 + 1], v1, 0];
      for (let k = 0; k < 6; k++) { pos[o + k * 3] = P[k * 4]; pos[o + k * 3 + 1] = Y; pos[o + k * 3 + 2] = P[k * 4 + 1]; uv[q + k * 2] = P[k * 4 + 3]; uv[q + k * 2 + 1] = P[k * 4 + 2]; }
    }
    const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('uv', new T.BufferAttribute(uv, 2)); geo.computeBoundingSphere();
    if (!W.ribbon) {
      W.tex = chevrons();
      const mat = new T.MeshBasicMaterial({ color: COL, map: W.tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: T.DoubleSide });
      mat.toneMapped = false;
      W.ribbon = new T.Mesh(geo, mat); W.ribbon.name = 'hgps-route'; W.ribbon.renderOrder = 3; W.ribbon.frustumCulled = false;
      if (scene) scene.add(W.ribbon);
    } else W.ribbon.geometry = geo;
    updWorld();
  }
  function updWorld() {
    if (W.ribbon) { W.ribbon.visible = !!(R && cfg.line && ME.isOSM); if (R) W.ribbon.geometry.setDrawRange(0, Math.max(0, (R.n - 1 - prog.i) * 6)); }
    if (!W.beam && T && dest && dest.kind === 'user') {
      const g = new T.CylinderGeometry(1, 1, 1, 14, 1, true); g.translate(0, 0.5, 0);
      const m = new T.MeshBasicMaterial({ color: COL, transparent: true, opacity: 0.2, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
      W.beam = new T.Mesh(g, m); W.beam.name = 'hgps-beam'; W.beam.renderOrder = 5; W.beam.frustumCulled = false; W.beam.visible = false; if (scene) scene.add(W.beam);
    }
    if (W.beam) W.beam.visible = !!(dest && dest.kind === 'user' && ME.isOSM);
  }
  function worldFrame() {
    if (W.ribbon && R) { W.ribbon.geometry.setDrawRange(0, Math.max(0, (R.n - 1 - prog.i) * 6)); W.tex.offset.y = -(performance.now() / 1000 * 0.9 % 1); }
    if (W.beam && W.beam.visible) {
      const d = Math.hypot(dest.x - ME.x, dest.z - ME.z), w = clamp(d / 220, 1.2, 14);
      W.beam.position.set(dest.x, 0, dest.z); W.beam.scale.set(w, 260 + d * 0.06, w); W.beam.material.opacity = d < 45 ? 0 : 0.16 + Math.sin(performance.now() / 333) * 0.04;
    }
    // the floating arrow: towards a point a little way down the route
    if (cfg.arrow && R && cam && ui.arrow && !(bmEl && !bmEl.hidden)) {
      const s = ME.mode === 'plane' ? R.total : Math.min(R.total, prog.s + clamp(ME.spd * 1.5, 25, 60)), [tx, tz] = ME.mode === 'plane' ? [dest.x, dest.z] : R.at(s);
      const e = cam.matrixWorld.elements, yaw = Math.atan2(-e[8], -e[10]), rel = wrap(Math.atan2(tx - ME.x, tz - ME.z) - yaw);
      ui.arrow.style.transform = `translateX(-50%) perspective(420px) rotateX(56deg) rotateZ(${(-rel).toFixed(3)}rad)`;
      ui.arrow.hidden = false;
    } else if (ui.arrow) ui.arrow.hidden = true;
  }
  api.three.onRender(function (r, sc, c) {   // (before each scene is drawn)
    try { if (mmFrame && c && c.isPerspectiveCamera) { mmFrame = false; if (scene !== this) attach(this); cam = c; worldFrame(); } } catch (err) { console.error('[havoc-gps]', err); }
  });

  // =====================================================================
  //  VOICE
  // =====================================================================
  let voice = null;
  function say(t) {
    if (!cfg.voice || !window.speechSynthesis || !t) return;
    try {
      if (!voice) { const vs = speechSynthesis.getVoices(); voice = vs.find(v => /en[-_]AU/i.test(v.lang)) || vs.find(v => /en[-_]GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null; }
      const u = new SpeechSynthesisUtterance(t); if (voice) u.voice = voice; u.rate = 1.05; speechSynthesis.cancel(); speechSynthesis.speak(u);
    } catch (e) { }
  }

  // =====================================================================
  //  SEARCH
  // =====================================================================
  const KINDS = { bakery: ['Bakery'], bank: ['Bank', 'atm'], bikes: ['Bike shop', 'bicycle', 'bikes'], burger: ['Burgers', 'burger', 'fast food'], cafe: ['Café', 'cafe', 'coffee'], cardealer: ['Car dealer', 'cars', 'car yard'],
    cinema: ['Cinema', 'movies'], clothes: ['Clothes shop', 'clothing', 'clothes'], deli: ['Deli', 'convenience', 'corner shop'], electronics: ['Electronics'], firestation: ['Fire station', 'fire'], fish: ['Fish & chips', 'fish and chips', 'chippy'],
    fuel: ['Petrol station', 'petrol', 'fuel', 'servo', 'gas station'], gate: ['Airport gate', 'gate'], gym: ['Gym'], hospital: ['Hospital'], hotel: ['Hotel'], hunt: ['Hunting shop', 'hunting', 'guns'], icecream: ['Ice cream', 'gelato'],
    jewel: ['Jeweller', 'jewellery', 'jewelry'], mech: ['Mechanic', 'garage', 'car repair'], museum: ['Museum'], pharmacy: ['Pharmacy', 'chemist'], pizza: ['Pizza'], police: ['Police station', 'police', 'cops'], pub: ['Pub', 'bar', 'tavern'],
    restaurant: ['Restaurant', 'food'], school: ['School'], sight: ['Sight', 'landmark', 'memorial'], stadium: ['Stadium', 'oval'], stand: ['Airport stand', 'stand'], station: ['Station', 'train', 'bus station'], supermarket: ['Supermarket', 'groceries', 'woolies', 'coles'],
    takeaway: ['Takeaway'], terminal: ['Airport terminal', 'airport', 'terminal'] };
  const kindName = k => (KINDS[k] && KINDS[k][0]) || (k.charAt(0).toUpperCase() + k.slice(1));
  const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’'`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  const ABBR = { st: 'street', rd: 'road', ave: 'avenue', av: 'avenue', hwy: 'highway', tce: 'terrace', pde: 'parade', dr: 'drive', cres: 'crescent', cr: 'crescent', pl: 'place', ct: 'court', fwy: 'freeway', mt: 'mount', blvd: 'boulevard', ln: 'lane', cl: 'close', sq: 'square' };
  let IDX = [];
  function prepSearch() {
    IDX = [];
    for (const p of M.places) IDX.push({ n: p.n, k: p.t === 'city' ? 'City' : 'Suburb', x: p.x, z: p.z, pri: 0 });
    for (const b of M.tall) IDX.push({ n: b.n, k: 'Building', x: b.x, z: b.z, pri: 1 });
    for (const p of M.poi) if (p.n) IDX.push({ n: p.n, k: kindName(p.k), x: p.x, z: p.z, pri: 1 });
    for (let i = 1; i < M.names.length; i++) if (M.names[i] && M.nameStart[i + 1] > M.nameStart[i]) IDX.push({ n: M.names[i], k: 'Street', street: i, pri: 2 });
    for (const it of IDX) it.l = norm(it.n);
  }
  const suburbs = () => M.places.filter(p => p.t !== 'neighbourhood');
  function suburb(x, z) { if (!M) return ''; let b = null, bd = 1e18; for (const p of suburbs()) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = p; } } return b ? b.n : ''; }
  function scoreOf(l, q) {
    if (l === q) return 0; if (l.startsWith(q)) return 1; if ((' ' + l).includes(' ' + q)) return 2;
    const ws = q.split(' '), lw = ' ' + l; if (ws.length > 1 && ws.every(w => lw.includes(' ' + w))) return 3;
    if (q.length >= 3 && l.includes(q)) return 4; return -1;
  }
  function search(qs) {
    const q = norm(qs); if (!q) return [];
    let vars = [''];
    for (const w of q.split(' ')) { const alt = ABBR[w] ? [w, ABBR[w]] : [w]; const nv = []; for (const v of vars) for (const a of alt) nv.push(v ? v + ' ' + a : a); vars = nv.slice(0, 16); }
    const out = [];
    for (const it of IDX) { let s = -1; for (const v of vars) { const s2 = scoreOf(it.l, v); if (s2 >= 0 && (s < 0 || s2 < s)) s = s2; } if (s >= 0) out.push({ it, s }); }
    // "cafe", "servo", "pizza": the nearest few of that kind
    const kinds = [];
    if (q.length >= 3) {   // exact names of a kind first ("airport" is the terminals, not the gates)
      for (const k in KINDS) if (KINDS[k].some(w => norm(w) === q)) kinds.push(k);
      if (!kinds.length) for (const k in KINDS) if (KINDS[k].some(w => norm(w).startsWith(q))) kinds.push(k);
    }
    const res = [];
    for (const k of kinds.slice(0, 2)) {
      const near = M.poi.filter(p => p.k === k).map(p => ({ p, d: Math.hypot(p.x - ME.x, p.z - ME.z) })).sort((a, b) => a.d - b.d).slice(0, kinds.length > 1 ? 2 : 4);
      for (const { p, d } of near) { const nr = nearest(p.x, p.z, { noFwy: true }); res.push({ n: p.n || kindName(p.k) + (nr && M.names[M.en[nr.e]] ? ' on ' + M.names[M.en[nr.e]] : ''), k: 'Nearest ' + kindName(p.k).toLowerCase(), x: p.x, z: p.z, d, s: -1 }); }
    }
    out.sort((a, b) => a.s - b.s || a.it.pri - b.it.pri);
    const cand = out.slice(0, 120).map(({ it, s }) => {
      if (it.street != null) {   // streets: the nearest stretch of it
        let bd = 1e18, bx = 0, bz = 0; const { nameStart, nameEdges, ea, eb, nx, nz } = M;
        for (let q = nameStart[it.street]; q < nameStart[it.street + 1]; q++) { const e = nameEdges[q], x = (nx[ea[e]] + nx[eb[e]]) / 2, z = (nz[ea[e]] + nz[eb[e]]) / 2, d = (x - ME.x) ** 2 + (z - ME.z) ** 2; if (d < bd) { bd = d; bx = x; bz = z; } }
        return { n: it.n, k: it.k, x: bx, z: bz, d: Math.sqrt(bd), s, pri: it.pri, street: it.street };
      }
      return { n: it.n, k: it.k, x: it.x, z: it.z, d: Math.hypot(it.x - ME.x, it.z - ME.z), s, pri: it.pri };
    });
    cand.sort((a, b) => a.s - b.s || a.pri - b.pri || a.d - b.d);
    // the same name twice (a street in two suburbs): keep the nearest
    const seen = new Set();
    for (const c of cand) { const key = c.k + '|' + norm(c.n); if (seen.has(key)) continue; seen.add(key); res.push(c); if (res.length >= 8) break; }
    return res.slice(0, 8);
  }

  // =====================================================================
  //  UI
  // =====================================================================
  const css = `
#hgps{position:fixed;inset:0;pointer-events:none;z-index:40;font-family:var(--ui,'Barlow Semi Condensed','Arial Narrow',system-ui,sans-serif);color:#eef1f5}
#hgps [hidden]{display:none!important}
#hgps .hg-nav{position:absolute;top:calc(env(safe-area-inset-top,0px) + 14px);left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:10px;padding:6px 14px 6px 6px;min-width:240px;max-width:min(520px,calc(100vw - 420px));background:rgba(18,21,28,.88);border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.45),inset 0 0 0 1px rgba(255,255,255,.06);pointer-events:auto;cursor:pointer}
#hgps .hg-ico{flex:none;width:38px;height:38px;border-radius:6px;background:${COL};display:grid;place-items:center}
#hgps .hg-ico svg{width:32px;height:32px}
#hgps .hg-txt{min-width:0;flex:1}
#hgps .hg-l1{display:flex;align-items:baseline;gap:8px;white-space:nowrap;min-width:0}
#hgps .hg-dist{flex:none;font-family:var(--display,'Anton',Impact,sans-serif);font-size:21px;line-height:1.05;letter-spacing:.02em}
#hgps .hg-what{font-size:15px;font-weight:600;line-height:1.2;overflow:hidden;text-overflow:ellipsis}
#hgps .hg-sub{font-size:12.5px;color:#8e97a8;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#hgps .hg-sub b{color:#cfd6e0;font-weight:600}
#hgps .hg-nav.hg-arr .hg-ico{background:#47d18c}
#hgps .hg-arrow{position:absolute;top:calc(env(safe-area-inset-top,0px) + 92px);left:50%;width:64px;height:64px;transform-origin:50% 50%;filter:drop-shadow(0 6px 6px rgba(0,0,0,.45))}
#hgps .hg-arrow svg{width:100%;height:100%;display:block}
#hgps .hg-panel{position:absolute;top:calc(env(safe-area-inset-top,0px) + 14px);left:50%;transform:translateX(-50%);width:min(520px,92vw);background:rgba(14,16,21,.97);border-radius:10px;box-shadow:0 14px 40px rgba(0,0,0,.6),inset 0 0 0 1px rgba(255,255,255,.07);pointer-events:auto;overflow:hidden}
#hgps .hg-top{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid #2c3341}
#hgps .hg-top .hg-pin{flex:none;width:12px;height:12px;border-radius:50%;background:${COL};box-shadow:0 0 0 3px rgba(192,107,255,.25)}
#hgps input{flex:1;min-width:0;background:none;border:0;outline:0;box-shadow:none;padding:0;margin:0;height:auto;color:#eef1f5;font:600 18px var(--ui,'Barlow Semi Condensed',system-ui,sans-serif);text-transform:none;letter-spacing:normal}
#hgps input::placeholder{color:#6b7384}
#hgps .hg-key{font-size:11px;color:#8e97a8;border:1px solid #2c3341;border-radius:4px;padding:1px 6px}
#hgps .hg-res{max-height:min(380px,50vh);overflow:auto}
#hgps .hg-row{display:flex;align-items:center;gap:10px;padding:8px 14px;cursor:pointer}
#hgps .hg-row.hg-on,#hgps .hg-row:hover{background:rgba(192,107,255,.16)}
#hgps .hg-row .hg-n{flex:1;min-width:0;font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#hgps .hg-row .hg-k{font-size:12.5px;color:#8e97a8;white-space:nowrap}
#hgps .hg-row .hg-d{font-size:13px;color:#cfd6e0;font-variant-numeric:tabular-nums;white-space:nowrap}
#hgps .hg-msg{padding:12px 14px;color:#8e97a8;font-size:14px;line-height:1.4}
#hgps .hg-cur{display:flex;align-items:center;gap:10px;padding:10px 14px;border-top:1px solid #2c3341;font-size:14px}
#hgps .hg-cur .hg-n{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#hgps button{font:600 13px var(--ui,'Barlow Semi Condensed',system-ui,sans-serif);color:#eef1f5;background:#232835;border:0;border-radius:6px;padding:6px 10px;cursor:pointer}
#hgps button:hover{background:#2e3545}
#hgps .hg-opts{display:flex;flex-wrap:wrap;gap:6px;padding:10px 14px;border-top:1px solid #2c3341}
#hgps .hg-opt{display:flex;align-items:center;gap:6px;font-size:13px;color:#cfd6e0;background:#1b1f29;border-radius:999px;padding:4px 10px 4px 6px;cursor:pointer;user-select:none}
#hgps .hg-opt i{width:22px;height:12px;border-radius:999px;background:#3a4150;position:relative;transition:background .15s}
#hgps .hg-opt i:after{content:'';position:absolute;top:2px;left:2px;width:8px;height:8px;border-radius:50%;background:#cfd6e0;transition:left .15s}
#hgps .hg-opt.hg-on i{background:${COL}}
#hgps .hg-opt.hg-on i:after{left:12px;background:#fff}
#hgps .hg-help{padding:0 14px 12px;font-size:12px;color:#6b7384}
#hgps .hg-toast{position:absolute;top:calc(env(safe-area-inset-top,0px) + 86px);left:50%;transform:translateX(-50%);background:rgba(18,21,28,.9);border-radius:6px;padding:7px 12px;font-size:14px;font-weight:600;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.4);transition:opacity .25s}
#hgpsHint{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 64px);transform:translateX(-50%);font:600 12px var(--ui,'Barlow Semi Condensed',system-ui,sans-serif);color:#cfd6e0;background:rgba(18,21,28,.8);padding:4px 10px;border-radius:999px;pointer-events:none;letter-spacing:.02em}
`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const root = document.createElement('div'); root.id = 'hgps';
  root.innerHTML = `<div class="hg-nav" hidden title="GPS: click to search"><div class="hg-ico"></div><div class="hg-txt"><div class="hg-l1"><span class="hg-dist"></span><span class="hg-what"></span></div><div class="hg-sub"></div></div></div>
<div class="hg-arrow" hidden><svg viewBox="0 0 64 64"><path d="M32 4 L58 40 L42 40 L42 60 L22 60 L22 40 L6 40 Z" fill="${COL}" stroke="#0c0e13" stroke-width="3" stroke-linejoin="round"/></svg></div>
<div class="hg-panel" hidden><div class="hg-top"><span class="hg-pin"></span><input type="text" spellcheck="false" autocomplete="off" placeholder="Where to? A suburb, street, shop or landmark"><span class="hg-key">Esc</span></div>
<div class="hg-res"></div><div class="hg-cur" hidden></div><div class="hg-opts"></div><div class="hg-help">Tip: right-click anywhere on the big map (M) to set a pin. Typing "cafe", "servo" or "pizza" finds the nearest.</div></div>
<div class="hg-toast" hidden></div>`;
  document.body.appendChild(root);
  const $ = s => root.querySelector(s);
  const ui = { nav: $('.hg-nav'), ico: $('.hg-ico'), dist: $('.hg-dist'), what: $('.hg-what'), sub: $('.hg-sub'), arrow: $('.hg-arrow'), panel: $('.hg-panel'), input: $('input'), res: $('.hg-res'), cur: $('.hg-cur'), opts: $('.hg-opts'), toast: $('.hg-toast') };
  function icon(type, turn) {
    if (type === 'arrive') return '<svg viewBox="0 0 40 40"><path d="M12 35 V7" stroke="#0c0e13" stroke-width="3.5" stroke-linecap="round"/><path d="M13 8 H30 L26 14 L30 20 H13 Z" fill="#0c0e13"/></svg>';
    if (type === 'uturn') return '<svg viewBox="0 0 40 40"><path d="M25 35 V16 a7 7 0 0 0 -14 0 V26" fill="none" stroke="#0c0e13" stroke-width="4" stroke-linecap="round"/><path d="M5 23 L11 31 L17 23 Z" fill="#0c0e13"/></svg>';
    const a = (type === 'straight' ? 0 : (turn > 0 ? 1 : -1) * (type === 'slight' ? 45 : type === 'sharp' ? 135 : 90)) * Math.PI / 180, jx = 20, jy = 21, L = 13, ex = jx + Math.sin(a) * L, ey = jy - Math.cos(a) * L, hx = Math.sin(a), hy = -Math.cos(a), px = -hy, py = hx;
    const tip = `${(ex + hx * 5).toFixed(1)},${(ey + hy * 5).toFixed(1)} ${(ex + px * 5.5).toFixed(1)},${(ey + py * 5.5).toFixed(1)} ${(ex - px * 5.5).toFixed(1)},${(ey - py * 5.5).toFixed(1)}`;
    return `<svg viewBox="0 0 40 40"><path d="M20 36 V${jy} L${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="#0c0e13" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><polygon points="${tip}" fill="#0c0e13"/></svg>`;
  }
  let lastHud = '', dodgeT = 0;
  const objEl = document.getElementById('obj'), bmEl = document.getElementById('bigmap');
  function dodge() {   // sit below the game's objective card when it's showing; toasts go below whichever is lowest
    let top = null; const r = objEl && !objEl.hidden && objEl.offsetParent ? objEl.getBoundingClientRect() : null;
    if (r && r.height && r.top < 90) top = r.bottom + 8;
    ui.nav.style.top = top == null ? '' : top + 'px';
    const nb = !ui.nav.hidden ? ui.nav.getBoundingClientRect().bottom : r && r.height ? r.bottom : 0;
    ui.toast.style.top = nb ? nb + 8 + 'px' : ''; ui.arrow.style.top = nb ? nb + 14 + 'px' : '';
  }
  function hud() {
    const bmOpen = bmEl && !bmEl.hidden;
    const show = !!(R && ME.isOSM) && !bmOpen, arrived = !bmOpen && !R && arrivedT && performance.now() - arrivedT < 4000;
    if (performance.now() > dodgeT) { dodgeT = performance.now() + 300; dodge(); }
    if (!show && !arrived) { if (!ui.nav.hidden) ui.nav.hidden = true; ui.arrow.hidden = true; lastHud = ''; return; }
    let ico, dist, what, sub;
    if (arrived) { ico = icon('arrive'); dist = 'Arrived'; what = ui.lastDest || ''; sub = ''; }
    else if (ME.mode === 'plane') { const d = Math.hypot(dest.x - ME.x, dest.z - ME.z); ico = icon('straight', 0); dist = fmtD(d); what = dest.name; sub = 'Straight-line distance'; }
    else {
      let i = R.steps.findIndex(q => q.s > prog.s + 2), stp = R.steps[i < 0 ? R.steps.length - 1 : i], nx2 = R.steps[i + 1];
      if (backwards()) { nx2 = stp; stp = { type: 'uturn', turn: 0, text: 'Make a U-turn', s: prog.s, now: 1 }; }
      const d = Math.max(0, stp.s - prog.s), left = Math.max(0, R.total - prog.s), v = Math.max(ME.spd, R.foot ? 1.4 : 11), mins = Math.max(1, Math.round(left / v / 60));
      ico = icon(stp.type, stp.turn); dist = stp.now ? 'Now' : fmtD(d); what = stp.text;
      sub = (nx2 && nx2.s - stp.s < 160 && nx2.type !== 'arrive' ? 'Then <b>' + esc(nx2.text) + '</b> · ' : '') + fmtD(left) + ' · ' + mins + ' min' + (R.foot ? ' walk' : '');
    }
    const key = ico + dist + what + sub;
    if (key !== lastHud) { lastHud = key; ui.ico.innerHTML = ico; ui.dist.textContent = dist; ui.what.textContent = what; ui.sub.innerHTML = sub; ui.nav.classList.toggle('hg-arr', !!arrived); }
    if (ui.nav.hidden) ui.nav.hidden = false;
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let toastT = 0;
  function toast(t, ms = 2600) { ui.toast.textContent = t; ui.toast.hidden = false; ui.toast.style.opacity = '1'; clearTimeout(toastT); toastT = setTimeout(() => { ui.toast.style.opacity = '0'; toastT = setTimeout(() => { ui.toast.hidden = true; }, 300); }, ms); }
  function toastNav(t) { ui.lastDest = t.replace(/^Arrived:? ?/, ''); hud(); }

  // the search panel
  let open = false, results = [], sel = 0;
  const OPTS = [['line', 'Line on the road'], ['arrow', 'Floating arrow'], ['voice', 'Voice'], ['follow', 'Route to job markers']];
  function renderOpts() { ui.opts.innerHTML = OPTS.map(([k, t]) => `<span class="hg-opt${cfg[k] ? ' hg-on' : ''}" data-o="${k}"><i></i>${t}</span>`).join(''); }
  function renderPanel() {
    if (!open) return;
    if (!ME.isOSM) { ui.res.innerHTML = '<div class="hg-msg">The GPS needs the <b>real Perth</b> map. Pick it in the map list before you start a game.</div>'; ui.cur.hidden = true; return; }
    if (!M) { ui.res.innerHTML = `<div class="hg-msg">${loadErr ? "Couldn't read this version's map: " + esc(loadErr.message) : 'Loading the map of Perth…'}</div>`; }
    else if (!ui.input.value.trim()) ui.res.innerHTML = '<div class="hg-msg">Type to search. Try a suburb ("Fremantle"), a street ("Beaufort St"), a landmark ("Kings Park") or a kind of place ("servo", "cafe").</div>';
    else if (!results.length) ui.res.innerHTML = '<div class="hg-msg">Nothing found.</div>';
    else ui.res.innerHTML = results.map((r, i) => `<div class="hg-row${i === sel ? ' hg-on' : ''}" data-i="${i}"><div class="hg-n">${esc(r.n)}</div><div class="hg-k">${esc(r.k)}${r.k === 'Street' || /^Nearest/.test(r.k) ? ' · ' + esc(suburb(r.x, r.z)) : ''}</div><div class="hg-d">${fmtD(r.d)}</div></div>`).join('');
    if (dest) { ui.cur.hidden = false; ui.cur.innerHTML = `<span class="hg-n">To <b>${esc(dest.kind === 'obj' ? 'the job marker' : dest.name)}</b>${R ? ' · ' + fmtD(Math.max(0, R.total - prog.s)) : ''}</span><button data-a="clear">Clear route</button>`; }
    else ui.cur.hidden = true;
  }
  function doSearch() { results = M ? search(ui.input.value) : []; sel = 0; renderPanel(); }
  function openPanel() {
    if (open) { ui.input.focus(); return; }
    open = true; ui.panel.hidden = false; renderOpts(); ui.input.value = ''; results = []; renderPanel();
    if (document.pointerLockElement) document.exitPointerLock();
    setTimeout(() => ui.input.focus(), 0);
    if (!M && ME.isOSM) load().then(() => { if (open) doSearch(); }, () => renderPanel());
  }
  function closePanel() { if (!open) return; open = false; ui.panel.hidden = true; ui.input.blur(); }
  function pick(i) {
    const r = results[i]; if (!r) return;
    closePanel(); objKey = ''; setDest({ x: r.x, z: r.z, name: r.n, kind: 'user' });
  }
  ui.input.addEventListener('input', doSearch);
  ui.input.addEventListener('keydown', e => {
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') { e.preventDefault(); if (results.length) { sel = (sel + (e.code === 'ArrowDown' ? 1 : -1) + results.length) % results.length; renderPanel(); const r = ui.res.querySelector('.hg-row.hg-on'); if (r) r.scrollIntoView({ block: 'nearest' }); } }
    else if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); pick(sel); }
    else if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); closePanel(); }
    e.stopPropagation();
  });
  ui.panel.addEventListener('mousedown', e => { if (e.target !== ui.input) e.preventDefault(); });
  ui.panel.addEventListener('click', e => {
    const row = e.target.closest('.hg-row'); if (row) return pick(+row.dataset.i);
    const o = e.target.closest('.hg-opt'); if (o) { const k = o.dataset.o; cfg[k] = !cfg[k]; saveCfg(); renderOpts(); updWorld(); if (k === 'voice' && cfg.voice) say('Voice on.'); if (k === 'follow' && !cfg.follow && dest && dest.kind === 'obj') clearRoute(); return; }
    const b = e.target.closest('button'); if (b && b.dataset.a === 'clear') { objKey = ''; const wasObj = dest && dest.kind === 'obj'; clearRoute('Route cleared'); if (wasObj) { cfg.follow = false; saveCfg(); renderOpts(); toast('Route cleared. Job markers won\'t be followed until you turn that back on.', 3500); } }
  });
  ui.nav.addEventListener('click', openPanel);
  document.addEventListener('pointerdown', e => { if (open && !ui.panel.contains(e.target)) closePanel(); }, true);
  const typing = e => { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); };
  addEventListener('keydown', e => {
    if ((e.code === 'Slash' || e.key === '/') && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e)) {
      if (!ME.ok) return;   // not in a game yet
      e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) { if (open) closePanel(); else openPanel(); } return;
    }
    if (open && e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closePanel(); }
  }, true);

  window.__hgps = {
    v: V, _R: () => R, _M: () => M, open: openPanel, close: closePanel, toggle: () => open ? closePanel() : openPanel(), load,
    go: (x, z, name) => setDest({ x, z, name: name || 'Pin', kind: 'user' }), clear: () => clearRoute(), search: q => M ? search(q) : [],
    stats: () => ({ world: !!scene, cam: !!cam, ribbon: !!(W.ribbon && W.ribbon.parent), loaded: !!M, err: loadErr && loadErr.message, osm: ME.isOSM, me: { x: +ME.x.toFixed(1), z: +ME.z.toFixed(1), h: ME.h, mode: ME.mode, spd: +ME.spd.toFixed(1) }, dest, route: R && { total: Math.round(R.total), left: Math.round(R.total - prog.s), off: +prog.off.toFixed(1), i: prog.i, n: R.n, steps: R.steps.map(q => [Math.round(q.s), q.text]) }, open, cfg: Object.assign({}, cfg) })
  };
  api.register({ id: 'havoc-gps', name: 'Havoc GPS', short: 'GPS', version: '1.1', menu: openPanel, overlay: '#hgps .hg-panel',
    icon: 'M12 21s-7-7-7-12a7 7 0 0114 0c0 5-7 12-7 12zM12 7a2 2 0 100 4 2 2 0 000-4z', keys: [['Slash', 'search'], ['Right-click', 'the big map for a pin']] });
  toast('Havoc GPS ready: press / to search');
});
