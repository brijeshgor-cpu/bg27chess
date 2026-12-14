// Generates the "Obsidian & Porcelain" piece set: pieces/obsidian/{w,b}{K,Q,R,B,N,P}.svg
// Faceted look: each shape is filled with a hard-stop horizontal gradient (lit left facet, shaded right facet).
// Run: node tools/make-obsidian-pieces.js
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, '..', 'pieces', 'obsidian');

const THEME = {
  w: { light: '#fbf8f1', mid: '#e7e1d5', dark: '#c4bcae', edge: '#8a8276', line: '#a69d8f', accent: '#ffffff' },
  b: { light: '#3a4558', mid: '#1f2633', dark: '#0d1118', edge: '#7d9fd6', line: '#5b77a6', accent: '#9fc0f5' },
};

const P = pts => pts.map(p => p.join(',')).join(' ');
// shared plinth
const BASE = [
  { pts: [[18, 92], [82, 92], [78, 84], [22, 84]] },
  { pts: [[26, 84], [74, 84], [70, 78], [30, 78]] },
];
const oct = (cx, cy, r, n = 8) => [...Array(n)].map((_, i) => { const a = Math.PI * 2 * i / n + Math.PI / n; return [+(cx + r * Math.cos(a)).toFixed(2), +(cy + r * Math.sin(a)).toFixed(2)]; });

const SHAPES = {
  P: [
    ...BASE,
    { pts: [[31, 78], [69, 78], [59, 50], [41, 50]] },
    { pts: [[33, 50], [67, 50], [63, 44], [37, 44]] },
    { pts: oct(50, 29, 16) },
  ],
  R: [
    ...BASE,
    { pts: [[29, 78], [71, 78], [65, 42], [35, 42]] },
    { pts: [[26, 42], [74, 42], [70, 36], [30, 36]] },
    { pts: [[28, 36], [72, 36], [72, 14], [63, 14], [63, 22], [55, 22], [55, 14], [45, 14], [45, 22], [37, 22], [37, 14], [28, 14]] },
  ],
  B: [
    ...BASE,
    { pts: [[31, 78], [69, 78], [58, 50], [42, 50]] },
    { pts: [[33, 50], [67, 50], [63, 45], [37, 45]] },
    { pts: [[50, 11], [66, 28], [61, 45], [39, 45], [34, 28]] },
    { pts: [[50, 4], [54, 9], [50, 14], [46, 9]] },
    { slit: [[56, 21], [46, 34]] },
  ],
  Q: [
    ...BASE,
    { pts: [[30, 78], [70, 78], [61, 44], [39, 44]] },
    { pts: [[30, 44], [70, 44], [68, 38], [32, 38]] },
    { pts: [[30, 38], [70, 38], [74, 16], [62, 30], [50, 10], [38, 30], [26, 16]] },
    { pts: [[26, 10], [30, 15], [26, 20], [22, 15]] },
    { pts: [[50, 3], [54, 8], [50, 13], [46, 8]] },
    { pts: [[74, 10], [78, 15], [74, 20], [70, 15]] },
  ],
  K: [
    ...BASE,
    { pts: [[30, 78], [70, 78], [61, 44], [39, 44]] },
    { pts: [[30, 44], [70, 44], [68, 38], [32, 38]] },
    { pts: [[31, 38], [69, 38], [73, 22], [60, 25], [50, 19], [40, 25], [27, 22]] },
    { pts: [[47, 2], [53, 2], [53, 7], [58, 7], [58, 12], [53, 12], [53, 19], [47, 19], [47, 12], [42, 12], [42, 7], [47, 7]] },
  ],
  N: [
    ...BASE,
    { pts: [[30, 78], [72, 78], [70, 56], [67, 36], [61, 21], [53, 13], [49, 6], [45, 14], [37, 19], [27, 33], [20, 45], [23, 52], [31, 52], [40, 46], [46, 44], [41, 56], [31, 68]], split: 0.56 },
    { pts: [[53, 13], [61, 21], [67, 36], [70, 56], [72, 78], [64, 78], [63, 56], [60, 36], [55, 22], [49, 16]], mane: true },
    { eye: [40, 27] },
    { nostril: [25, 45] },
  ],
};

function svg(color, type) {
  const t = THEME[color];
  const grad = (id, split) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="${t.light}"/><stop offset="${split}" stop-color="${t.mid}"/>
    <stop offset="${split}" stop-color="${t.dark}"/><stop offset="1" stop-color="${t.dark}"/></linearGradient>`;
  const top = `<linearGradient id="top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.accent}" stop-opacity="${color === 'w' ? .55 : .28}"/><stop offset=".35" stop-color="${t.accent}" stop-opacity="0"/></linearGradient>`;
  let defs = grad('f', 0.5) + grad('k', 0.56) + top, body = '';
  for (const s of SHAPES[type]) {
    if (s.pts) {
      const fill = s.mane ? (color === 'w' ? t.dark : t.mid) : s.split ? 'url(#k)' : 'url(#f)';
      body += `<polygon points="${P(s.pts)}" fill="${fill}" stroke="${t.edge}" stroke-width="1.4" stroke-linejoin="round"/>`;
      if (!s.mane) body += `<polygon points="${P(s.pts)}" fill="url(#top)"/>`;
    } else if (s.slit) body += `<line x1="${s.slit[0][0]}" y1="${s.slit[0][1]}" x2="${s.slit[1][0]}" y2="${s.slit[1][1]}" stroke="${t.line}" stroke-width="3" stroke-linecap="round"/>`;
    else if (s.eye) body += `<polygon points="${P([[s.eye[0] - 4, s.eye[1]], [s.eye[0], s.eye[1] - 3], [s.eye[0] + 4, s.eye[1]], [s.eye[0], s.eye[1] + 2]])}" fill="${color === 'w' ? '#3a362f' : t.accent}"/>`;
    else if (s.nostril) body += `<circle cx="${s.nostril[0]}" cy="${s.nostril[1]}" r="1.6" fill="${color === 'w' ? '#6d665b' : t.line}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs>${defs}</defs>${body}</svg>\n`;
}

fs.mkdirSync(OUT, { recursive: true });
for (const c of 'wb') for (const p of 'KQRBNP') fs.writeFileSync(path.join(OUT, `${c}${p}.svg`), svg(c, p));
console.log('wrote 12 pieces to', OUT);
