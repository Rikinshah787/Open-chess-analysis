# Contributing

Bug reports, games with a wrong label and pull requests are all welcome.

## The most useful thing you can send

A game where a label looks wrong. Use the
[label form](https://github.com/Rikinshah787/Open-chess-analysis/issues/new?template=wrong-label.yml)
and say which move and what you expected.

## Working on the code

Build it as described in the [README](README.md#build), then run both test suites:

```sh
cargo test
node --test tests/*.test.mjs
```

Labels are decided in `core/src/review.rs` and comments in `core/src/coach.rs`. To
see every label and comment of a game in the terminal:

```sh
node scripts/review.mjs game.pgn standard
```

If you change a labelling rule, add a test with a real position and say in the pull
request which moves changed.

To try the extension, load `dist/extension-chrome` in `chrome://extensions` and
press its reload button after each build.

## Two rules

- **Nothing during a game.** The extension must not analyse or show anything until
  the site confirms that the game is over.
- **No server and no tracking.** Everything runs in the player's browser.

Contributions are released under the project's licence, GPL-3.0-or-later.
