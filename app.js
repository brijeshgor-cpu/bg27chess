'use strict';
/* BG27 Chess app: menu, career, daily challenge, free play, saving */
const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
const VS = '︎';
const $ = id => document.getElementById(id);
const DAILY_LEVEL = 45, DAILY_CHAOS_LEVEL = 40;
const isCasual = m => m === 'free' || m === 'chaos';
const isDaily = m => m === 'daily' || m === 'dailyChaos';
const MODE_NAME = { career: 'Career', free: 'Free play', chaos: 'Chaos Chess', daily: 'Daily challenge', dailyChaos: 'Daily Chaos' };
const ENGINE_URL = 'engine.js?v=17';

/* ---------------- Storage ---------------- */
const load = (k, d) => { try { return Object.assign(d, JSON.parse(localStorage.getItem(k) || '{}')); } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const settings = load('bg27-settings', { board: 'blue', pieces: 'classic' });
const progress = load('bg27-progress', { unlocked: 1, beaten: {}, w: 0, d: 0, l: 0 });
const daily = load('bg27-daily', { solved: {}, cache: {}, chaos: {} });
daily.chaos = daily.chaos || {};
const saveSettings = () => save('bg27-settings', settings);
const saveProgress = () => save('bg27-progress', progress);
const saveDaily = () => save('bg27-daily', daily);

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function dailyStreak() {
  const d = new Date();
  if (!daily.solved[today()]) d.setDate(d.getDate() - 1);
  let n = 0;
  for (;;) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (!daily.solved[k]) return n;
    n++; d.setDate(d.getDate() - 1);
  }
}

/* ---------------- Worker ---------------- */
let worker = null, reqId = 0;
const pending = new Map();
function makeWorker() {
  try {
    worker = new Worker(ENGINE_URL);
    worker.onmessage = e => { const cb = pending.get(e.data.id); if (cb) { pending.delete(e.data.id); cb(e.data); } };
    worker.onerror = () => { worker = null; const cbs = [...pending.entries()]; pending.clear(); cbs.forEach(([, cb]) => cb(null)); };
  } catch { worker = null; }
}
function resetWorker() { if (worker) worker.terminate(); pending.clear(); makeWorker(); sfStop(); }

/* ---------------- Stockfish (levels 61–100 and hints) ---------------- */
const SF_URL = 'engine/stockfish/stockfish-19-lite-single.js';
const SF_FROM = 61;
let sfBadGame = null; // a game whose position crashed Stockfish: it uses the built-in engine from then on
let sf = null, sfReady = null, sfFailed = false, sfResolve = null, sfScore = 0, sfQueue = Promise.resolve();
function sfInit() {
  if (sfReady) return sfReady;
  sfReady = new Promise(resolve => {
    let done = false;
    const finish = ok => { if (!done) { done = true; if (!ok) sfFailed = true; resolve(ok); } };
    const timer = setTimeout(() => finish(false), 20000);
    try {
      sf = new Worker(SF_URL);
      sf.onmessage = e => {
        const line = typeof e.data === 'string' ? e.data : '';
        if (line === 'readyok') { clearTimeout(timer); finish(true); }
        const sc = /score (cp|mate) (-?\d+)/.exec(line);
        if (sc) sfScore = sc[1] === 'cp' ? +sc[2] : (+sc[2] > 0 ? 99999 : -99999);
        const bm = /^bestmove (\S+)/.exec(line);
        if (bm && sfResolve) { const r = sfResolve; sfResolve = null; r({ move: bm[1], score: sfScore }); }
      };
      sf.onerror = ev => {
        if (ev && ev.preventDefault) ev.preventDefault();
        clearTimeout(timer); finish(false);
        sfBadGame = game;
        sfRestart(); // crashed: this move falls back to the built-in engine, Stockfish reloads for the next one
      };
      sf.postMessage('uci'); sf.postMessage('isready');
    } catch { clearTimeout(timer); finish(false); }
  });
  return sfReady;
}
function sfStop() { if (sf && sfResolve) sf.postMessage('stop'); }
function sfRestart() {
  try { if (sf) sf.terminate(); } catch {}
  sf = null; sfReady = null; sfQueue = Promise.resolve();
  if (sfResolve) { const r = sfResolve; sfResolve = null; r(null); }
}
// pos: 'startpos' or 'fen ...'; moves: coordinate moves from that position. elo 0 = full strength.
function sfGo({ pos, moves, elo, movetime }) {
  return sfInit().then(ok => {
    if (!ok) return null;
    const run = () => new Promise(resolve => {
      if (sfFailed) return resolve(null);
      const guard = setTimeout(() => { if (sfResolve === wrapped) sfRestart(); }, movetime + 5000);
      const wrapped = v => { clearTimeout(guard); resolve(v); };
      sfResolve = wrapped; sfScore = 0;
      sf.postMessage(`setoption name UCI_LimitStrength value ${elo ? 'true' : 'false'}`);
      if (elo) sf.postMessage(`setoption name UCI_Elo value ${elo}`);
      sf.postMessage(`position ${pos}${moves.length ? ' moves ' + moves.join(' ') : ''}`);
      sf.postMessage(`go movetime ${movetime}`);
    });
    return (sfQueue = sfQueue.then(run, run));
  });
}
function toFEN(s) {
  const rows = s.b.map(r => { let o = '', n = 0; for (const p of r) { if (!p) n++; else { if (n) o += n; n = 0; o += p; } } return o + (n || ''); }).join('/');
  const c = s.castle, cs = (c.K ? 'K' : '') + (c.Q ? 'Q' : '') + (c.k ? 'k' : '') + (c.q ? 'q' : '');
  return `${rows} ${s.turn} ${cs || '-'} ${s.ep ? sqName(s.ep[0], s.ep[1]) : '-'} ${s.half || 0} 1`;
}
const sfPos = () => cur.start ? 'fen ' + toFEN(cur.start) : 'startpos';
const sfLine = () => history.map(h => moveCoord(h.m));
// Level 61 ≈ 1750 Elo (≈ built-in level 60) rising to ≈ 3000 at 99; level 100 = full strength.
function sfElo(L) { return L >= 100 ? 0 : Math.round(1750 + (L - SF_FROM) * (3000 - 1750) / (99 - SF_FROM)); }
function sfMovetime(L) { return L >= 100 ? 2500 : 500 + (L - SF_FROM) * 40; }
function usesStockfish(L) { return L >= SF_FROM && !sfFailed && sfBadGame !== game; }
function ask(msg) {
  return new Promise(resolve => {
    if (worker) { const id = ++reqId; pending.set(id, d => resolve(d || fallback(msg))); worker.postMessage({ ...msg, id }); }
    else setTimeout(() => resolve(fallback(msg)), 20);
  });
}
function fallback(msg) {
  if (msg.type === 'daily') return { scenario: dailyScenario(msg.date) };
  const r = think(msg.state, msg.opts), m = r.move;
  return { score: r.score, move: m && { fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc, promo: m.promo || null } };
}
makeWorker();

/* ---------------- Navigation ---------------- */
function show(screen) {
  for (const s of ['menuScreen', 'listScreen', 'gameScreen']) $(s).hidden = s !== screen;
  window.scrollTo(0, 0);
}
document.querySelectorAll('[data-nav="menu"]').forEach(b => b.onclick = showMenu);
document.querySelectorAll('[data-open]').forEach(b => b.onclick = () => (b.dataset.open === 'settings' ? openSettings() : openStats()));
document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => {
  if ((e.target === m && m.id !== 'promoModal' && m.id !== 'overModal') || e.target.closest('[data-close]')) m.hidden = true;
}));

/* ---------------- Menu ---------------- */
function showMenu() {
  pauseGame();
  const saved = loadCurrent();
  $('mContinue').hidden = !saved;
  if (saved) {
    const o = oppFor(saved);
    $('mContEmoji').textContent = o.emoji;
    $('mContSub').textContent = isDaily(saved.mode) ? `${MODE_NAME[saved.mode]} vs ${o.name}` :
      `${MODE_NAME[saved.mode]} · Level ${o.level} ${o.name} · ${Math.ceil(saved.moves.length / 2)} moves`;
  }
  const beaten = Object.keys(progress.beaten).length;
  const next = OPPONENTS[Math.min(progress.unlocked, 100) - 1];
  $('mCareerEmoji').textContent = beaten >= 100 ? '🏆' : next.emoji;
  $('mCareerSub').textContent = beaten >= 100 ? 'Champion! All 100 opponents beaten.' : `Level ${next.level}/100 · Next: ${next.name}`;
  $('mCareerBar').style.width = `${beaten}%`;
  const solved = !!daily.solved[today()], streak = dailyStreak();
  $('mDailySub').textContent = solved ? 'Solved today. Come back tomorrow!' : 'Same pieces each, better position. Win it!';
  $('mDailyBadge').textContent = solved ? `✓ 🔥 ${streak}` : streak ? `🔥 ${streak}` : 'New';
  $('mDailyBadge').classList.toggle('done', solved);
  const cSolved = !!daily.chaos[today()];
  $('mDailyChaosBadge').textContent = cSolved ? '✓ Solved' : 'New';
  $('mDailyChaosBadge').classList.toggle('done', cSolved);
  show('menuScreen');
}
$('mContinue').onclick = () => { const s = loadCurrent(); if (s) resumeGame(s); };
$('mCareer').onclick = () => showList('career');
$('mFree').onclick = () => showList('free');
$('mChaos').onclick = () => showList('chaos');
$('mDailyChaos').onclick = openDailyChaos;
$('mDaily').onclick = openDaily;

/* ---------------- Opponent list ---------------- */
let listMode = 'career';
function showList(mode) {
  listMode = mode;
  $('listTitle').textContent = mode === 'career' ? 'Career' : mode === 'chaos' ? 'Chaos Chess' : 'Free Play';
  const beaten = Object.keys(progress.beaten).length;
  $('listProgressText').textContent = mode === 'career'
    ? `${beaten} of 100 opponents beaten. Win to unlock the next level.`
    : mode === 'chaos' ? 'Random armies every game. Pick any unlocked opponent; results don’t affect your career.'
    : 'Pick any unlocked opponent. Results don’t affect your career.';
  $('listBar').style.width = `${beaten}%`;
  const box = $('oppList'); box.innerHTML = '';
  for (let t = 0; t < 10; t++) {
    const h = document.createElement('div'); h.className = 'tier-title'; h.textContent = `${TIERS[t]} · ${t * 10 + 1}–${t * 10 + 10}`;
    const grid = document.createElement('div'); grid.className = 'tier-grid';
    for (const o of OPPONENTS.slice(t * 10, t * 10 + 10)) {
      const locked = o.level > progress.unlocked, isBeaten = progress.beaten[o.level], isNext = o.level === progress.unlocked && !isBeaten;
      const el = document.createElement('button');
      el.className = 'opp' + (locked ? ' locked' : '') + (isBeaten ? ' beaten' : '') + (isNext && mode === 'career' ? ' next' : '');
      el.innerHTML = `<div class="oe">${locked ? '🔒' : o.emoji}</div><div><div class="on">${locked ? '???' : o.name}</div><div class="os">${STYLES[o.style].label}</div></div><div class="ol">${isBeaten ? '✓ ' : ''}${o.level}</div>`;
      el.onclick = () => locked ? toast(`Beat level ${progress.unlocked} to unlock`) : openIntro(o, mode);
      grid.appendChild(el);
    }
    box.append(h, grid);
  }
  show('listScreen');
  const nx = box.querySelector('.opp.next');
  if (nx) setTimeout(() => nx.scrollIntoView({ block: 'center' }), 50);
}

/* ---------------- Intro modal ---------------- */
let introAction = null, introColor = 'w';
function paintColorSeg() { [...$('introColor').children].forEach(b => b.classList.toggle('on', b.dataset.v === introColor)); }
$('introColor').onclick = e => { const b = e.target.closest('button'); if (b) { introColor = b.dataset.v; paintColorSeg(); } };

function openIntro(o, mode) {
  $('introEmoji').textContent = o.emoji;
  $('introLevel').textContent = `Level ${o.level} · ${o.tier}`;
  $('introName').textContent = o.name;
  $('introStyle').textContent = STYLES[o.style].label;
  $('introBio').textContent = `${o.bio} ${STYLES[o.style].desc}` +
    (o.level >= SF_FROM ? ` Powered by Stockfish${o.level >= 100 ? ' at full strength' : `, about ${sfElo(o.level)} Elo`}.` : '');
  $('introBoard').hidden = true;
  $('introColorWrap').hidden = false;
  introColor = settings.lastColor || 'w'; paintColorSeg();
  $('introNote').textContent = mode === 'career'
    ? (progress.beaten[o.level] ? 'Already beaten: this rematch won’t change your career.' : 'Win to unlock the next opponent.')
    : mode === 'chaos' ? 'Chaos Chess: both sides get a random (but balanced) army. Undo and unlimited hints allowed.'
    : 'Free play: undo is allowed and nothing is recorded in your career.';
  $('introPlay').textContent = 'Play';
  introAction = () => {
    settings.lastColor = introColor; saveSettings();
    const me = introColor === 'r' ? (Math.random() < .5 ? 'w' : 'b') : introColor;
    startGame({ mode, level: o.level, me });
  };
  $('introModal').hidden = false;
}
$('introPlay').onclick = () => {
  const cur = loadCurrent();
  if (cur && !confirm('You have a game in progress. Abandon it and start this one?')) return;
  $('introModal').hidden = true; introAction();
};

/* ---------------- Daily ---------------- */
function dailyOpponent(seed, mode = 'daily') {
  if (mode === 'dailyChaos') return { ...OPPONENTS[30 + (seed % 30)], level: DAILY_CHAOS_LEVEL, tier: 'Daily Chaos' };
  return { ...OPPONENTS[40 + (seed % 30)], level: DAILY_LEVEL, tier: 'Daily Challenge' };
}
function oppFor(s) { return isDaily(s.mode) ? dailyOpponent(s.dailyOpp, s.mode) : OPPONENTS[s.level - 1]; }
function openDailyChaos() {
  const date = today(), sc = chaosDaily(date), o = dailyOpponent(sc.oppSeed, 'dailyChaos');
  $('introEmoji').textContent = '🎲';
  $('introLevel').textContent = `Daily Chaos · ${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`;
  $('introName').textContent = 'Today’s chaos board';
  $('introStyle').textContent = `vs ${o.emoji} ${o.name}`;
  $('introBio').textContent = 'Random armies, normal rules. Everyone gets the same board today. Win to solve it. A draw counts as a fail.';
  $('introColorWrap').hidden = true;
  $('introBoard').hidden = false;
  drawBoard($('introBoard'), sc.state.b, sc.player === 'b', null);
  const solved = daily.chaos[date];
  $('introNote').textContent = `You play ${sc.player === 'w' ? 'White and move first' : 'Black'}.` + (solved ? ' Already solved today ✓.' : '');
  $('introPlay').textContent = solved ? 'Play again' : 'Start';
  introAction = () => startGame({ mode: 'dailyChaos', level: DAILY_CHAOS_LEVEL, me: sc.player, start: sc.state, dailyDate: date, dailyOpp: sc.oppSeed });
  $('introModal').hidden = false;
}
async function getDaily(date) {
  if (daily.cache[date]) return daily.cache[date];
  toast('Setting up today’s challenge…');
  const r = await ask({ type: 'daily', date });
  if (!r || !r.scenario) return null;
  daily.cache = { [date]: r.scenario }; saveDaily();
  return r.scenario;
}
async function openDaily() {
  const date = today();
  const sc = await getDaily(date);
  if (!sc) return toast('Could not create today’s challenge');
  const o = dailyOpponent(sc.oppSeed);
  $('introEmoji').textContent = '🧩';
  $('introLevel').textContent = `Daily Challenge · ${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`;
  $('introName').textContent = `King + ${sc.title}`;
  $('introStyle').textContent = `vs ${o.emoji} ${o.name}`;
  $('introBio').textContent = 'Both sides have exactly the same pieces, but your position is better and it’s your move. You must WIN. A draw counts as a fail.';
  $('introColorWrap').hidden = true;
  $('introBoard').hidden = false;
  drawBoard($('introBoard'), sc.state.b, sc.player === 'b', null);
  const solved = daily.solved[date];
  $('introNote').textContent = `You play ${sc.player === 'w' ? 'White' : 'Black'}.` + (solved ? ' Already solved today ✓. Play again for fun.' : '');
  $('introPlay').textContent = solved ? 'Play again' : 'Start challenge';
  introAction = () => startGame({ mode: 'daily', level: DAILY_LEVEL, me: sc.player, start: sc.state, dailyDate: date, dailyOpp: sc.oppSeed });
  $('introModal').hidden = false;
}

/* ---------------- Game state ---------------- */
let cur = null;           // { mode, level, me, start, dailyDate, dailyOpp, opp }
let game, history, keys, clocks, clockOn, started, over, selected, targets, lastMove, thinking, lastTick, animFrom, lastQuipAt = 0;
let hintMove = null, hintBusy = false, hintSan = '';
const HINTS_PER_GAME = 3;

function loadCurrent() { try { return JSON.parse(localStorage.getItem('bg27-current')); } catch { return null; } }
function saveCurrent() {
  if (!cur || over) { localStorage.removeItem('bg27-current'); return; }
  save('bg27-current', { mode: cur.mode, level: cur.level, me: cur.me, start: cur.start || null, dailyDate: cur.dailyDate, dailyOpp: cur.dailyOpp,
    moves: history.map(h => moveCoord(h.m)), clocks, clockOn, time: cur.time, hints: cur.hints || 0 });
}

function startGame(opts) {
  resetWorker();
  cur = { ...opts, time: 0, hints: 0 }; // no clocks
  if (cur.mode === 'chaos' && !cur.start) cur.start = chaosPosition(Math.random);
  hintMove = null; hintBusy = false;
  cur.opp = oppFor(cur);
  game = new Game();
  if (cur.start) game.load(cur.start);
  history = []; keys = [game.key()];
  clockOn = cur.time > 0;
  clocks = { w: cur.time * 60000, b: cur.time * 60000 };
  started = false; over = null; selected = null; targets = []; lastMove = null; thinking = false; animFrom = null;
  setupGameScreen();
  saveCurrent();
  render();
  show('gameScreen');
  say(quip('start', cur.opp.style), true);
  if (game.turn !== cur.me) setTimeout(aiTurn, 600);
}

function resumeGame(s) {
  resetWorker();
  cur = { mode: s.mode, level: s.level, me: s.me, start: s.start, dailyDate: s.dailyDate, dailyOpp: s.dailyOpp, time: s.time, hints: s.hints || 0 };
  hintMove = null; hintBusy = false;
  cur.opp = oppFor(cur);
  game = new Game();
  if (cur.start) game.load(cur.start);
  history = []; keys = [game.key()];
  for (const mc of s.moves) {
    const m = game.legal().find(x => moveCoord(x) === mc);
    if (!m) break;
    const san = game.san(m, game.legal());
    history.push({ m, san, snap: game.snapshot(), clocks: { ...s.clocks }, h1: game.h1 });
    game.make(m); game.stack = []; keys.push(game.key());
  }
  clockOn = false; clocks = s.clocks;
  started = history.length > 0; over = null; selected = null; targets = []; thinking = false; animFrom = null;
  lastMove = history.length ? history[history.length - 1].m : null;
  lastTick = performance.now();
  setupGameScreen();
  render();
  show('gameScreen');
  if (game.turn !== cur.me) setTimeout(aiTurn, 400);
}

function pauseGame() {
  if (thinking) { resetWorker(); thinking = false; }
  if (cur && !over) saveCurrent();
  started = false; // clocks stop while away; resumeGame restarts them
}

function setupGameScreen() {
  if (cur.level >= SF_FROM) sfInit(); // warm up Stockfish
  const o = cur.opp;
  $('aiEmoji').textContent = o.emoji;
  $('aiName').textContent = o.name;
  $('aiSub').textContent = `${isDaily(cur.mode) ? 'Daily' : 'Level ' + o.level} · ${STYLES[o.style].label}`;
  $('modeTag').textContent = { career: `CAREER · LEVEL ${o.level} / 100`, daily: 'DAILY CHALLENGE · WIN TO SOLVE', dailyChaos: 'DAILY CHAOS · WIN TO SOLVE',
    chaos: 'CHAOS CHESS · RANDOM ARMIES', free: 'FREE PLAY' }[cur.mode];
  $('bubble').hidden = true;
}

$('btnBack').onclick = showMenu;

/* ---------------- Rendering ---------------- */
const HOLLOW = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙' };
function pieceEl(p) {
  const s = document.createElement('div');
  s.className = 'piece ' + colorOf(p);
  const u = p.toUpperCase();
  if (settings.pieces === 'obsidian') {
    const img = document.createElement('img');
    img.src = `pieces/obsidian/${colorOf(p)}${u}.svg`; img.alt = ''; img.draggable = false;
    s.classList.add('img'); s.appendChild(img);
  } else if (settings.pieces === 'outline' && p === u) {
    s.classList.add('hollow'); s.dataset.under = GLYPH[u] + VS; s.textContent = HOLLOW[u] + VS;
  } else s.textContent = GLYPH[u] + VS;
  return s;
}

function drawBoard(el, b, flip, opts) {
  el.innerHTML = '';
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    const r = flip ? 7 - i : i, c = flip ? 7 - j : j;
    const sq = document.createElement('div');
    sq.className = 'sq ' + ((r + c) % 2 ? 'dark' : 'light');
    sq.dataset.r = r; sq.dataset.c = c;
    const p = b[r][c];
    if (opts) opts.decorate(sq, r, c, p);
    if (p) {
      const pe = pieceEl(p);
      if (opts && opts.anim) opts.anim(pe, r, c);
      sq.appendChild(pe);
    }
    el.appendChild(sq);
  }
}

function render() {
  const flip = cur.me === 'b';
  const legal = targets.map(m => m.tr * 8 + m.tc);
  const checkSq = game.inCheck() ? game.kingPos(game.turn) : null;
  drawBoard($('board'), game.b, flip, {
    decorate(sq, r, c, p) {
      if (lastMove && ((lastMove.fr === r && lastMove.fc === c) || (lastMove.tr === r && lastMove.tc === c))) sq.classList.add('last');
      if (selected && selected[0] === r && selected[1] === c) sq.classList.add('sel');
      if (checkSq && checkSq[0] === r && checkSq[1] === c) sq.classList.add('check');
      if (legal.includes(r * 8 + c)) sq.classList.add(p ? 'capture' : 'move');
      if (hintMove && ((hintMove.fr === r && hintMove.fc === c) || (hintMove.tr === r && hintMove.tc === c))) sq.classList.add('hinted');
    },
    anim(el, r, c) {
      if (animFrom && lastMove && lastMove.tr === r && lastMove.tc === c) {
        const dr = (animFrom[0] - r) * (flip ? -1 : 1), dc = (animFrom[1] - c) * (flip ? -1 : 1);
        el.classList.add('anim');
        el.style.transform = `translate(${dc * 100}%, ${dr * 100}%)`;
        requestAnimationFrame(() => requestAnimationFrame(() => { el.classList.remove('anim'); el.style.transform = ''; }));
      }
    },
  });
  animFrom = null;
  $('ranks').innerHTML = [...Array(8)].map((_, i) => `<div>${flip ? i + 1 : 8 - i}</div>`).join('');
  $('files').innerHTML = [...Array(8)].map((_, i) => `<div>${FILES[flip ? 7 - i : i]}</div>`).join('');
  renderStatus();
  renderClocks();
  renderPanel();
}

function renderStatus() {
  const sub = $('youSub'), st = $('youStatus');
  const yourTurn = !over && game.turn === cur.me;
  sub.classList.toggle('waiting', !yourTurn);
  st.className = '';
  if (over) st.textContent = 'Game over';
  else if (yourTurn) st.textContent = hintMove ? `Hint: ${hintSan}` : game.inCheck() ? 'Your turn · Check!' : 'Your turn';
  else { st.textContent = `${cur.opp.name} is thinking`; st.className = 'thinking'; }
  const cnt = { w: {}, b: {} }, mat = { w: 0, b: 0 };
  for (const row of game.b) for (const p of row) if (p) { const t = colorOf(p), u = p.toUpperCase(); cnt[t][u] = (cnt[t][u] || 0) + 1; mat[t] += VAL[u]; }
  const startCnt = { w: {}, b: {} };
  const sb = cur.start ? cur.start.b : null;
  if (sb) { for (const row of sb) for (const p of row) if (p) { const t = colorOf(p), u = p.toUpperCase(); startCnt[t][u] = (startCnt[t][u] || 0) + 1; } }
  else for (const t of 'wb') startCnt[t] = { P: 8, N: 2, B: 2, R: 2, Q: 1 };
  const capturedBy = t => { const o = other(t); let s = ''; for (const u of 'QRBNP') s += (GLYPH[u] + VS).repeat(Math.max(0, (startCnt[o][u] || 0) - (cnt[o][u] || 0))); return s; };
  const diff = Math.round((mat[cur.me] - mat[other(cur.me)]) / 100);
  $('capBottom').innerHTML = capturedBy(cur.me) + (diff > 0 ? `<span class="adv">+${diff}</span>` : '');
  $('capTop').innerHTML = capturedBy(other(cur.me)) + (diff < 0 ? `<span class="adv">+${-diff}</span>` : '');
}

const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
function renderClocks() {
  if (!cur || !clockOn) return;
  const ai = other(cur.me), top = $('clockTop'), bot = $('clockBottom');
  if (!clockOn) top.textContent = bot.textContent = '--:--';
  else { top.textContent = fmt(clocks[ai]); bot.textContent = fmt(clocks[cur.me]); }
  top.classList.toggle('active', !over && game.turn === ai);
  bot.classList.toggle('active', !over && game.turn === cur.me);
  top.classList.toggle('low', clockOn && clocks[ai] < 30000);
  bot.classList.toggle('low', clockOn && clocks[cur.me] < 30000);
  top.classList.toggle('off', !clockOn); bot.classList.toggle('off', !clockOn);
}

setInterval(() => {
  const now = performance.now();
  if (cur && clockOn && started && !over && !$('gameScreen').hidden) {
    clocks[game.turn] -= now - lastTick;
    if (clocks[game.turn] <= 0) {
      clocks[game.turn] = 0;
      const loser = game.turn;
      if (thinking) { resetWorker(); thinking = false; }
      finish(loser === cur.me ? 'l' : 'w', 'Time out', loser === cur.me ? 'You ran out of time.' : `${cur.opp.name} ran out of time.`);
    }
    renderClocks();
  }
  lastTick = now;
}, 100);
document.addEventListener('visibilitychange', () => { if (document.hidden && cur && !over) saveCurrent(); });

/* ---------------- Chat bubble ---------------- */
let bubbleTimer;
function say(text, force) {
  return; // opponent chat removed
  lastQuipAt = performance.now();
  const b = $('bubble'); b.textContent = text; b.hidden = false;
  clearTimeout(bubbleTimer); bubbleTimer = setTimeout(() => { b.hidden = true; }, 3200);
}
const chance = p => Math.random() < p;

/* ---------------- Input ---------------- */
$('board').addEventListener('click', e => {
  const sq = e.target.closest('.sq');
  if (!sq || over || thinking || game.turn !== cur.me) return;
  const r = +sq.dataset.r, c = +sq.dataset.c, p = game.b[r][c];
  const hits = targets.filter(m => m.tr === r && m.tc === c);
  if (hits.length) return hits.length > 1 ? askPromotion(hits) : playerMove(hits[0]);
  if (p && colorOf(p) === cur.me && !(selected && selected[0] === r && selected[1] === c)) {
    selected = [r, c];
    targets = game.legal().filter(m => m.fr === r && m.fc === c);
  } else { selected = null; targets = []; }
  render();
});

function askPromotion(moves) {
  const box = $('promoChoices'); box.innerHTML = '';
  for (const u of 'QRBN') {
    const m = moves.find(x => x.promo.toUpperCase() === u);
    const b = document.createElement('button');
    b.appendChild(pieceEl(cur.me === 'w' ? u : u.toLowerCase()));
    b.onclick = () => { $('promoModal').hidden = true; playerMove(m); };
    box.appendChild(b);
  }
  $('promoModal').hidden = false;
}

function playerMove(m) {
  commit(m);
  if (over) return;
  if (m.cap && chance(0.4)) say(quip('playerCapture', cur.opp.style));
  else if (game.inCheck() && chance(0.5)) say(quip('playerCheck', cur.opp.style));
  setTimeout(aiTurn, 250);
}

function commit(m) {
  const legal = game.legal();
  const san = game.san(m, legal);
  history.push({ m, san, snap: game.snapshot(), clocks: { ...clocks }, h1: game.h1 });
  game.make(m); game.stack = [];
  keys.push(game.key());
  if (!started) { started = true; lastTick = performance.now(); }
  lastMove = m; animFrom = [m.fr, m.fc]; selected = null; targets = []; hintMove = null;
  render();
  checkEnd();
  saveCurrent();
}

function checkEnd() {
  const moves = game.legal(), mover = other(game.turn), name = cur.opp.name;
  if (!moves.length) {
    if (game.inCheck()) finish(mover === cur.me ? 'w' : 'l', 'Checkmate', mover === cur.me ? `You checkmated ${name}!` : `${name} delivered checkmate.`);
    else finish('d', 'Stalemate', 'No legal moves. It’s a draw.');
  } else if (game.half >= 100) finish('d', 'Draw', '50-move rule.');
  else if (keys.filter(k => k === keys[keys.length - 1]).length >= 3) finish('d', 'Draw', 'Threefold repetition.');
  else if (game.insufficient()) finish('d', 'Draw', 'Insufficient material.');
}

/* ---------------- AI ---------------- */
async function aiTurn() {
  if (!cur || over || game.turn === cur.me || thinking || $('gameScreen').hidden) return;
  thinking = true; renderStatus(); renderPanel();
  const t0 = performance.now();
  const opts = {
    level: cur.level, style: cur.opp.style,
    line: cur.start ? null : history.map(h => moveCoord(h.m)),
    hashes: history.map(h => h.h1), timeLeft: clockOn ? clocks[game.turn] : 0,
  };
  const myGame = game;
  let r = null;
  if (usesStockfish(cur.level)) {
    // style-flavoured opening book from the character, then Stockfish
    if (!cur.start && history.length < 10) {
      const b = await ask({ type: 'think', state: game.snapshot(), opts: { ...opts, bookOnly: true } });
      if (b && b.move) r = b;
    }
    if (!r) {
      const s = await sfGo({ pos: sfPos(), moves: sfLine(), elo: sfElo(cur.level), movetime: sfMovetime(cur.level) });
      if (s && game === myGame) {
        const m = game.legal().find(x => moveCoord(x) === s.move);
        if (m) r = { score: s.score, move: { fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc, promo: m.promo || null } };
      }
    }
  }
  if (!r && game === myGame && thinking) r = await ask({ type: 'think', state: game.snapshot(), opts });
  await new Promise(res => setTimeout(res, Math.max(0, 500 - (performance.now() - t0))));
  if (!thinking || game !== myGame || over) return;
  thinking = false;
  const mv = r && r.move;
  if (!mv) return render();
  const m = game.legal().find(x => x.fr === mv.fr && x.fc === mv.fc && x.tr === mv.tr && x.tc === mv.tc && (x.promo || null) === mv.promo);
  if (!m) return render();
  commit(m);
  if (over) return;
  const st = cur.opp.style;
  if (game.inCheck() && chance(0.6)) say(quip('aiCheck', st));
  else if (m.cap && chance(0.45)) say(quip('aiCapture', st));
  else if (r.score > 350 && chance(0.15)) say(quip('aiWinning', st));
  else if (r.score < -350 && chance(0.15)) say(quip('aiLosing', st));
}

/* ---------------- Game over ---------------- */
function finish(result, title, text) {
  over = result;
  localStorage.removeItem('bg27-current');
  if (!isCasual(cur.mode)) { progress[result]++; }
  let icon = result === 'w' ? '🏆' : result === 'l' ? cur.opp.emoji : '🤝';
  const buttons = [];
  if (cur.mode === 'career') {
    if (result === 'w') {
      const first = !progress.beaten[cur.level];
      progress.beaten[cur.level] = true;
      progress.unlocked = Math.max(progress.unlocked, Math.min(100, cur.level + 1));
      if (cur.level === 100) { title = 'GRANDMASTER!'; text = 'You beat The G.O.A.T. and completed BG27 Chess. 👑'; icon = '👑'; }
      else {
        const nx = OPPONENTS[cur.level];
        title = `You beat ${cur.opp.name}!`;
        text = first ? `Level ${nx.level} unlocked: ${nx.emoji} ${nx.name} (${STYLES[nx.style].label}).` : 'Rematch won.';
        buttons.push(['Next opponent', 'primary', () => openIntro(nx, 'career')]);
      }
    } else {
      text += result === 'd' ? ' You need a win to progress.' : '';
      buttons.push(['Retry', 'primary', () => startGame({ mode: 'career', level: cur.level, me: cur.me })]);
    }
    saveProgress();
  } else if (isDaily(cur.mode)) {
    const chaos = cur.mode === 'dailyChaos';
    if (result === 'w') {
      (chaos ? daily.chaos : daily.solved)[cur.dailyDate] = true; saveDaily();
      title = chaos ? 'Daily Chaos solved!' : 'Challenge solved!'; icon = chaos ? '🎲' : '🧩';
      text = chaos ? 'A new chaos board arrives tomorrow.' : `🔥 Daily streak: ${dailyStreak()}. New challenge tomorrow.`;
    } else {
      text += ' A win is needed to solve it.';
      buttons.push(['Retry', 'primary', () => restartGame()]);
    }
    saveProgress();
  } else if (cur.mode === 'chaos') {
    buttons.push(['Same board', 'ghost', () => restartGame()]);
    buttons.push(['New board', 'primary', () => startGame({ mode: 'chaos', level: cur.level, me: cur.me })]);
  } else {
    buttons.push(['Play again', 'primary', () => startGame({ mode: 'free', level: cur.level, me: cur.me })]);
  }
  buttons.unshift(['Menu', 'ghost', showMenu]);
  say(quip(result === 'w' ? 'aiLoses' : 'aiWins', cur.opp.style), true);
  $('overIcon').textContent = icon;
  $('overTitle').textContent = title;
  $('overText').textContent = text;
  const box = $('overButtons'); box.innerHTML = '';
  for (const [label, cls, fn] of buttons) {
    const b = document.createElement('button'); b.className = 'btn ' + cls; b.textContent = label;
    b.onclick = () => { $('overModal').hidden = true; fn(); };
    box.appendChild(b);
  }
  const review = document.createElement('button'); review.className = 'btn ghost'; review.textContent = 'Board';
  review.onclick = () => { $('overModal').hidden = true; };
  box.insertBefore(review, box.children[1] || null);
  render();
  setTimeout(() => { $('overModal').hidden = false; }, 600);
}

/* ---------------- Settings ---------------- */
function bindSeg(id, key) {
  const seg = $(id);
  const paint = () => [...seg.children].forEach(b => b.classList.toggle('on', +b.dataset.v === +settings[key]));
  seg.onclick = e => { const b = e.target.closest('button'); if (!b) return; settings[key] = +b.dataset.v; saveSettings(); paint(); };
  paint();
}

const BOARD_THEMES = [['blue', 'Blue'], ['green', 'Green'], ['wood', 'Wood'], ['purple', 'Purple'], ['slate', 'Slate'], ['teal', 'Teal'], ['coral', 'Coral'], ['midnight', 'Midnight'], ['ice', 'Ice'], ['sketch', 'Sketch']];
const PIECE_THEMES = [['classic', 'Classic'], ['ivory', 'Ivory'], ['gold', 'Gold'], ['crimson', 'Crimson'], ['neon', 'Neon'], ['outline', 'Outline'], ['obsidian', 'Obsidian'], ['sticker', 'Sticker']];
function applyTheme() {
  document.documentElement.dataset.board = settings.board || 'blue';
  document.documentElement.dataset.pieces = settings.pieces || 'classic';
}
function buildThemePickers() {
  const mk = (box, list, key, draw) => {
    box.innerHTML = '';
    for (const [id, label] of list) {
      const b = document.createElement('button');
      b.className = 'swatch' + (settings[key] === id ? ' on' : '');
      const chk = document.createElement('div'); chk.className = 'chk';
      draw(chk, id);
      b.append(chk, label);
      b.onclick = () => {
        settings[key] = id; saveSettings(); applyTheme(); buildThemePickers();
        if (cur && !$('gameScreen').hidden) render();
      };
      box.appendChild(b);
    }
  };
  mk($('boardThemes'), BOARD_THEMES, 'board', (chk, id) => {
    chk.dataset.board = id;
    ['light', 'dark', 'dark', 'light'].forEach(k => { const d = document.createElement('div'); d.style.background = `var(--sq-${k})`; chk.appendChild(d); });
  });
  mk($('pieceThemes'), PIECE_THEMES, 'pieces', (chk, id) => {
    chk.dataset.pieces = id;
    const saved = settings.pieces; settings.pieces = id; // render glyphs for this style
    [['K', 'light'], ['k', 'dark'], ['n', 'light'], ['N', 'dark']].forEach(([p, k]) => {
      const d = document.createElement('div'); d.style.background = `var(--sq-${k})`; d.appendChild(pieceEl(p)); chk.appendChild(d);
    });
    settings.pieces = saved;
  });
}
applyTheme();
buildThemePickers();
for (const c of 'wb') for (const u of 'KQRBNP') new Image().src = `pieces/obsidian/${c}${u}.svg`; // preload

function openSettings() { $('settingsModal').hidden = false; }

/* ---------------- Game panel: moves, captures, actions ---------------- */
function renderPanel() {
  if (!cur) return;
  const strip = $('movesStrip');
  const offset = cur.start && cur.start.turn === 'b' ? 1 : 0;
  let html = '';
  history.forEach((h, i) => {
    const k = i + offset;
    if (k % 2 === 0) html += `<span class="no">${k / 2 + 1}.</span>`;
    else if (i === 0) html += `<span class="no">1…</span>`;
    html += `<span class="mv${i === history.length - 1 ? ' last' : ''}">${h.san}</span>`;
  });
  strip.innerHTML = html || '<span class="empty">No moves yet</span>';
  strip.scrollLeft = strip.scrollWidth;
  // captured pieces
  const cnt = { w: {}, b: {} }, mat = { w: 0, b: 0 }, startCnt = { w: {}, b: {} };
  for (const row of game.b) for (const p of row) if (p) { const t = colorOf(p), u = p.toUpperCase(); cnt[t][u] = (cnt[t][u] || 0) + 1; mat[t] += VAL[u]; }
  if (cur.start) { for (const row of cur.start.b) for (const p of row) if (p) { const t = colorOf(p), u = p.toUpperCase(); startCnt[t][u] = (startCnt[t][u] || 0) + 1; } }
  else for (const t of 'wb') startCnt[t] = { P: 8, N: 2, B: 2, R: 2, Q: 1 };
  const took = t => {
    const o = other(t); const box = document.createElement('span');
    for (const u of 'QRBNP') for (let n = Math.max(0, (startCnt[o][u] || 0) - (cnt[o][u] || 0)); n > 0; n--) {
      const pe = pieceEl(o === 'w' ? u : u.toLowerCase());
      if (pe.classList.contains('img')) box.appendChild(pe.firstChild); else box.append(GLYPH[u] + VS);
    }
    return box;
  };
  const diff = Math.round((mat[cur.me] - mat[other(cur.me)]) / 100);
  const you = $('capYou'), opp = $('capOpp');
  you.replaceChildren(...took(cur.me).childNodes); opp.replaceChildren(...took(other(cur.me)).childNodes);
  if (diff > 0) you.insertAdjacentHTML('beforeend', `<span class="adv">+${diff}</span>`);
  if (diff < 0) opp.insertAdjacentHTML('beforeend', `<span class="adv">+${-diff}</span>`);
  if (!you.childNodes.length) you.textContent = '–';
  if (!opp.childNodes.length) opp.textContent = '–';
  $('capOppLabel').textContent = `${cur.opp.name.split(' ')[0]} took`;
  // actions
  const myTurn = !over && !thinking && game.turn === cur.me;
  const limited = !isCasual(cur.mode);
  const left = HINTS_PER_GAME - (cur.hints || 0);
  $('hintLeft').textContent = limited ? `${left} left` : '';
  $('actHint').disabled = !myTurn || hintBusy || (limited && left <= 0);
  $('actHint').classList.toggle('active', !!hintMove);
  $('actUndo').hidden = !isCasual(cur.mode);
  $('actUndo').disabled = !history.length || over;
  $('actResign').disabled = !!over;
  $('actRestart').disabled = false;
}

function restartGame() {
  startGame({ mode: cur.mode, level: cur.level, me: cur.me, start: cur.start, dailyDate: cur.dailyDate, dailyOpp: cur.dailyOpp });
}
$('actRestart').onclick = () => {
  if (history.length && !over && !confirm('Restart this game from the beginning?')) return;
  $('overModal').hidden = true;
  restartGame();
};
$('actHint').onclick = async () => {
  if (over || thinking || hintBusy || game.turn !== cur.me) return;
  if (hintMove) return toast('Hint is highlighted on the board');
  if (!isCasual(cur.mode) && (cur.hints || 0) >= HINTS_PER_GAME) return toast('No hints left this game');
  hintBusy = true; renderPanel();
  const st = $('youStatus'); st.textContent = 'Finding a good move'; st.className = 'thinking';
  const myGame = game, ply = history.length;
  let m = null;
  const s = (sfFailed || sfBadGame === game) ? null : await sfGo({ pos: sfPos(), moves: sfLine(), elo: 0, movetime: 1200 });
  if (s && game === myGame && history.length === ply) m = game.legal().find(x => moveCoord(x) === s.move) || null;
  if (!m && game === myGame && history.length === ply) {
    const r = await ask({ type: 'think', state: game.snapshot(), opts: { level: 85, style: 'balanced', neutral: true, time: 1500,
      line: cur.start ? null : history.map(h => moveCoord(h.m)), hashes: history.map(h => h.h1) } });
    const mv = r && r.move;
    m = mv && game.legal().find(x => x.fr === mv.fr && x.fc === mv.fc && x.tr === mv.tr && x.tc === mv.tc && (x.promo || null) === mv.promo);
  }
  hintBusy = false;
  if (game !== myGame || history.length !== ply || over) return render();
  if (!m) { toast('No hint available'); return render(); }
  cur.hints = (cur.hints || 0) + 1; saveCurrent();
  hintMove = m; hintSan = game.san(m, game.legal());
  selected = [m.fr, m.fc]; targets = game.legal().filter(x => x.fr === m.fr && x.fc === m.fc);
  render();
  toast(`💡 Try ${hintSan}`);
};
$('actUndo').onclick = () => {
  if (!history.length || !isCasual(cur.mode)) return;
  if (thinking) { resetWorker(); thinking = false; }
  let h;
  do { h = history.pop(); keys.pop(); } while (history.length && h.snap.turn !== cur.me);
  if (h.snap.turn !== cur.me) return restartGame();
  game.load(h.snap); clocks = h.clocks;
  const prev = history[history.length - 1];
  lastMove = prev ? prev.m : null; selected = null; targets = []; hintMove = null;
  saveCurrent(); render();
};
$('actResign').onclick = () => {
  if (over || !confirm('Resign this game?')) return;
  if (thinking) { resetWorker(); thinking = false; }
  finish('l', 'You resigned', `${cur.opp.name} wins this one.`);
};
$('btnResetAll').onclick = () => {
  if (!confirm('Reset ALL progress? Career levels, daily streak and records will be deleted.')) return;
  for (const k of ['bg27-progress', 'bg27-daily', 'bg27-current', 'bg27-record']) localStorage.removeItem(k);
  location.reload();
};

/* ---------------- Stats ---------------- */
function openStats() {
  $('stCareer').textContent = Math.min(100, progress.unlocked);
  $('stStreak').textContent = dailyStreak();
  $('stDaily').textContent = Object.keys(daily.solved).length;
  $('stW').textContent = progress.w; $('stD').textContent = progress.d; $('stL').textContent = progress.l;
  const showGame = cur && !$('gameScreen').hidden;
  $('statsGame').hidden = !showGame;
  if (showGame) {
    const list = $('moveList'); list.innerHTML = '';
    const offset = cur.start && cur.start.turn === 'b' ? 1 : 0;
    const items = offset ? [{ san: '…' }].concat(history) : history;
    for (let i = 0; i < items.length; i += 2) {
      const li = document.createElement('li');
      li.innerHTML = `<span>${items[i].san}</span>${items[i + 1] ? `<span>${items[i + 1].san}</span>` : ''}`;
      list.appendChild(li);
    }
    const mat = { w: 0, b: 0 };
    for (const row of game.b) for (const p of row) if (p) mat[colorOf(p)] += VAL[p.toUpperCase()];
    const d = Math.round((mat[cur.me] - mat[other(cur.me)]) / 100);
    $('materialLine').textContent = `You (${cur.me === 'w' ? 'White' : 'Black'}) vs ${cur.opp.emoji} ${cur.opp.name} · Material: ${d > 0 ? '+' + d + ' you' : d < 0 ? '+' + -d + ' opponent' : 'even'}`;
    setTimeout(() => { list.scrollTop = list.scrollHeight; });
  }
  $('statsModal').hidden = false;
}
$('btnCopyPgn').onclick = () => {
  const opp = `${cur.opp.name} (Lv ${cur.opp.level})`;
  let pgn = `[Event "BG27 Chess ${cur.mode}"]\n[White "${cur.me === 'w' ? 'You' : opp}"]\n[Black "${cur.me === 'b' ? 'You' : opp}"]\n\n`;
  const offset = cur.start && cur.start.turn === 'b' ? 1 : 0;
  history.forEach((h, i) => { const k = i + offset; pgn += (k % 2 === 0 ? `${k / 2 + 1}. ` : (i === 0 ? '1... ' : '')) + h.san + ' '; });
  navigator.clipboard?.writeText(pgn.trim()).then(() => toast('PGN copied'), () => toast('Copy failed'));
};

let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 1800); }

/* migrate old record */
try { const old = JSON.parse(localStorage.getItem('bg27-record') || 'null'); if (old && !progress.migrated) { progress.w += old.w || 0; progress.d += old.d || 0; progress.l += old.l || 0; progress.migrated = true; saveProgress(); } } catch {}

lastTick = performance.now();
showMenu();
