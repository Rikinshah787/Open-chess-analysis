<div align="center">

<img src="web/icons/128.png" width="72" alt="">

# Open-chess-analysis

**Free game review for Lichess and chess.com. Every move labelled, no daily limit, no paywall.**

[**Try it now**](https://rikinshah787.github.io/Open-chess-analysis/) &nbsp;·&nbsp;
[Get the extension](#install-the-extension) &nbsp;·&nbsp;
[Discuss](https://github.com/Rikinshah787/Open-chess-analysis/discussions)

[![Build](https://github.com/Rikinshah787/Open-chess-analysis/actions/workflows/build.yml/badge.svg)](https://github.com/Rikinshah787/Open-chess-analysis/actions/workflows/build.yml)
[![Release](https://img.shields.io/github/v/release/Rikinshah787/Open-chess-analysis)](https://github.com/Rikinshah787/Open-chess-analysis/releases/latest)
[![Licence: GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0-0b7d70)](LICENSE)

<a href="https://rikinshah787.github.io/Open-chess-analysis/"><img src="site/img/demo.gif" width="860" alt="Stepping through the review of Morphy's Opera Game: each move gets a label, an evaluation and a comment, and 16. Qb8+ is marked brilliant"></a>

</div>

Type your username and see which of your moves were brilliant, which were blunders,
and what you should have played. Stockfish runs on your own computer, so there is no
sign-up, no server and nothing to pay for.

- **Labels for every move**, from brilliant to blunder, with accuracy, a rough game
  rating and a comment that explains what went wrong.
- **Opens by itself.** With the extension, a card with your review appears when your
  game ends. On Lichess, the analysis board of a finished game shows the full review.
- **Builds on Lichess's analysis.** If Lichess has already analysed the game, the
  report appears at once and our own engine work refines it.
- **Learn from it.** Jump between key moments, play your mistakes again, and try your
  own ideas against the engine.
- **Share it.** Copy a link that opens the review of a Lichess game for anyone, or
  copy the game with notes as PGN.

If it is useful to you, a star helps other players find it.

## Install the extension

Download it from the [latest release](https://github.com/Rikinshah787/Open-chess-analysis/releases/latest).
It is not in the browser stores yet, so you add it by hand:

- **Chrome, Edge, Brave, Opera:** unzip
  [open-chess-analysis-chrome.zip](https://github.com/Rikinshah787/Open-chess-analysis/releases/latest/download/open-chess-analysis-chrome.zip),
  open `chrome://extensions`, switch on Developer mode, choose *Load unpacked* and
  pick the folder.
- **Firefox:** download
  [open-chess-analysis-firefox.zip](https://github.com/Rikinshah787/Open-chess-analysis/releases/latest/download/open-chess-analysis-firefox.zip),
  open `about:debugging#/runtime/this-firefox`, choose *Load Temporary Add-on* and
  pick the zip. Firefox removes it when it closes.

This is a first version. If something does not appear on a game page, please
[report it](https://github.com/Rikinshah787/Open-chess-analysis/issues/new/choose).

## Build

You need [Rust](https://rustup.rs) and Node 22 or newer.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
node scripts/build.mjs
```

Run the website with any static file server:

```sh
python3 -m http.server 8765 --directory dist/site
```

Then open <http://127.0.0.1:8765>. The extension is in `dist/extension-chrome` and
`dist/extension-firefox`. To review a game in the terminal:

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
node --test tests/*.test.mjs     # after a build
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
| `web/` | The app: start page and review, plain JavaScript modules |
| `site/` | The landing page |
| `extension/` | Manifest, page watcher and popup. The rest is the app |
| `vendor/` | Stockfish 19 Lite and Chessground, unmodified |

## Contributing

The most useful thing you can send is [a game where a label looks
wrong](https://github.com/Rikinshah787/Open-chess-analysis/issues/new?template=wrong-label.yml).
For code, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence and credits

GPL-3.0-or-later, like the projects it builds on:
[Stockfish](https://stockfishchess.org) via
[stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2,
[Chessground](https://github.com/lichess-org/chessground) 10.5.0 with the cburnett
pieces, and [shakmaty](https://github.com/niklasf/shakmaty). Opening names come from
[chess-openings](https://github.com/lichess-org/chess-openings) (public domain).

Not affiliated with chess.com or Lichess.
