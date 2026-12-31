// Turns a game key into a report, reusing saved engine work.

import init, { chesscomToPgn, legalMoves, parseGame, playMove, reviewGame, secondLook } from "./core/open_chess_analysis_core.js";
import { analyse, LEVELS } from "./engine.js";
import { loadPgn } from "./sources.js";
import { getGame, saveGame } from "./store.js";

const json = (call) => (...args) => JSON.parse(call(...args));

let core;
/** The Rust core, with its JSON answers already parsed. */
export function loadCore() {
  core ??= init().then(() => ({
    chesscomToPgn,
    legalMoves: json(legalMoves),
    parseGame: json(parseGame),
    playMove: json(playMove),
    reviewGame: json((pgn, evals) => reviewGame(pgn, JSON.stringify(evals))),
    secondLook: json((pgn, evals) => secondLook(pgn, JSON.stringify(evals))),
  }));
  return core;
}

export function defaultWorkers() {
  return Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1));
}

const ORDER = Object.keys(LEVELS);

/**
 * Calls `onReport(report, final)` as soon as there is something to show and again
 * whenever it gets better. `onProgress(pass, share)` follows the engine.
 */
export async function review(key, { level, workers = defaultWorkers(), onReport, onProgress = () => {}, signal }) {
  const core = await loadCore();
  const pgn = await loadPgn(key, core);
  signal?.throwIfAborted();
  const game = core.parseGame(pgn);

  const saved = await getGame(key);
  const known = saved?.evals?.length === game.fens.length;
  if (known) {
    const enough = ORDER.indexOf(saved.level) >= ORDER.indexOf(level);
    onReport(core.reviewGame(pgn, saved.evals), enough);
    if (enough) return;
  }
  // Lichess has already analysed this game: start from that.
  else if (game.evaluated) onReport(core.reviewGame(pgn, game.fens.map(() => ({ lines: [] }))), false);

  const evals = await analyse(game, {
    workers, signal, onProgress,
    ...LEVELS[level],
    secondLook: (first) => core.secondLook(pgn, first),
    onFirstPass: (first) => {
      if (known) return;
      onReport(core.reviewGame(pgn, first), false);
      saveGame(key, { evals: first, level: "first pass" });
    },
  });
  await saveGame(key, { evals, level });
  if (!signal?.aborted) onReport(core.reviewGame(pgn, evals), true);
}
