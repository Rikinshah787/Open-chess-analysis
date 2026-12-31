// Runs Stockfish over every position of a game, several positions at a time.
//
// `createEngine` returns { post(command), onLine(callback), terminate() }, so the
// same code drives web workers in the browser and child processes in tests.

// Every position gets a `quick` search. The ones that decide a label (possible
// mistakes and only moves) then get a `deep` one.
export const LEVELS = {
  fast: { label: "Fast", quick: 60_000, deep: 250_000 },
  standard: { label: "Standard", quick: 100_000, deep: 500_000 },
  deep: { label: "Deep", quick: 500_000, deep: 3_000_000 },
};

export function browserEngine() {
  const worker = new Worker(new URL("./vendor/stockfish/stockfish-19-lite-single.js", import.meta.url));
  let listener = () => {};
  let fail = () => {};
  worker.onmessage = (event) => String(event.data).split("\n").forEach((line) => listener(line));
  worker.onerror = (event) => fail(new Error(event.message || "The chess engine could not start."));
  return {
    post: (command) => worker.postMessage(command),
    onLine: (callback) => (listener = callback),
    onError: (callback) => (fail = callback),
    terminate: () => worker.terminate(),
  };
}

/** Parses one UCI `info` line, or returns null when it carries no usable score. */
export function parseInfo(line) {
  if (!line.startsWith("info ") || / (lower|upper)bound /.test(line)) return null;
  const match = line.match(/ depth (\d+) .*?(?: multipv (\d+))? score (cp|mate) (-?\d+) .*? pv (.+)$/);
  if (!match) return null;
  const [, depth, multipv = "1", kind, value, pv] = match;
  return {
    depth: Number(depth),
    index: Number(multipv) - 1,
    line: { [kind]: Number(value), pv: pv.trim().split(/\s+/).slice(0, 12) },
  };
}

class Engine {
  #io;
  #waiting = null;
  #lines = [];
  #depth = 0;

  constructor(io) {
    this.#io = io;
    io.onLine((line) => this.#receive(line));
    io.onError?.((error) => {
      this.#waiting?.reject(error);
      this.#waiting = null;
    });
  }

  #receive(line) {
    const info = parseInfo(line);
    if (info) {
      this.#lines[info.index] = info.line;
      if (info.index === 0) this.#depth = info.depth;
    }
    if (this.#waiting?.until.test(line)) {
      const { resolve } = this.#waiting;
      this.#waiting = null;
      resolve();
    }
  }

  #ask(commands, until) {
    return new Promise((resolve, reject) => {
      this.#waiting = { until, resolve, reject };
      commands.forEach((command) => this.#io.post(command));
    });
  }

  async start() {
    await this.#ask(["uci"], /^uciok/);
    await this.#ask(["setoption name MultiPV value 2", "setoption name Hash value 32", "isready"], /^readyok/);
  }

  /** Forgets earlier positions, so that results do not depend on them. */
  async reset() {
    await this.#ask(["ucinewgame", "isready"], /^readyok/);
  }

  async evaluate(position, nodes) {
    this.#lines = [];
    this.#depth = 0;
    await this.#ask([position, `go nodes ${nodes}`], /^bestmove/);
    return { depth: this.#depth, lines: this.#lines.filter(Boolean) };
  }

  stop() {
    this.#io.terminate();
    this.#waiting?.reject(new DOMException("Stopped", "AbortError"));
    this.#waiting = null;
  }
}

/** Positions searched in a row by one engine. Fixed, so that a game gets the
 *  same report on every computer, however many engines share the work. */
const STRETCH = 12;

/** Several engines working through the positions of a game. */
export class Pool {
  #engines;

  constructor({ createEngine = browserEngine, workers }) {
    this.#engines = Array.from({ length: Math.max(1, workers) }, () => {
      const engine = new Engine(createEngine());
      const ready = engine.start();
      ready.catch(() => {}); // reported by the first search
      return { engine, ready };
    });
  }

  /**
   * Evaluates the positions with the given indexes and returns a Map of results.
   * `onDone(done, total)` fires as they arrive.
   */
  async evaluate({ fens, moves }, indexes, nodes, onDone = () => {}) {
    const results = new Map();
    const stretches = [];
    // Within a stretch the last position goes first: what the engine learns about
    // later positions helps with the earlier ones.
    for (let i = 0; i < indexes.length; i += STRETCH) stretches.push(indexes.slice(i, i + STRETCH).reverse());
    await Promise.all(
      this.#engines.map(async ({ engine, ready }) => {
        await ready;
        for (let stretch = stretches.shift(); stretch; stretch = stretches.shift()) {
          await engine.reset();
          for (const i of stretch) {
            // Sending the moves, not just the position, lets the engine see repetitions.
            const played = moves.slice(0, i).map((move) => move.uci).join(" ");
            results.set(i, await engine.evaluate(`position fen ${fens[0]}${played && ` moves ${played}`}`, nodes));
            onDone(results.size, indexes.length);
          }
        }
      }),
    );
    return results;
  }

  stop() {
    this.#engines.forEach(({ engine }) => engine.stop());
  }
}

/**
 * Evaluates a parsed game in two passes. `secondLook(evals)` picks the positions
 * for the second one, `onFirstPass(evals)` fires in between, and `onProgress`
 * gets the pass (1 or 2) and the share of it that is done.
 */
export async function analyse(game, { createEngine, workers, quick, deep, secondLook, onFirstPass = () => {}, onProgress = () => {}, signal }) {
  signal?.throwIfAborted();
  const pool = new Pool({ createEngine, workers });
  const stop = () => pool.stop();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const evals = game.fens.map(() => ({ depth: 0, lines: [] }));
    const add = (results) => results.forEach((result, i) => (evals[i] = result));
    const open = evals.map((_, i) => i).filter((i) => !game.terminal[i]);
    add(await pool.evaluate(game, open, quick, (done, total) => onProgress(1, done / total)));
    const again = secondLook(evals);
    if (again.length) {
      onFirstPass(evals);
      add(await pool.evaluate(game, again, deep, (done, total) => onProgress(2, done / total)));
    }
    return evals;
  } finally {
    signal?.removeEventListener("abort", stop);
    stop();
  }
}

/** One engine for trying out moves. Only the latest question gets an answer. */
export class Analyst {
  #engine = null;
  #ready = null;
  #latest = 0;
  #queue = Promise.resolve();

  constructor(createEngine = browserEngine) {
    this.createEngine = createEngine;
  }

  /** The evaluation of a position, or null when a newer question came in. */
  ask(fen, nodes = 500_000) {
    const mine = ++this.#latest;
    const answer = this.#queue.then(async () => {
      if (mine !== this.#latest) return null;
      if (!this.#engine) {
        this.#engine = new Engine(this.createEngine());
        this.#ready = this.#engine.start();
      }
      await this.#ready;
      const result = await this.#engine.evaluate(`position fen ${fen}`, nodes);
      return mine === this.#latest ? result : null;
    });
    this.#queue = answer.catch(() => {});
    return answer;
  }

  stop() {
    this.#latest++;
    this.#engine?.stop();
    this.#engine = null;
  }
}
