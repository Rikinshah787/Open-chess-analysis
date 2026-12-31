// Reviews a PGN (or saved chess.com JSON) file in the terminal.
//   node scripts/review.mjs game.pgn [fast|standard|deep]
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { analyse, LEVELS } from "../web/engine.js";
import init, { chesscomToPgn, parseGame, reviewGame, secondLook } from "../dist/web/core/open_chess_analysis_core.js";

export function nodeEngine() {
  const script = fileURLToPath(new URL("../vendor/stockfish/stockfish-19-lite-single.js", import.meta.url));
  const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "inherit"] });
  child.stdin.on("error", () => {}); // killed while a command was in flight
  let listener = () => {};
  let rest = "";
  child.stdout.on("data", (chunk) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop();
    lines.forEach((line) => listener(line.trimEnd()));
  });
  return {
    post: (command) => child.stdin.write(command + "\n"),
    onLine: (callback) => (listener = callback),
    onError: (callback) => child.on("error", callback),
    terminate: () => child.kill(),
  };
}

export async function loadCore() {
  await init({ module_or_path: readFileSync(new URL("../dist/web/core/open_chess_analysis_core_bg.wasm", import.meta.url)) });
}

export async function review(text, level = "standard") {
  const pgn = text.trimStart().startsWith("{") ? chesscomToPgn(text) : text;
  const game = JSON.parse(parseGame(pgn));
  const evals = await analyse(game, {
    createEngine: nodeEngine,
    workers: Math.min(6, availableParallelism()),
    ...LEVELS[level],
    secondLook: (first) => JSON.parse(secondLook(pgn, JSON.stringify(first))),
  });
  return JSON.parse(reviewGame(pgn, JSON.stringify(evals)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, level] = process.argv.slice(2);
  await loadCore();
  const started = Date.now();
  const report = await review(readFileSync(file, "utf8"), level);
  report.moves.forEach((m, i) => {
    const score = report.positions[i + 1];
    const text = "mate" in score ? `#${score.mate}` : (score.cp / 100).toFixed(2);
    console.log(`${Math.floor(i / 2) + 1}${i % 2 ? "..." : "."}`.padEnd(6), m.san.padEnd(7), text.padStart(7), m.label.padEnd(11), m.comment);
  });
  const side = ({ accuracy, rating, counts, phases }) => ({ accuracy: accuracy?.toFixed(1), rating, counts, phases });
  console.log(report.opening, "\nwhite", side(report.white), "\nblack", side(report.black));
  console.log(`${((Date.now() - started) / 1000).toFixed(1)}s`);
}
