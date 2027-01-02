import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";
import { parseGame } from "../dist/web/core/open_chess_analysis_core.js";
import { loadCore, review } from "../scripts/review.mjs";
import { analyse, Analyst, parseInfo } from "../web/engine.js";
import { annotatedPgn, lineScore, winOf } from "../web/format.js";
import { gameKey, recentGames } from "../web/sources.js";

before(loadCore);

test("recognises game links", () => {
  const cases = {
    "https://lichess.org/q7ZvsdUF": "lichess/q7ZvsdUF",
    "lichess.org/q7ZvsdUF/black#12": "lichess/q7ZvsdUF",
    "https://lichess.org/q7ZvsdUFabcd": "lichess/q7ZvsdUF",
    "https://lichess.org/game/q7ZvsdUF": "lichess/q7ZvsdUF",
    "https://lichess.org/game/q7ZvsdUFabcd/black#12": "lichess/q7ZvsdUF",
    "https://lichess.org/game/export/q7ZvsdUF": "lichess/q7ZvsdUF",
    "https://lichess.org/training": null,
    "https://lichess.org/@/someone": null,
    "https://www.chess.com/game/191350623426": "chesscom/191350623426",
    "https://www.chess.com/game/live/123": "chesscom/123",
    "https://www.chess.com/game/daily/123": "chesscom-daily/123",
    "https://www.chess.com/analysis/game/live/123/review": "chesscom/123",
    "https://lichess.org.evil.example/q7ZvsdUF": null,
    "1. e4 e5 2. Nf3": null,
  };
  for (const [link, key] of Object.entries(cases)) assert.equal(gameKey(link), key, link);
});

test("reads engine output", () => {
  const line = "info depth 14 seldepth 20 multipv 2 score cp -35 nodes 9000 nps 1 hashfull 1 time 9 pv e7e5 g1f3";
  assert.deepEqual(parseInfo(line), { depth: 14, index: 1, line: { cp: -35, pv: ["e7e5", "g1f3"] } });
  assert.deepEqual(parseInfo("info depth 3 seldepth 3 multipv 1 score mate -2 nodes 1 pv a1a2").line, { mate: -2, pv: ["a1a2"] });
  assert.equal(parseInfo("info depth 9 seldepth 9 multipv 1 score cp 3 lowerbound nodes 1 pv a1a2"), null);
  assert.equal(parseInfo("info string NNUE evaluation"), null);
});

test("reviews a real chess.com game with Stockfish", async () => {
  const report = await review(readFileSync(new URL("../core/tests/fixtures/chesscom-bullet.json", import.meta.url), "utf8"), "fast");
  const label = (number, black) => report.moves[(number - 1) * 2 + (black ? 1 : 0)].label;
  assert.equal(report.moves.length, 107);
  assert.equal(report.opening.name, "Queen's Gambit Declined: Baltic Defense, Pseudo-Slav");
  assert.equal(label(1), "book");
  // The turning points are clear enough to be found at any depth.
  assert.equal(label(31, true), "blunder");
  assert.equal(label(32), "miss");
  assert.equal(label(48, true), "blunder");
  for (const side of [report.white, report.black]) assert.ok(side.accuracy > 50 && side.accuracy < 95);
});

test("finds a brilliant move and a mate", async () => {
  const report = await review("1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5# 1-0", "fast");
  assert.equal(report.moves[8].label, "brilliant");
  assert.match(report.moves[8].comment, /queen/);
  assert.equal(report.moves[9].label, "blunder");
  assert.equal(report.moves.at(-1).comment, "Checkmate.");
});

/** An engine that answers every search at once and remembers what it was asked. */
function fakeEngine(log) {
  return () => {
    let listener;
    const say = (line) => queueMicrotask(() => listener(line));
    return {
      onLine: (callback) => (listener = callback),
      terminate: () => log.push("quit"),
      post(command) {
        log.push(command);
        if (command === "uci") say("uciok");
        if (command === "isready") say("readyok");
        if (command.startsWith("go")) {
          say(`info depth 9 seldepth 9 multipv 1 score cp ${command.split(" ")[2]} nodes 1 pv e2e4`);
          say("bestmove e2e4");
        }
      },
    };
  };
}

const longGame = { fens: Array(31).fill("start"), moves: Array(30).fill({ uci: "a1a2" }), terminal: Array(31).fill(false).with(30, true) };

test("looks twice at the positions that matter, and shows the first pass", async () => {
  const log = [];
  let first;
  const evals = await analyse(longGame, {
    createEngine: fakeEngine(log), workers: 3, quick: 1, deep: 2,
    secondLook: () => [4, 5],
    onFirstPass: (all) => (first = all.map(({ lines }) => lines[0]?.cp)),
  });
  assert.deepEqual(first, [...Array(30).fill(1), undefined], "the finished position is not searched");
  assert.deepEqual(evals.map(({ lines }) => lines[0]?.cp), [...Array(30).fill(1).fill(2, 4, 6), undefined]);
  assert.equal(log.filter((line) => line === "quit").length, 3, "no engine is left running");
});

test("the work is split the same way however many engines there are", async () => {
  const searches = async (workers) => {
    const log = [];
    await analyse(longGame, { createEngine: fakeEngine(log), workers, quick: 1, deep: 2, secondLook: () => [] });
    return log.filter((line) => line === "ucinewgame").length;
  };
  assert.equal(await searches(1), await searches(5));
});

test("trying moves only answers the latest question", async () => {
  const analyst = new Analyst(fakeEngine([]));
  const answers = await Promise.all([analyst.ask("a", 10), analyst.ask("b", 20), analyst.ask("c", 30)]);
  assert.deepEqual(answers.map((answer) => answer?.lines[0].cp), [undefined, undefined, 30]);
  analyst.stop();
});

test("scores are shown from White's side", () => {
  assert.equal(lineScore({ cp: 130 }, "x b"), "-1.3");
  assert.equal(lineScore({ mate: -3 }, "x b"), "+M3");
  assert.equal(lineScore({ cp: -2 }, "x w"), "0.0");
  assert.equal(winOf({ cp: 0 }), 0.5);
  assert.ok(winOf({ mate: 2 }) > 0.97 && winOf({ mate: -2 }) < 0.03);
});

test("the copied PGN can be read again", async () => {
  const report = await review("1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5# 1-0", "fast");
  const pgn = annotatedPgn(report);
  assert.match(pgn, /5\. Nxe5 \$3 \{ \[%eval /);
  assert.doesNotMatch(pgn, /%eval (1-0|0-1)/);
  assert.match(pgn, /7\. Nd5#.* 1-0\n$/);
  assert.match(pgn, /\(4\.\.\. \S+ 5\. /, "lines carry move numbers");
  const again = JSON.parse(parseGame(pgn));
  assert.deepEqual(again.moves.map((move) => move.san), report.moves.map((move) => move.san));
});

test("running and aborted games are left out of the list", async (t) => {
  const pgn = '[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. e4 { [%eval 0.2] } 1-0';
  const games = ["started", "aborted", "mate"].map((status, i) => JSON.stringify({ id: `game000${i}`, status, pgn, speed: "blitz", createdAt: 1 }));
  t.mock.method(globalThis, "fetch", async () => new Response(games.join("\n")));
  const found = await recentGames("lichess", "A", 3);
  assert.deepEqual(found.map(({ key, evaluated }) => [key, evaluated]), [["lichess/game0002", true]]);
});
