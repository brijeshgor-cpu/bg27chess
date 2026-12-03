/* BG27 Chess engine: rules, move generation, and a simple alpha-beta AI.
 * Board: b[r][c], r=0 is rank 8, c=0 is file a. Uppercase = white, lowercase = black.
 * Loaded by the page (rules) and as a Web Worker (AI search). */
'use strict';

const FILES = 'abcdefgh';
const KN = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
const KG = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
const DIAG = [[-1,-1],[-1,1],[1,-1],[1,1]];
const ORTH = [[-1,0],[1,0],[0,-1],[0,1]];
const inB = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const colorOf = p => (p === p.toUpperCase() ? 'w' : 'b');
const other = t => (t === 'w' ? 'b' : 'w');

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
  }

  load(s) {
    this.b = s.b.map(r => r.slice());
    this.turn = s.turn; this.castle = { ...s.castle }; this.ep = s.ep; this.half = s.half;
    this.stack = [];
  }

  snapshot() {
    return { b: this.b.map(r => r.slice()), turn: this.turn, castle: { ...this.castle }, ep: this.ep, half: this.half };
  }

  key() {
    const c = this.castle;
    return this.b.map(r => r.map(p => p || '.').join('')).join('/') + this.turn +
      (c.K ? 'K' : '') + (c.Q ? 'Q' : '') + (c.k ? 'k' : '') + (c.q ? 'q' : '') + (this.ep ? this.ep.join(',') : '-');
  }

  kingPos(t) {
    const k = t === 'w' ? 'K' : 'k';
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (this.b[r][c] === k) return [r, c];
    return null;
  }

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
      while (inB(a, d)) { const p = b[a][d]; if (p) { if (bq.includes(p)) return true; break; } a += dr; d += dc; }
    }
    for (const [dr, dc] of ORTH) {
      let a = r + dr, d = c + dc;
      while (inB(a, d)) { const p = b[a][d]; if (p) { if (rq.includes(p)) return true; break; } a += dr; d += dc; }
    }
    return false;
  }

  kingAttacked(t) { const k = this.kingPos(t); return k ? this.attacked(k[0], k[1], other(t)) : false; }
  inCheck() { return this.kingAttacked(this.turn); }

  pseudo() {
    const out = [], b = this.b, t = this.turn, opp = other(t);
    const add = (fr, fc, tr, tc, flag) => {
      const p = b[fr][fc], cap = flag === 'ep' ? (t === 'w' ? 'p' : 'P') : b[tr][tc];
      if ((p === 'P' && tr === 0) || (p === 'p' && tr === 7)) {
        for (const q of 'qrbn') out.push({ fr, fc, tr, tc, p, cap, promo: t === 'w' ? q.toUpperCase() : q });
      } else out.push({ fr, fc, tr, tc, p, cap, flag });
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
          if (r === row && c === 4 && !this.attacked(row, 4, opp)) {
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

  make(m) {
    const b = this.b, p = b[m.fr][m.fc];
    this.stack.push({ m, p, cap: b[m.tr][m.tc], castle: { ...this.castle }, ep: this.ep, half: this.half });
    b[m.tr][m.tc] = m.promo || p;
    b[m.fr][m.fc] = null;
    if (m.flag === 'ep') b[m.fr][m.tc] = null;
    else if (m.flag === 'OO') { b[m.tr][5] = b[m.tr][7]; b[m.tr][7] = null; }
    else if (m.flag === 'OOO') { b[m.tr][3] = b[m.tr][0]; b[m.tr][0] = null; }
    this.ep = m.flag === 'double' ? [(m.fr + m.tr) / 2, m.fc] : null;
    const cs = this.castle;
    if (p === 'K') cs.K = cs.Q = false;
    if (p === 'k') cs.k = cs.q = false;
    for (const [r, c] of [[m.fr, m.fc], [m.tr, m.tc]]) {
      if (r === 7 && c === 0) cs.Q = false; if (r === 7 && c === 7) cs.K = false;
      if (r === 0 && c === 0) cs.q = false; if (r === 0 && c === 7) cs.k = false;
    }
    this.half = (p === 'P' || p === 'p' || m.cap) ? 0 : this.half + 1;
    this.turn = other(this.turn);
  }

  unmake() {
    const u = this.stack.pop(), m = u.m, b = this.b;
    b[m.fr][m.fc] = u.p;
    b[m.tr][m.tc] = u.cap;
    if (m.flag === 'ep') b[m.fr][m.tc] = m.cap;
    else if (m.flag === 'OO') { b[m.tr][7] = b[m.tr][5]; b[m.tr][5] = null; }
    else if (m.flag === 'OOO') { b[m.tr][0] = b[m.tr][3]; b[m.tr][3] = null; }
    this.castle = u.castle; this.ep = u.ep; this.half = u.half;
    this.turn = other(this.turn);
  }

  san(m, legal) {
    let s;
    if (m.flag === 'OO') s = 'O-O';
    else if (m.flag === 'OOO') s = 'O-O-O';
    else {
      const u = m.p.toUpperCase(), to = FILES[m.tc] + (8 - m.tr);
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

/* ---------------- AI ---------------- */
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

const LEVELS = {
  1: { name: 'Beginner',     depth: 1, noise: 180, blunder: 0.25, quiesce: false, time: 400 },
  2: { name: 'Novice',       depth: 2, noise: 70,  blunder: 0.07, quiesce: true,  time: 800 },
  3: { name: 'Intermediate', depth: 3, noise: 25,  blunder: 0,    quiesce: true,  time: 1500 },
  4: { name: 'Advanced',     depth: 4, noise: 6,   blunder: 0,    quiesce: true,  time: 2500 },
  5: { name: 'Expert',       depth: 6, noise: 0,   blunder: 0,    quiesce: true,  time: 4000 },
};

function evaluate(g) {
  let s = 0, heavy = 0;
  const b = g.b;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = b[r][c];
    if (p && 'NBRQnbrq'.includes(p)) heavy += VAL[p.toUpperCase()];
  }
  const endgame = heavy <= 1600;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = b[r][c];
    if (!p) continue;
    const u = p.toUpperCase(), w = p === u;
    const idx = w ? r * 8 + c : (7 - r) * 8 + c;
    const v = VAL[u] + (u === 'K' && endgame ? PST.KE : PST[u])[idx];
    s += w ? v : -v;
  }
  return g.turn === 'w' ? s : -s;
}

const MATE = 100000;
let deadline = 0, stopped = false, nodes = 0, cfg = LEVELS[3];

function orderScore(m) {
  return (m.cap ? VAL[m.cap.toUpperCase()] * 10 - VAL[m.p.toUpperCase()] + 1000 : 0) + (m.promo ? 800 : 0);
}
function order(moves) { return moves.sort((a, b) => orderScore(b) - orderScore(a)); }
function tick() { if ((++nodes & 1023) === 0 && Date.now() > deadline) stopped = true; return stopped; }

function quiesce(g, alpha, beta, ply) {
  if (tick()) return 0;
  const stand = evaluate(g);
  if (!cfg.quiesce || ply > 30) return stand;
  if (stand >= beta) return beta;
  if (stand > alpha) alpha = stand;
  const me = g.turn;
  for (const m of order(g.pseudo().filter(m => m.cap || m.promo))) {
    g.make(m);
    if (g.kingAttacked(me)) { g.unmake(); continue; }
    const sc = -quiesce(g, -beta, -alpha, ply + 1);
    g.unmake();
    if (stopped) return 0;
    if (sc >= beta) return beta;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}

function negamax(g, depth, alpha, beta, ply) {
  if (tick()) return 0;
  if (g.half >= 100) return 0;
  if (depth <= 0) return quiesce(g, alpha, beta, ply);
  const me = g.turn;
  let legal = 0;
  for (const m of order(g.pseudo())) {
    g.make(m);
    if (g.kingAttacked(me)) { g.unmake(); continue; }
    legal++;
    const sc = -negamax(g, depth - 1, -beta, -alpha, ply + 1);
    g.unmake();
    if (stopped) return 0;
    if (sc >= beta) return beta;
    if (sc > alpha) alpha = sc;
  }
  if (!legal) return g.inCheck() ? -MATE + ply : 0;
  return alpha;
}

function think(state, level) {
  cfg = LEVELS[level] || LEVELS[3];
  const g = new Game();
  g.load(state);
  const moves = g.legal();
  if (!moves.length) return null;
  if (moves.length === 1 || Math.random() < cfg.blunder) return moves[Math.floor(Math.random() * moves.length)];
  deadline = Date.now() + cfg.time; stopped = false; nodes = 0;
  let best = null;
  order(moves);
  for (let d = 1; d <= cfg.depth; d++) {
    let alpha = -Infinity, bestThis = null;
    for (const m of moves) {
      g.make(m);
      let sc = -negamax(g, d - 1, -Infinity, -alpha + cfg.noise, 1);
      g.unmake();
      if (stopped) break;
      sc += (Math.random() * 2 - 1) * cfg.noise;
      m._score = sc;
      if (sc > alpha) { alpha = sc; bestThis = m; }
    }
    if (stopped && best) break;
    if (bestThis) best = bestThis;
    if (stopped || alpha > MATE - 100) break;
    // Search the best move first next iteration
    moves.sort((a, b) => (b._score ?? -Infinity) - (a._score ?? -Infinity));
  }
  return best || moves[0];
}

/* Worker entry point */
if (typeof window === 'undefined' && typeof self !== 'undefined' && typeof importScripts === 'function') {
  self.onmessage = e => {
    const m = think(e.data.state, e.data.level);
    self.postMessage(m && { fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc, promo: m.promo || null });
  };
}
