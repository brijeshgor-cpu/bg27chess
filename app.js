'use strict';
/* BG27 Chess UI */
const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
const VS = '︎'; // force text (not emoji) presentation
const $ = id => document.getElementById(id);

const settings = Object.assign({ level: 3, color: 'w', time: 10 },
  JSON.parse(localStorage.getItem('bg27-settings') || '{}'));
const record = Object.assign({ w: 0, d: 0, l: 0 }, JSON.parse(localStorage.getItem('bg27-record') || '{}'));

let game, me, level, history, keys, clocks, clockOn, started, over, selected, targets, lastMove, thinking, lastTick, animFrom;
let worker = null;

function makeWorker() {
  try { worker = new Worker('engine.js?v=85579fc'); worker.onmessage = e => onAIMove(e.data); worker.onerror = () => { worker = null; if (thinking) { thinking = false; aiTurn(); } }; }
  catch { worker = null; }
}
makeWorker();

function newGame() {
  if (worker && thinking) { worker.terminate(); makeWorker(); }
  game = new Game();
  level = settings.level;
  me = settings.color === 'r' ? (Math.random() < .5 ? 'w' : 'b') : settings.color;
  history = []; keys = [game.key()];
  clockOn = settings.time > 0;
  clocks = { w: settings.time * 60000, b: settings.time * 60000 };
  started = false; over = null; selected = null; targets = []; lastMove = null; thinking = false; animFrom = null;
  $('aiSub').textContent = `${LEVELS[level].name} · Level ${level}`;
  render();
  if (game.turn !== me) setTimeout(aiTurn, 400);
}

/* ---------- Rendering ---------- */
function pieceEl(p) {
  const s = document.createElement('div');
  s.className = 'piece ' + colorOf(p);
  const g = document.createElement('span');
  g.textContent = GLYPH[p.toUpperCase()] + VS;
  s.appendChild(g);
  return s;
}

function render() {
  const board = $('board'), flip = me === 'b';
  board.innerHTML = '';
  const legal = targets.map(m => m.tr * 8 + m.tc);
  const checkSq = game.inCheck() ? game.kingPos(game.turn) : null;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    const r = flip ? 7 - i : i, c = flip ? 7 - j : j;
    const sq = document.createElement('div');
    sq.className = 'sq ' + ((r + c) % 2 ? 'dark' : 'light');
    sq.dataset.r = r; sq.dataset.c = c;
    if (lastMove && ((lastMove.fr === r && lastMove.fc === c) || (lastMove.tr === r && lastMove.tc === c))) sq.classList.add('last');
    if (selected && selected[0] === r && selected[1] === c) sq.classList.add('sel');
    if (checkSq && checkSq[0] === r && checkSq[1] === c) sq.classList.add('check');
    const p = game.b[r][c];
    if (legal.includes(r * 8 + c)) sq.classList.add(p ? 'capture' : 'move');
    if (p) {
      const el = pieceEl(p);
      if (animFrom && lastMove && lastMove.tr === r && lastMove.tc === c) {
        const dr = (animFrom[0] - r) * (flip ? -1 : 1), dc = (animFrom[1] - c) * (flip ? -1 : 1);
        el.classList.add('anim');
        el.style.transform = `translate(${dc * 100}%, ${dr * 100}%)`;
        requestAnimationFrame(() => requestAnimationFrame(() => { el.classList.remove('anim'); el.style.transform = ''; }));
      }
      sq.appendChild(el);
    }
    board.appendChild(sq);
  }
  animFrom = null;
  $('ranks').innerHTML = [...Array(8)].map((_, i) => `<div>${flip ? i + 1 : 8 - i}</div>`).join('');
  $('files').innerHTML = [...Array(8)].map((_, i) => `<div>${FILES[flip ? 7 - i : i]}</div>`).join('');
  renderStatus();
  renderClocks();
}

function renderStatus() {
  const sub = $('youSub'), st = $('youStatus');
  const yourTurn = !over && game.turn === me;
  sub.classList.toggle('waiting', !yourTurn);
  st.className = '';
  if (over) st.textContent = 'Game over';
  else if (yourTurn) st.textContent = game.inCheck() ? 'Your turn · Check!' : 'Your turn';
  else { st.textContent = 'Computer thinking'; st.className = 'thinking'; }
  // captured material
  const start = { P: 8, N: 2, B: 2, R: 2, Q: 1 }, cnt = { w: {}, b: {} };
  for (const row of game.b) for (const p of row) if (p) { const t = colorOf(p), u = p.toUpperCase(); cnt[t][u] = (cnt[t][u] || 0) + 1; }
  const capturedBy = t => { // pieces of the opponent that t has taken
    const o = other(t); let s = '', v = 0;
    for (const u of 'QRBNP') { const n = Math.max(0, start[u] - (cnt[o][u] || 0)); s += (GLYPH[u] + VS).repeat(n); v += n * VAL[u]; }
    return { s, v };
  };
  const mine = capturedBy(me), theirs = capturedBy(other(me));
  const diff = Math.round((mine.v - theirs.v) / 100);
  $('capBottom').innerHTML = mine.s + (diff > 0 ? `<span class="adv">+${diff}</span>` : '');
  $('capTop').innerHTML = theirs.s + (diff < 0 ? `<span class="adv">+${-diff}</span>` : '');
}

const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
function renderClocks() {
  const ai = other(me), top = $('clockTop'), bot = $('clockBottom');
  if (!clockOn) { top.textContent = bot.textContent = '--:--'; }
  else { top.textContent = fmt(clocks[ai]); bot.textContent = fmt(clocks[me]); }
  top.classList.toggle('active', !over && game.turn === ai);
  bot.classList.toggle('active', !over && game.turn === me);
  top.classList.toggle('low', clockOn && clocks[ai] < 30000);
  bot.classList.toggle('low', clockOn && clocks[me] < 30000);
  top.classList.toggle('off', !clockOn); bot.classList.toggle('off', !clockOn);
}

setInterval(() => {
  const now = performance.now();
  if (clockOn && started && !over) {
    clocks[game.turn] -= now - lastTick;
    if (clocks[game.turn] <= 0) {
      clocks[game.turn] = 0;
      const loser = game.turn;
      if (worker && thinking) { worker.terminate(); makeWorker(); thinking = false; }
      finish(loser === me ? 'l' : 'w', 'Time out', loser === me ? 'You ran out of time.' : 'The computer ran out of time.');
    }
    renderClocks();
  }
  lastTick = now;
}, 100);

/* ---------- Input ---------- */
$('board').addEventListener('click', e => {
  const sq = e.target.closest('.sq');
  if (!sq || over || thinking || game.turn !== me) return;
  const r = +sq.dataset.r, c = +sq.dataset.c, p = game.b[r][c];
  const hits = targets.filter(m => m.tr === r && m.tc === c);
  if (hits.length) {
    if (hits.length > 1) return askPromotion(hits);
    return playerMove(hits[0]);
  }
  if (p && colorOf(p) === me && !(selected && selected[0] === r && selected[1] === c)) {
    selected = [r, c];
    targets = game.legal().filter(m => m.fr === r && m.fc === c);
  } else { selected = null; targets = []; }
  render();
});

function askPromotion(moves) {
  const box = $('promoChoices');
  box.innerHTML = '';
  for (const u of 'QRBN') {
    const m = moves.find(x => x.promo.toUpperCase() === u);
    const b = document.createElement('button');
    b.appendChild(pieceEl(me === 'w' ? u : u.toLowerCase()));
    b.onclick = () => { $('promoModal').hidden = true; playerMove(m); };
    box.appendChild(b);
  }
  $('promoModal').hidden = false;
}

function playerMove(m) { commit(m); if (!over) setTimeout(aiTurn, 250); }

function commit(m) {
  const legal = game.legal();
  const san = game.san(m, legal);
  history.push({ m, san, snap: game.snapshot(), clocks: { ...clocks } });
  game.make(m);
  game.stack = [];
  keys.push(game.key());
  if (!started) { started = true; lastTick = performance.now(); }
  lastMove = m; animFrom = [m.fr, m.fc]; selected = null; targets = [];
  render();
  checkEnd();
}

function checkEnd() {
  const moves = game.legal();
  const mover = other(game.turn);
  if (!moves.length) {
    if (game.inCheck()) finish(mover === me ? 'w' : 'l', 'Checkmate', mover === me ? 'You won — nice game!' : 'The computer delivered checkmate.');
    else finish('d', 'Stalemate', 'No legal moves — it’s a draw.');
  } else if (game.half >= 100) finish('d', 'Draw', '50-move rule.');
  else if (keys.filter(k => k === keys[keys.length - 1]).length >= 3) finish('d', 'Draw', 'Threefold repetition.');
  else if (game.insufficient()) finish('d', 'Draw', 'Insufficient material.');
}

function finish(result, title, text) {
  over = result;
  record[result]++;
  localStorage.setItem('bg27-record', JSON.stringify(record));
  $('overIcon').textContent = result === 'w' ? '🏆' : result === 'l' ? '♚' : '½';
  $('overTitle').textContent = title;
  $('overText').textContent = text;
  render();
  setTimeout(() => { $('overModal').hidden = false; }, 450);
}

/* ---------- AI ---------- */
function aiTurn() {
  if (over || game.turn === me || thinking) return;
  thinking = true; renderStatus();
  const t0 = performance.now(), payload = { state: game.snapshot(), level };
  const done = mv => {
    const wait = Math.max(0, 450 - (performance.now() - t0));
    setTimeout(() => onAIMove(mv), wait);
  };
  if (worker) { worker._done = done; worker.onmessage = e => worker._done(e.data); worker.postMessage(payload); }
  else setTimeout(() => { const m = think(payload.state, level); done(m && { fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc, promo: m.promo || null }); }, 30);
}

function onAIMove(mv) {
  if (!thinking) return;
  thinking = false;
  if (over || !mv) return render();
  const m = game.legal().find(x => x.fr === mv.fr && x.fc === mv.fc && x.tr === mv.tr && x.tc === mv.tc && (x.promo || null) === mv.promo);
  if (m) commit(m); else render();
}

/* ---------- Undo ---------- */
$('btnUndo').onclick = () => {
  if (!history.length) return toast('Nothing to undo');
  if (over && !$('overModal').hidden) return;
  if (worker && thinking) { worker.terminate(); makeWorker(); thinking = false; }
  // roll back to the most recent position where it was your move
  let h;
  do { h = history.pop(); keys.pop(); } while (history.length && h.snap.turn !== me);
  if (h.snap.turn !== me) { newGame(); return; }
  game.load(h.snap); clocks = h.clocks;
  if (over) { record[over] = Math.max(0, record[over] - 1); localStorage.setItem('bg27-record', JSON.stringify(record)); over = null; }
  const prev = history[history.length - 1];
  lastMove = prev ? prev.m : null; selected = null; targets = [];
  render();
};

/* ---------- Settings & stats ---------- */
function bindSeg(id, key, parse) {
  const seg = $(id);
  const paint = () => [...seg.children].forEach(b => b.classList.toggle('on', parse(b.dataset.v) === settings[key]));
  seg.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    settings[key] = parse(b.dataset.v);
    localStorage.setItem('bg27-settings', JSON.stringify(settings));
    paint(); if (key === 'level') $('levelName').textContent = LEVELS[settings.level].name;
  };
  paint();
}
$('levelSeg').innerHTML = [1, 2, 3, 4, 5].map(n => `<button data-v="${n}">${n}</button>`).join('');
bindSeg('levelSeg', 'level', Number);
bindSeg('colorSeg', 'color', String);
bindSeg('timeSeg', 'time', Number);
$('levelName').textContent = LEVELS[settings.level].name;

$('btnSettings').onclick = () => { $('settingsModal').hidden = false; };
$('btnNew').onclick = () => {
  if (started && !over && history.length > 1 && !confirm('Abandon the current game? It will count as a loss.')) return;
  if (started && !over && history.length > 1) { record.l++; localStorage.setItem('bg27-record', JSON.stringify(record)); }
  $('settingsModal').hidden = true; newGame();
};
$('btnResign').onclick = () => {
  if (over) return toast('Game is already over');
  if (!confirm('Resign this game?')) return;
  $('settingsModal').hidden = true;
  if (worker && thinking) { worker.terminate(); makeWorker(); thinking = false; }
  finish('l', 'You resigned', 'The computer wins this one.');
};
$('btnAgain').onclick = () => { $('overModal').hidden = true; newGame(); };

$('btnStats').onclick = () => {
  $('stW').textContent = record.w; $('stD').textContent = record.d; $('stL').textContent = record.l;
  const list = $('moveList'); list.innerHTML = '';
  for (let i = 0; i < history.length; i += 2) {
    const li = document.createElement('li');
    li.innerHTML = `<span>${history[i].san}</span>${history[i + 1] ? `<span>${history[i + 1].san}</span>` : ''}`;
    list.appendChild(li);
  }
  const mat = { w: 0, b: 0 };
  for (const row of game.b) for (const p of row) if (p) mat[colorOf(p)] += VAL[p.toUpperCase()];
  const d = Math.round((mat[me] - mat[other(me)]) / 100);
  $('materialLine').textContent = `Playing ${me === 'w' ? 'White' : 'Black'} vs ${LEVELS[level].name} (Level ${level}) · Material: ${d > 0 ? '+' + d + ' you' : d < 0 ? '+' + -d + ' computer' : 'even'}`;
  $('statsModal').hidden = false;
  list.scrollTop = list.scrollHeight;
};
$('btnCopyPgn').onclick = () => {
  let pgn = `[Event "BG27 Chess"]\n[White "${me === 'w' ? 'You' : 'Computer L' + level}"]\n[Black "${me === 'b' ? 'You' : 'Computer L' + level}"]\n\n`;
  history.forEach((h, i) => { pgn += (i % 2 === 0 ? `${i / 2 + 1}. ` : '') + h.san + ' '; });
  navigator.clipboard?.writeText(pgn.trim()).then(() => toast('PGN copied'), () => toast('Copy failed'));
};
$('btnResetStats').onclick = () => {
  if (!confirm('Reset your win/draw/loss record?')) return;
  Object.assign(record, { w: 0, d: 0, l: 0 }); localStorage.setItem('bg27-record', JSON.stringify(record));
  $('btnStats').onclick();
};

document.querySelectorAll('.modal').forEach(m => {
  m.addEventListener('click', e => {
    if (e.target === m && m.id !== 'promoModal') m.hidden = true;
    if (e.target.closest('[data-close]')) m.hidden = true;
  });
});

let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 1600); }

lastTick = performance.now();
newGame();
