# BG27 Chess

Play chess against 100 computer opponents in your browser. Static HTML/CSS/JS, with no build step and no dependencies.

**Play:** https://brijeshgor-cpu.github.io/bg27chess/

## Modes
- **Career:** 100 opponents across 10 tiers, from Beginners' Park to Legends. Each has an emoji face, a personality and a playing style (Attacker, Defender, Strategist, Tactician, Gambiteer, Fortress and more). You must win to unlock the next level.
- **Daily Challenge:** a new endgame every day. Both sides have the same pieces, but you have the better position and the first move. Only a win solves it. Tracks your streak.
- **Chaos Chess:** both sides start with a random but balanced army (multiple queens, extra knights, anything). Normal rules apply. Undo and unlimited hints.
- **Daily Chaos:** one random board per day, the same for everyone. Win to solve.
- **Free Play:** rematch any unlocked opponent. Undo is allowed and results don't count.

## Features
- Full rules: castling, en passant, promotion, checkmate, stalemate, 50-move rule, threefold repetition, insufficient material
- Hybrid AI: a home-made engine (alpha-beta, transposition table, pruning, quiescence) plays levels 1–60 with distinct styles; **Stockfish 19** (lite, WebAssembly) plays levels 61–100 (about 1750 to 3000 Elo, level 100 at full strength) and powers hints. Both run in the browser in Web Workers, with no server or API.
- Style-specific evaluation and opening preferences per opponent
- Progress, streaks and the game in progress are saved in the browser (localStorage)
- No clocks: take as long as you like. Optional opponent chat bubbles

## License
This project is licensed under the GNU General Public License v3.0 (see `LICENSE`), because it bundles
[Stockfish](https://github.com/official-stockfish/Stockfish) via [stockfish.js](https://github.com/nmrugg/stockfish.js),
which is GPL-3.0. The Stockfish files live in `engine/stockfish/` with their license in `engine/stockfish/COPYING.txt`.
