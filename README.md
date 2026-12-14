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
- Home-made engine (alpha-beta, transposition table, null-move and late-move pruning, quiescence) running in a Web Worker
- Style-specific evaluation and opening preferences per opponent
- Progress, streaks and the game in progress are saved in the browser (localStorage)
- No clocks: take as long as you like. Optional opponent chat bubbles
