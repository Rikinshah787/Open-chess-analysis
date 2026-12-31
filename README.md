# Open-chess-analysis

Free, open-source game review for chess. It labels every move (brilliant, great,
best, mistake, miss, blunder and more), gives both players an accuracy score and
explains what went wrong, for Lichess and chess.com games.

Stockfish runs on your own computer, so there is no sign-up, no server and no
daily limit.

- **Connect your username** (no password) and your latest games are listed. Leave
  the page open and your next Lichess game opens by itself when it ends.
- **Browser extension:** when your game ends, a card with the review appears on
  the page. One click opens the full report. On Lichess, opening the analysis
  board of a finished game shows the full report straight away, and the account
  you are logged in with is connected for you.
- **Builds on Lichess's analysis:** if Lichess has already analysed the game, its
  evaluations are used, and we add labels, best lines and comments.
- **Key moments** of the game, one key press apart.
- **Retry your mistakes** on the board, checked by the engine.
- **Try your own moves** in any position and see the best answer.
- **Copy the game with notes** as PGN, for a Lichess study or any chess program.

## Install the extension

There is no store listing yet, so build it first (below), then:

- **Chrome, Edge, Brave, Opera:** open `chrome://extensions`, turn on Developer
  mode, choose *Load unpacked* and pick `dist/extension-chrome`.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, choose *Load
  Temporary Add-on* and pick `dist/extension-firefox/manifest.json`.

## Build

You need [Rust](https://rustup.rs) and Node 22 or newer.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
node scripts/build.mjs
```

Run the website with any static file server:

```sh
python3 -m http.server 8765 --directory dist/web
```

Then open <http://127.0.0.1:8765>. To review a game in the terminal:

```sh
node scripts/review.mjs game.pgn standard
```

## How the analysis works

Every position first gets a quick search, which is enough for a first report.
Positions that decide a label (possible mistakes and only moves) are then searched
five times longer, and the report is updated in place. A game gets the same
result on every computer, however many processor cores it has.

| Level | Quick search | Closer look |
|---|---|---|
| Fast | 60,000 positions | 250,000 |
| Standard | 100,000 | 500,000 |
| Deep | 500,000 | 3,000,000 |

Compared with a search of 2 million positions per move, on six games, Standard
gives the same label for 80% of moves, and accuracy scores differ by 1.4 points
on average.

## Test

```sh
cargo test
node --test tests/     # after a build
```

## How moves are labelled

Engine scores become winning chances with
[Lichess's published formula](https://lichess.org/page/accuracy). The label
depends on how much of the mover's winning chances a move gives away:

| Label | Meaning |
|---|---|
| Brilliant | A sound sacrifice of a piece or the exchange, when the game was not already won |
| Great | The only good move: the next best loses 10 points or more |
| Best | The engine's first choice |
| Excellent, Good | Loses up to 2 or 5 points |
| Inaccuracy, Mistake, Blunder | Loses up to 10, up to 20, or more than 20 points |
| Miss | Lets the opponent off after their mistake, or misses a forced mate |
| Book | A known opening move |

These rules are our own. chess.com does not publish how its labels work in full,
so the two will not always agree.

**Accuracy** follows Lichess's method. **Game rating** is a rough guess: we fitted
it on 35,882 player-games from the Lichess database, and one game's accuracy
explains only 3% to 12% of a player's rating (`core/src/rating.rs`).

## Fair play

The extension does nothing while a game is running. It waits until the site shows
a result, then checks with the site that the game is really over. Please keep it
that way in contributions: engine help during a game is cheating.

## Layout

| Path | What it is |
|---|---|
| `core/` | Rust: PGN, chess.com import, labels, accuracy, comments. Compiled to WebAssembly |
| `web/` | The website, plain JavaScript modules |
| `extension/` | Manifest, page watcher and popup. The rest is the website |
| `vendor/` | Stockfish 19 Lite and Chessground, unmodified |

## Licence and credits

GPL-3.0-or-later, like the projects it builds on:
[Stockfish](https://stockfishchess.org) via
[stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2,
[Chessground](https://github.com/lichess-org/chessground) 10.5.0 with the cburnett
pieces, and [shakmaty](https://github.com/niklasf/shakmaty). Opening names come from
[chess-openings](https://github.com/lichess-org/chess-openings) (public domain).

Not affiliated with chess.com or Lichess.
