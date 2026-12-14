/* BG27 Chess engine: rules, move generation, style-aware AI and daily scenario generator.
 * Board: b[r][c], r=0 is rank 8, c=0 is file a. Uppercase = white, lowercase = black.
 * Loaded by the page (rules) and as a Web Worker (AI search, daily generation). */
'use strict';

const FILES = 'abcdefgh';
const KN = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
const KG = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
const DIAG = [[-1,-1],[-1,1],[1,-1],[1,1]];
const ORTH = [[-1,0],[1,0],[0,-1],[0,1]];
const inB = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const colorOf = p => (p === p.toUpperCase() ? 'w' : 'b');
const other = t => (t === 'w' ? 'b' : 'w');
const sqName = (r, c) => FILES[c] + (8 - r);

/* Zobrist keys (two 32-bit halves) */
const Z = (() => {
  let s = 0x2545F491;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s | 0; };
  const pc = {};
  for (const p of 'PNBRQKpnbrqk') { pc[p] = []; for (let i = 0; i < 64; i++) pc[p].push([rnd(), rnd()]); }
  const castle = { K: [rnd(), rnd()], Q: [rnd(), rnd()], k: [rnd(), rnd()], q: [rnd(), rnd()] };
  const ep = []; for (let i = 0; i < 8; i++) ep.push([rnd(), rnd()]);
  return { pc, castle, ep, side: [rnd(), rnd()] };
})();

class Game {
  constructor() { this.reset(); }

  reset() {
    const rows = ['rnbqkbnr','pppppppp','........','........','........','........','PPPPPPPP','RNBQKBNR'];
    this.b = rows.map(r => [...r].map(ch => (ch === '.' ? null : ch)));
    this.turn = 'w';
    this.castle = { K: true, Q: true, k: true, q: true };
    this.ep = null;
    this.half = 0;
    this.stack = [];
    this.init();
  }

  load(s) {
    this.b = s.b.map(r => r.slice());
    this.turn = s.turn; this.castle = { ...s.castle }; this.ep = s.ep ? s.ep.slice() : null; this.half = s.half || 0;
    this.stack = [];
    this.init();
  }

  init() {
    this.kp = { w: null, b: null };
    let h1 = 0, h2 = 0;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = this.b[r][c];
      if (!p) continue;
      if (p === 'K') this.kp.w = [r, c];
      if (p === 'k') this.kp.b = [r, c];
      const z = Z.pc[p][r * 8 + c]; h1 ^= z[0]; h2 ^= z[1];
    }
    for (const k of 'KQkq') if (this.castle[k]) { h1 ^= Z.castle[k][0]; h2 ^= Z.castle[k][1]; }
    if (this.ep) { h1 ^= Z.ep[this.ep[1]][0]; h2 ^= Z.ep[this.ep[1]][1]; }
    if (this.turn === 'b') { h1 ^= Z.side[0]; h2 ^= Z.side[1]; }
    this.h1 = h1; this.h2 = h2;
  }

  snapshot() {
    return { b: this.b.map(r => r.slice()), turn: this.turn, castle: { ...this.castle }, ep: this.ep, half: this.half };
  }

  hashKey() { return (this.h1 >>> 0).toString(36) + ':' + (this.h2 >>> 0).toString(36); }
  key() { return this.hashKey(); }

  kingPos(t) { return this.kp[t]; }

  attacked(r, c, by) {
    const b = this.b, w = by === 'w';
    const pr = r + (w ? 1 : -1), pawn = w ? 'P' : 'p';
    if (inB(pr, c - 1) && b[pr][c - 1] === pawn) return true;
    if (inB(pr, c + 1) && b[pr][c + 1] === pawn) return true;
    const n = w ? 'N' : 'n', k = w ? 'K' : 'k';
    for (const [dr, dc] of KN) { const a = r + dr, d = c + dc; if (inB(a, d) && b[a][d] === n) return true; }
    for (const [dr, dc] of KG) { const a = r + dr, d = c + dc; if (inB(a, d) && b[a][d] === k) return true; }
    const bq = w ? 'BQ' : 'bq', rq = w ? 'RQ' : 'rq';
    for (const [dr, dc] of DIAG) {
      let a = r + dr, d = c + dc;
      while (inB(a, d)) { const p = b[a][d]; if (p) { if (p === bq[0] || p === bq[1]) return true; break; } a += dr; d += dc; }
    }
    for (const [dr, dc] of ORTH) {
      let a = r + dr, d = c + dc;
      while (inB(a, d)) { const p = b[a][d]; if (p) { if (p === rq[0] || p === rq[1]) return true; break; } a += dr; d += dc; }
    }
    return false;
  }

  kingAttacked(t) { const k = this.kp[t]; return k ? this.attacked(k[0], k[1], other(t)) : false; }
  inCheck() { return this.kingAttacked(this.turn); }

  pseudo() {
    const out = [], b = this.b, t = this.turn, opp = other(t);
    const add = (fr, fc, tr, tc, flag) => {
      const p = b[fr][fc], cap = flag === 'ep' ? (t === 'w' ? 'p' : 'P') : b[tr][tc];
      const code = fr * 8 + fc | (tr * 8 + tc) << 6;
      if ((p === 'P' && tr === 0) || (p === 'p' && tr === 7)) {
        let i = 1;
        for (const q of 'qrbn') out.push({ fr, fc, tr, tc, p, cap, promo: t === 'w' ? q.toUpperCase() : q, code: code | (i++) << 12 });
      } else out.push({ fr, fc, tr, tc, p, cap, flag, code });
    };
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p || colorOf(p) !== t) continue;
      const u = p.toUpperCase();
      if (u === 'P') {
        const d = t === 'w' ? -1 : 1, start = t === 'w' ? 6 : 1;
        if (inB(r + d, c) && !b[r + d][c]) {
          add(r, c, r + d, c);
          if (r === start && !b[r + 2 * d][c]) add(r, c, r + 2 * d, c, 'double');
        }
        for (const dc of [-1, 1]) {
          const tr = r + d, tc = c + dc;
          if (!inB(tr, tc)) continue;
          const tp = b[tr][tc];
          if (tp && colorOf(tp) === opp) add(r, c, tr, tc);
          else if (!tp && this.ep && this.ep[0] === tr && this.ep[1] === tc) add(r, c, tr, tc, 'ep');
        }
      } else if (u === 'N' || u === 'K') {
        for (const [dr, dc] of (u === 'N' ? KN : KG)) {
          const tr = r + dr, tc = c + dc;
          if (!inB(tr, tc)) continue;
          const tp = b[tr][tc];
          if (!tp || colorOf(tp) === opp) add(r, c, tr, tc);
        }
        if (u === 'K') {
          const row = t === 'w' ? 7 : 0, rook = t === 'w' ? 'R' : 'r';
          if (r === row && c === 4 && (this.castle[t === 'w' ? 'K' : 'k'] || this.castle[t === 'w' ? 'Q' : 'q']) && !this.attacked(row, 4, opp)) {
            if (this.castle[t === 'w' ? 'K' : 'k'] && !b[row][5] && !b[row][6] && b[row][7] === rook &&
                !this.attacked(row, 5, opp) && !this.attacked(row, 6, opp)) add(r, c, row, 6, 'OO');
            if (this.castle[t === 'w' ? 'Q' : 'q'] && !b[row][1] && !b[row][2] && !b[row][3] && b[row][0] === rook &&
                !this.attacked(row, 3, opp) && !this.attacked(row, 2, opp)) add(r, c, row, 2, 'OOO');
          }
        }
      } else {
        const dirs = u === 'B' ? DIAG : u === 'R' ? ORTH : DIAG.concat(ORTH);
        for (const [dr, dc] of dirs) {
          let tr = r + dr, tc = c + dc;
          while (inB(tr, tc)) {
            const tp = b[tr][tc];
            if (!tp) add(r, c, tr, tc);
            else { if (colorOf(tp) === opp) add(r, c, tr, tc); break; }
            tr += dr; tc += dc;
          }
        }
      }
    }
    return out;
  }

  legal() {
    const me = this.turn;
    return this.pseudo().filter(m => { this.make(m); const ok = !this.kingAttacked(me); this.unmake(); return ok; });
  }

  _z(p, r, c) { const z = Z.pc[p][r * 8 + c]; this.h1 ^= z[0]; this.h2 ^= z[1]; }
  _zState() {
    for (const k of 'KQkq') if (this.castle[k]) { this.h1 ^= Z.castle[k][0]; this.h2 ^= Z.castle[k][1]; }
    if (this.ep) { this.h1 ^= Z.ep[this.ep[1]][0]; this.h2 ^= Z.ep[this.ep[1]][1]; }
  }

  make(m) {
    const b = this.b, p = b[m.fr][m.fc], target = b[m.tr][m.tc];
    this.stack.push({ m, p, cap: target, castle: { ...this.castle }, ep: this.ep, half: this.half, h1: this.h1, h2: this.h2 });
    this._zState();
    this._z(p, m.fr, m.fc);
    if (target) this._z(target, m.tr, m.tc);
    const placed = m.promo || p;
    this._z(placed, m.tr, m.tc);
    b[m.tr][m.tc] = placed;
    b[m.fr][m.fc] = null;
    if (m.flag === 'ep') { this._z(b[m.fr][m.tc], m.fr, m.tc); b[m.fr][m.tc] = null; }
    else if (m.flag === 'OO') { const rk = b[m.tr][7]; this._z(rk, m.tr, 7); this._z(rk, m.tr, 5); b[m.tr][5] = rk; b[m.tr][7] = null; }
    else if (m.flag === 'OOO') { const rk = b[m.tr][0]; this._z(rk, m.tr, 0); this._z(rk, m.tr, 3); b[m.tr][3] = rk; b[m.tr][0] = null; }
    if (p === 'K') this.kp.w = [m.tr, m.tc]; else if (p === 'k') this.kp.b = [m.tr, m.tc];
    this.ep = m.flag === 'double' ? [(m.fr + m.tr) / 2, m.fc] : null;
    const cs = this.castle;
    if (p === 'K') cs.K = cs.Q = false;
    if (p === 'k') cs.k = cs.q = false;
    if ((m.fr === 7 && m.fc === 0) || (m.tr === 7 && m.tc === 0)) cs.Q = false;
    if ((m.fr === 7 && m.fc === 7) || (m.tr === 7 && m.tc === 7)) cs.K = false;
    if ((m.fr === 0 && m.fc === 0) || (m.tr === 0 && m.tc === 0)) cs.q = false;
    if ((m.fr === 0 && m.fc === 7) || (m.tr === 0 && m.tc === 7)) cs.k = false;
    this._zState();
    this.h1 ^= Z.side[0]; this.h2 ^= Z.side[1];
    this.half = (p === 'P' || p === 'p' || m.cap) ? 0 : this.half + 1;
    this.turn = other(this.turn);
  }

  unmake() {
    const u = this.stack.pop(), m = u.m, b = this.b;
    if (!m) { // null move
      this.ep = u.ep; this.h1 = u.h1; this.h2 = u.h2; this.turn = other(this.turn); return;
    }
    b[m.fr][m.fc] = u.p;
    b[m.tr][m.tc] = u.cap;
    if (m.flag === 'ep') b[m.fr][m.tc] = m.cap;
    else if (m.flag === 'OO') { b[m.tr][7] = b[m.tr][5]; b[m.tr][5] = null; }
    else if (m.flag === 'OOO') { b[m.tr][0] = b[m.tr][3]; b[m.tr][3] = null; }
    if (u.p === 'K') this.kp.w = [m.fr, m.fc]; else if (u.p === 'k') this.kp.b = [m.fr, m.fc];
    this.castle = u.castle; this.ep = u.ep; this.half = u.half; this.h1 = u.h1; this.h2 = u.h2;
    this.turn = other(this.turn);
  }

  makeNull() {
    this.stack.push({ m: null, ep: this.ep, h1: this.h1, h2: this.h2 });
    if (this.ep) { this.h1 ^= Z.ep[this.ep[1]][0]; this.h2 ^= Z.ep[this.ep[1]][1]; }
    this.ep = null;
    this.h1 ^= Z.side[0]; this.h2 ^= Z.side[1];
    this.turn = other(this.turn);
  }

  san(m, legal) {
    let s;
    if (m.flag === 'OO') s = 'O-O';
    else if (m.flag === 'OOO') s = 'O-O-O';
    else {
      const u = m.p.toUpperCase(), to = sqName(m.tr, m.tc);
      if (u === 'P') s = (m.cap ? FILES[m.fc] + 'x' : '') + to + (m.promo ? '=' + m.promo.toUpperCase() : '');
      else {
        const others = legal.filter(o => o.p === m.p && o.tr === m.tr && o.tc === m.tc && (o.fr !== m.fr || o.fc !== m.fc));
        let dis = '';
        if (others.length) {
          if (!others.some(o => o.fc === m.fc)) dis = FILES[m.fc];
          else if (!others.some(o => o.fr === m.fr)) dis = String(8 - m.fr);
          else dis = FILES[m.fc] + (8 - m.fr);
        }
        s = u + dis + (m.cap ? 'x' : '') + to;
      }
    }
    this.make(m);
    if (this.inCheck()) s += this.legal().length ? '+' : '#';
    this.unmake();
    return s;
  }

  insufficient() {
    const minors = [];
    for (const row of this.b) for (const p of row) {
      if (!p || p === 'K' || p === 'k') continue;
      if ('NBnb'.includes(p)) minors.push(p); else return false;
    }
    return minors.length <= 1;
  }
}

const moveCoord = m => sqName(m.fr, m.fc) + sqName(m.tr, m.tc) + (m.promo ? m.promo.toLowerCase() : '');

/* ---------------- Evaluation ---------------- */
const VAL = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };
const PST = {
  P: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5,
      0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
  N: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30,
      -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  B: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10,
      -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  R: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
      -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
  Q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5,
      0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
  K: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
      -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20],
  KE: [-50,-40,-30,-20,-20,-30,-40,-50, -30,-20,-10,0,0,-10,-20,-30, -30,-10,20,30,30,20,-10,-30, -30,-10,30,40,40,30,-10,-30,
       -30,-10,30,40,40,30,-10,-30, -30,-10,20,30,30,20,-10,-30, -30,-30,0,0,0,0,-30,-30, -50,-30,-30,-30,-30,-30,-30,-50],
};
const PASSED = [0, 10, 15, 25, 45, 75, 120, 0]; // by ranks advanced

/* Playing styles: weights applied only to the AI's own side */
const BASE_W = { struct: 1, passed: 1, kingSafety: 1, tropism: 0, pawnAdv: 0, trade: 0, bishopPair: 1, rookOpen: 1,
  center: 0, dev: 0, val: {}, oppPawn: 0, pstMul: 1, extraNoise: 0, kingCentral: false };
const STYLES = {
  balanced:   { label: 'All-rounder',    desc: 'Solid in every phase, no obvious weakness.', w: {} },
  random:     { label: 'Wildcard',       desc: 'Odd openings and unpredictable moves.', w: { extraNoise: 70 } },
  greedy:     { label: 'Materialist',    desc: 'Grabs pawns and pieces, sometimes too eagerly.', w: { oppPawn: 30, kingSafety: 0.4 } },
  aggressive: { label: 'Attacker',       desc: 'Swarms your king with pieces and pawns.', w: { tropism: 5, kingSafety: 0.6, pawnAdv: 2 } },
  defensive:  { label: 'Defender',       desc: 'King safety first, rock-solid structure.', w: { kingSafety: 2.3, struct: 1.4 } },
  positional: { label: 'Strategist',     desc: 'Controls the centre and open files.', w: { struct: 1.5, rookOpen: 1.8, center: 12, bishopPair: 1.3 } },
  tactical:   { label: 'Tactician',      desc: 'Hunts forks, pins and combinations.', w: { pstMul: 1.3, tropism: 2 } },
  trader:     { label: 'Simplifier',     desc: 'Trades pieces at every chance.', w: { trade: 10 } },
  pawns:      { label: 'Pawn Stormer',   desc: 'Marches pawns up the board.', w: { pawnAdv: 6, passed: 1.5 } },
  queen:      { label: 'Queen Lover',    desc: 'Builds everything around the queen.', w: { val: { Q: 150 } } },
  knights:    { label: 'Knight Rider',   desc: 'Prefers knights and tricky jumps.', w: { val: { N: 40, B: -20 } } },
  bishops:    { label: 'Bishop Pair',    desc: 'Long diagonals and the bishop pair.', w: { val: { B: 35, N: -20 }, bishopPair: 2 } },
  gambit:     { label: 'Gambiteer',      desc: 'Gives pawns away for fast development.', w: { dev: 18, val: { P: -15 } } },
  endgame:    { label: 'Endgame Expert', desc: 'Simplifies, then grinds with king and pawns.', w: { trade: 6, passed: 2, kingCentral: true } },
  fortress:   { label: 'Fortress',       desc: 'Keeps pawns home and is very hard to break.', w: { kingSafety: 2, pawnAdv: -4, struct: 1.3 } },
};
for (const k in STYLES) STYLES[k].w = Object.assign({}, BASE_W, STYLES[k].w);

let AI_COLOR = null, AI_W = BASE_W;

function evaluate(g) {
  const b = g.b;
  const pfW = [0,0,0,0,0,0,0,0], pfB = [0,0,0,0,0,0,0,0];
  let npm = 0, pieces = 0, bW = 0, bB = 0;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = b[r][c];
    if (!p) continue;
    if (p === 'P') pfW[c]++; else if (p === 'p') pfB[c]++;
    else if (p !== 'K' && p !== 'k') {
      npm += VAL[p.toUpperCase()]; pieces++;
      if (p === 'B') bW++; else if (p === 'b') bB++;
    }
  }
  const phase = Math.min(1, npm / 6200); // 1 = opening, 0 = bare endgame
  const kW = g.kp.w, kB = g.kp.b;
  let s = 0;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = b[r][c];
    if (!p) continue;
    const u = p.toUpperCase(), white = p === u, side = white ? 'w' : 'b';
    const W = side === AI_COLOR ? AI_W : BASE_W;
    const idx = white ? r * 8 + c : (7 - r) * 8 + c;
    let v = VAL[u] + (W.val[u] || 0);
    if (u === 'P' && AI_COLOR && side !== AI_COLOR) v += AI_W.oppPawn;
    if (u === 'K') {
      const kc = W.kingCentral && phase < 0.75 ? 0 : phase;
      v += PST.K[idx] * kc + PST.KE[idx] * (1 - kc);
      if (phase > 0.3) { // pawn shield
        const dir = white ? -1 : 1, own = white ? 'P' : 'p';
        let shield = 0;
        for (let dc = -1; dc <= 1; dc++) for (let k = 1; k <= 2; k++) {
          const rr = r + dir * k, cc = c + dc;
          if (inB(rr, cc) && b[rr][cc] === own) shield += k === 1 ? 2 : 1;
        }
        v += shield * 6 * W.kingSafety * phase;
      }
    } else {
      v += PST[u][idx] * W.pstMul;
    }
    if (u === 'P') {
      const own = white ? pfW : pfB, opp = white ? pfB : pfW;
      const adv = white ? 6 - r : r - 1;
      if (own[c] > 1) v -= 12 * W.struct;
      if ((c === 0 || !own[c - 1]) && (c === 7 || !own[c + 1])) v -= 12 * W.struct;
      if (!opp[c]) {
        let passed = true; const dir = white ? -1 : 1, ep = white ? 'p' : 'P';
        for (let rr = r + dir; rr >= 0 && rr < 8 && passed; rr += dir)
          for (let dc = -1; dc <= 1; dc++) if (inB(rr, c + dc) && b[rr][c + dc] === ep) { passed = false; break; }
        if (passed) v += PASSED[adv + 1] * W.passed * (1.6 - phase * 0.8);
      }
      v += adv * W.pawnAdv;
    } else if (u !== 'K') {
      if (u === 'R') {
        if (!pfW[c] && !pfB[c]) v += 20 * W.rookOpen;
        else if (!(white ? pfW : pfB)[c]) v += 10 * W.rookOpen;
      }
      if (W.tropism) {
        const ek = white ? kB : kW;
        if (ek) v += (7 - Math.max(Math.abs(ek[0] - r), Math.abs(ek[1] - c))) * W.tropism;
      }
      if (W.dev && (u === 'N' || u === 'B') && r !== (white ? 7 : 0)) v += W.dev * phase;
    }
    if (W.center && r >= 3 && r <= 4 && c >= 3 && c <= 4) v += W.center;
    s += white ? v : -v;
  }
  if (bW >= 2) s += 30 * (AI_COLOR === 'w' ? AI_W.bishopPair : 1);
  if (bB >= 2) s -= 30 * (AI_COLOR === 'b' ? AI_W.bishopPair : 1);
  if (AI_COLOR && AI_W.trade) s += (AI_COLOR === 'w' ? 1 : -1) * AI_W.trade * (14 - pieces);
  s += g.turn === 'w' ? 10 : -10; // tempo
  return g.turn === 'w' ? s : -s;
}

/* ---------------- Search ---------------- */
const MATE = 100000, INF = 1e9;
const TT_BITS = 19, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
let TT = null;
function ttInit() {
  if (!TT) TT = { key: new Int32Array(TT_SIZE), move: new Int32Array(TT_SIZE), score: new Int32Array(TT_SIZE),
    depth: new Int8Array(TT_SIZE), flag: new Uint8Array(TT_SIZE) };
  TT.key.fill(0); TT.flag.fill(0);
}
let deadline = 0, stopped = false, nodes = 0, cfg = null, useTT = true;
let killers = [], histTable = new Int32Array(4096), pathH = [];

function levelParams(L) {
  L = Math.max(1, Math.min(100, L | 0));
  const t = (L - 1) / 99;
  return {
    level: L,
    depth: L <= 6 ? 1 : L <= 18 ? 2 : L <= 35 ? 3 : L <= 55 ? 4 : L <= 75 ? 5 : L <= 90 ? 6 : 8,
    time: Math.round(300 + 4700 * t * t),
    noise: Math.round(280 * Math.pow(1 - t, 3)),
    blunder: L < 30 ? 0.4 * Math.pow(1 - (L - 1) / 29, 1.6) : 0,
    quiesce: L >= 10,
    advanced: L >= 35,
    book: L >= 12,
  };
}

function hasPieces(g, t) {
  for (const row of g.b) for (const p of row) if (p && colorOf(p) === t && p.toUpperCase() !== 'P' && p.toUpperCase() !== 'K') return true;
  return false;
}
function tick() { if ((++nodes & 2047) === 0 && Date.now() > deadline) stopped = true; return stopped; }

function scoreMoves(moves, ttMove, ply) {
  const k = killers[ply] || [];
  for (const m of moves) {
    const c = m.code;
    if (c === ttMove) m.o = 1e7;
    else if (m.cap) m.o = 1e6 + VAL[m.cap.toUpperCase()] * 10 - VAL[m.p.toUpperCase()];
    else if (m.promo) m.o = 9e5;
    else if (c === k[0]) m.o = 8e5;
    else if (c === k[1]) m.o = 7e5;
    else m.o = histTable[c & 4095];
  }
  return moves.sort((a, b) => b.o - a.o);
}

function quiesce(g, alpha, beta, ply) {
  if (tick()) return 0;
  const stand = evaluate(g);
  if (!cfg.quiesce || ply > 40) return stand;
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  const me = g.turn;
  const caps = g.pseudo().filter(m => m.cap || m.promo);
  for (const m of scoreMoves(caps, 0, ply)) {
    if (m.cap && stand + VAL[m.cap.toUpperCase()] + 200 < alpha && !m.promo) continue; // delta pruning
    g.make(m);
    if (g.kingAttacked(me)) { g.unmake(); continue; }
    const sc = -quiesce(g, -beta, -alpha, ply + 1);
    g.unmake();
    if (stopped) return 0;
    if (sc >= beta) return sc;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}

function negamax(g, depth, alpha, beta, ply, allowNull) {
  if (tick()) return 0;
  if (ply > 0) {
    if (g.half >= 100) return 0;
    // repetition along game + search path
    for (let i = pathH.length - 3; i >= 0 && i >= pathH.length - 1 - g.half; i -= 2)
      if (pathH[i] === g.h1) return 0;
  }
  const inCheck = g.inCheck();
  if (inCheck && ply < 30) depth++;
  if (depth <= 0) return quiesce(g, alpha, beta, ply);

  const alphaOrig = alpha;
  let ttMove = 0;
  const idx = g.h1 & TT_MASK;
  if (useTT && TT.flag[idx] && TT.key[idx] === g.h2) {
    ttMove = TT.move[idx];
    if (ply > 0 && TT.depth[idx] >= depth) {
      let sc = TT.score[idx];
      if (sc > MATE - 1000) sc -= ply; else if (sc < -MATE + 1000) sc += ply;
      const f = TT.flag[idx];
      if (f === 1) return sc;
      if (f === 2 && sc >= beta) return sc;
      if (f === 3 && sc <= alpha) return sc;
    }
  }

  if (cfg.advanced && allowNull && !inCheck && depth >= 3 && ply > 0 && beta < MATE - 1000 && hasPieces(g, g.turn)) {
    g.makeNull(); pathH.push(g.h1);
    const sc = -negamax(g, depth - 3, -beta, -beta + 1, ply + 1, false);
    pathH.pop(); g.unmake();
    if (stopped) return 0;
    if (sc >= beta) return beta;
  }

  const me = g.turn;
  const moves = scoreMoves(g.pseudo(), ttMove, ply);
  let best = -INF, bestMove = 0, legal = 0;
  for (const m of moves) {
    g.make(m);
    if (g.kingAttacked(me)) { g.unmake(); continue; }
    legal++;
    pathH.push(g.h1);
    const quiet = !m.cap && !m.promo;
    let sc;
    if (legal === 1) sc = -negamax(g, depth - 1, -beta, -alpha, ply + 1, true);
    else {
      let red = 0;
      if (cfg.advanced && depth >= 3 && legal > 3 && quiet && !inCheck && !g.inCheck()) red = legal > 8 ? 2 : 1;
      sc = -negamax(g, depth - 1 - red, -alpha - 1, -alpha, ply + 1, true);
      if (sc > alpha && !stopped) sc = -negamax(g, depth - 1, -beta, -alpha, ply + 1, true);
    }
    pathH.pop();
    g.unmake();
    if (stopped) return 0;
    if (sc > best) { best = sc; bestMove = m.code; }
    if (sc > alpha) alpha = sc;
    if (alpha >= beta) {
      if (quiet) {
        const k = killers[ply] || (killers[ply] = [0, 0]);
        if (k[0] !== m.code) { k[1] = k[0]; k[0] = m.code; }
        histTable[m.code & 4095] += depth * depth;
      }
      break;
    }
  }
  if (!legal) return inCheck ? -MATE + ply : 0;
  if (useTT) {
    let st = best;
    if (st > MATE - 1000) st += ply; else if (st < -MATE + 1000) st -= ply;
    TT.key[idx] = g.h2; TT.move[idx] = bestMove; TT.score[idx] = st; TT.depth[idx] = depth;
    TT.flag[idx] = best <= alphaOrig ? 3 : best >= beta ? 2 : 1;
  }
  return best;
}

/* Small opening book (coordinate moves). Styles prefer certain moves. */
const BOOK = {
  '': ['e2e4', 'd2d4', 'c2c4', 'g1f3'],
  'e2e4': ['e7e5', 'c7c5', 'e7e6', 'c7c6', 'd7d5'],
  'e2e4 e7e5': ['g1f3', 'f2f4', 'f1c4', 'b1c3'],
  'e2e4 e7e5 g1f3': ['b8c6', 'g8f6', 'd7d6'],
  'e2e4 e7e5 g1f3 b8c6': ['f1b5', 'f1c4', 'd2d4'],
  'e2e4 e7e5 f2f4': ['e5f4', 'd7d5'],
  'e2e4 e7e5 f1c4': ['g8f6', 'b8c6'],
  'e2e4 c7c5': ['g1f3', 'b1c3', 'c2c3'],
  'e2e4 c7c5 g1f3': ['d7d6', 'b8c6', 'e7e6'],
  'e2e4 e7e6': ['d2d4'], 'e2e4 e7e6 d2d4': ['d7d5'],
  'e2e4 c7c6': ['d2d4'], 'e2e4 c7c6 d2d4': ['d7d5'],
  'e2e4 d7d5': ['e4d5'], 'e2e4 d7d5 e4d5': ['d8d5', 'g8f6'],
  'd2d4': ['d7d5', 'g8f6', 'f7f5', 'e7e6'],
  'd2d4 d7d5': ['c2c4', 'g1f3', 'c1f4'],
  'd2d4 d7d5 c2c4': ['e7e6', 'c7c6', 'd5c4'],
  'd2d4 g8f6': ['c2c4', 'g1f3', 'c1f4'],
  'd2d4 g8f6 c2c4': ['e7e6', 'g7g6', 'c7c5'],
  'd2d4 f7f5': ['g2g3', 'c2c4'],
  'c2c4': ['e7e5', 'g8f6', 'c7c5'],
  'g1f3': ['d7d5', 'g8f6'],
};
const STYLE_BOOK = {
  aggressive: ['e2e4', 'f2f4', 'c7c5', 'f7f5', 'f1c4'],
  defensive: ['d2d4', 'c7c6', 'e7e6', 'c1f4'],
  positional: ['d2d4', 'c2c4', 'g1f3', 'e7e6', 'g8f6'],
  gambit: ['e2e4', 'f2f4', 'd5c4', 'c2c3', 'e5f4'],
  fortress: ['d2d4', 'c7c6', 'e7e6', 'c1f4', 'g2g3'],
  bishops: ['g2g3', 'b2b3', 'g7g6', 'f1c4'],
  knights: ['g1f3', 'b1c3', 'b8c6', 'g8f6'],
  queen: ['d8d5', 'e2e4'],
  pawns: ['f2f4', 'c2c4', 'f7f5', 'c7c5'],
};
const WILD_FIRST = ['a2a4', 'h2h4', 'b1a3', 'g2g4', 'b2b4', 'a7a6', 'h7h5', 'b8a6', 'g7g5', 'b7b5'];

function bookMove(moves, line, style, rnd) {
  if (style === 'random' && line.length < 2) {
    const wild = moves.filter(m => WILD_FIRST.includes(moveCoord(m)));
    if (wild.length && rnd() < 0.7) return wild[Math.floor(rnd() * wild.length)];
  }
  const opts = BOOK[line.join(' ')];
  if (!opts) return null;
  const pref = STYLE_BOOK[style] || [];
  const weighted = [];
  for (const o of opts) for (let i = 0; i < (pref.includes(o) ? 5 : 1); i++) weighted.push(o);
  const pick = weighted[Math.floor(rnd() * weighted.length)];
  return moves.find(m => moveCoord(m) === pick) || null;
}

/* opts: { level, style, line (coord moves from start, or null), hashes (prior h1 values), timeLeft, deterministic } */
function think(state, opts = {}) {
  cfg = levelParams(opts.level || 30);
  const style = STYLES[opts.style] ? opts.style : 'balanced';
  const g = new Game();
  g.load(state);
  AI_COLOR = opts.neutral ? null : g.turn;
  AI_W = AI_COLOR ? STYLES[style].w : BASE_W;
  const rnd = opts.deterministic ? () => 0.5 : Math.random;
  const moves = g.legal();
  if (!moves.length) return { move: null, score: 0 };
  if (cfg.book && opts.line && opts.line.length < 10) {
    const bm = bookMove(moves, opts.line, style, rnd);
    if (bm) return { move: bm, score: 0, book: true };
  }
  if (opts.bookOnly) return { move: null, score: 0 };
  if (!opts.deterministic && Math.random() < cfg.blunder) return { move: moves[Math.floor(Math.random() * moves.length)], score: 0 };
  if (moves.length === 1) return { move: moves[0], score: 0 };

  let time = opts.time || cfg.time;
  if (opts.timeLeft) time = Math.min(time, Math.max(150, opts.timeLeft / 25));
  deadline = opts.deterministic ? Infinity : Date.now() + time;
  stopped = false; nodes = 0; killers = []; histTable = new Int32Array(4096);
  useTT = !opts.deterministic; if (useTT) ttInit();
  pathH = (opts.hashes || []).slice(-100); pathH.push(g.h1);

  const noiseAmp = opts.deterministic ? 0 : cfg.noise + AI_W.extraNoise * (1 - cfg.level / 130);
  for (const m of moves) m.noise = (Math.random() * 2 - 1) * noiseAmp;
  const maxDepth = opts.depth || cfg.depth;
  let best = null, bestScore = 0;
  scoreMoves(moves, 0, 0);
  for (let d = 1; d <= maxDepth; d++) {
    let bestNoisy = -INF, bestThis = null, rawBest = 0;
    for (const m of moves) {
      g.make(m); pathH.push(g.h1);
      const lower = bestNoisy === -INF ? -INF : bestNoisy - 2 * noiseAmp - 1;
      let sc = -negamax(g, d - 1, -INF, -lower, 1, true);
      pathH.pop(); g.unmake();
      if (stopped) break;
      m.raw = sc;
      if (sc + m.noise > bestNoisy) { bestNoisy = sc + m.noise; bestThis = m; rawBest = sc; }
    }
    if (stopped && best) break;
    if (bestThis) { best = bestThis; bestScore = rawBest; }
    if (stopped || Math.abs(rawBest) > MATE - 100) break;
    moves.sort((a, b) => (b === best ? 1 : 0) - (a === best ? 1 : 0) || (b.raw ?? -INF) - (a.raw ?? -INF));
  }
  return { move: best || moves[0], score: bestScore };
}

/* ---------------- Daily scenario ---------------- */
function mulberry32(a) {
  return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const DAILY_SETS = [
  ['R', 'N', 'P'], ['R', 'P', 'P'], ['Q', 'P', 'P'], ['R', 'B', 'P', 'P'], ['N', 'B', 'P', 'P'], ['R', 'R', 'P', 'P'],
  ['Q', 'N', 'P'], ['B', 'P', 'P', 'P'], ['N', 'P', 'P', 'P'], ['R', 'N', 'B', 'P', 'P'], ['Q', 'R', 'P', 'P'],
  ['R', 'B', 'N', 'P', 'P', 'P'], ['Q', 'B', 'P', 'P'], ['R', 'P', 'P', 'P'],
];
const PIECE_NAME = { Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' };

function dailyScenario(dateStr) {
  let seed = 0;
  for (const ch of dateStr) seed = Math.imul(seed ^ ch.charCodeAt(0), 2654435761) >>> 0;
  const rnd = mulberry32(seed);
  const set = DAILY_SETS[Math.floor(rnd() * DAILY_SETS.length)];
  const player = rnd() < 0.5 ? 'w' : 'b';
  const pick = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  for (let attempt = 0; attempt < 600; attempt++) {
    const b = [...Array(8)].map(() => Array(8).fill(null));
    const free = (r, c) => !b[r][c];
    const place = (p, rLo, rHi) => {
      for (let i = 0; i < 50; i++) { const r = pick(rLo, rHi), c = pick(0, 7); if (free(r, c)) { b[r][c] = p; return [r, c]; } }
      return null;
    };
    const kW = place('K', 0, 7), kB = place('k', 0, 7);
    if (!kW || !kB || Math.max(Math.abs(kW[0] - kB[0]), Math.abs(kW[1] - kB[1])) < 2) continue;
    let ok = true;
    for (const u of set) {
      if (u === 'P') { ok = place('P', 1, 6) && place('p', 1, 6) && ok; }
      else { ok = place(u, 0, 7) && place(u.toLowerCase(), 0, 7) && ok; }
    }
    if (!ok) continue;
    const st = { b, turn: player, castle: { K: false, Q: false, k: false, q: false }, ep: null, half: 0 };
    const g = new Game(); g.load(st);
    if (g.kingAttacked('w') || g.kingAttacked('b')) continue;
    if (g.legal().length < 4) continue;
    // Player to move should have a clear but not decisive edge
    const quick = think(st, { level: 100, depth: 2, deterministic: true, neutral: true }).score;
    if (quick < 60 || quick > 320) continue;
    const deep = think(st, { level: 100, depth: 4, deterministic: true, neutral: true }).score;
    if (deep < 70 || deep > 280) continue;
    // and the opponent must not have an immediate tactic after a quiet move: ensure deeper search agrees
    const counts = {};
    for (const u of set) counts[u] = (counts[u] || 0) + 1;
    const title = Object.entries(counts).sort((a, b) => 'QRBNP'.indexOf(a[0]) - 'QRBNP'.indexOf(b[0]))
      .map(([u, n]) => n > 1 ? `${n} ${PIECE_NAME[u]}s` : PIECE_NAME[u]).join(', ');
    return { date: dateStr, state: st, player, set, title, edge: deep, oppSeed: Math.floor(rnd() * 1e9) };
  }
  return null;
}

/* Worker entry point */
if (typeof window === 'undefined' && typeof self !== 'undefined' && typeof importScripts === 'function') {
  self.onmessage = e => {
    const d = e.data;
    if (d.type === 'daily') { self.postMessage({ type: 'daily', id: d.id, scenario: dailyScenario(d.date) }); return; }
    const r = think(d.state, d.opts);
    const m = r.move;
    self.postMessage({ type: 'move', id: d.id, score: r.score, move: m && { fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc, promo: m.promo || null } });
  };
}

/* ---------------- Chaos Chess: random but balanced armies ---------------- */
// rnd: function returning [0,1). Both sides get a king + 15 random pieces on their home ranks,
// with total material kept within one pawn of each other. Pawns only on the 2nd rank.
function chaosPosition(rnd) {
  const pickType = (allowPawn) => {
    const r = rnd();
    if (allowPawn && r < 0.30) return 'P';
    const t = allowPawn ? (r - 0.30) / 0.70 : r;
    return t < 0.17 ? 'Q' : t < 0.40 ? 'R' : t < 0.70 ? 'B' : 'N';
  };
  // Caps keep armies wild but within what Stockfish can handle (it crashes on e.g. 6+ bishops a side).
  const CAP = { Q: 3, R: 4, B: 4, N: 4, P: 8 };
  const army = () => {
    const count = { Q: 0, R: 0, B: 0, N: 0, P: 0 };
    const pick = allowPawn => { for (;;) { const u = pickType(allowPawn); if (count[u] < CAP[u]) { count[u]++; return u; } } };
    const kingFile = Math.floor(rnd() * 8);
    const back = [...Array(8)].map((_, i) => (i === kingFile ? 'K' : pick(false)));
    const front = [...Array(8)].map(() => pick(true));
    const value = back.concat(front).reduce((s, u) => s + VAL[u], 0);
    return { back, front, value };
  };
  const w = army();
  let bArmy = army();
  for (let i = 0; i < 500 && Math.abs(bArmy.value - w.value) > 100; i++) bArmy = army();
  const b = [...Array(8)].map(() => Array(8).fill(null));
  for (let c = 0; c < 8; c++) {
    b[7][c] = w.back[c]; b[6][c] = w.front[c];
    b[0][c] = bArmy.back[c].toLowerCase(); b[1][c] = bArmy.front[c].toLowerCase();
  }
  return { b, turn: 'w', castle: { K: false, Q: false, k: false, q: false }, ep: null, half: 0 };
}
function chaosDaily(dateStr) {
  let seed = 7;
  for (const ch of 'chaos-' + dateStr) seed = Math.imul(seed ^ ch.charCodeAt(0), 2654435761) >>> 0;
  const rnd = mulberry32(seed);
  const state = chaosPosition(rnd);
  return { date: dateStr, state, player: rnd() < 0.5 ? 'w' : 'b', oppSeed: Math.floor(rnd() * 1e9) };
}
