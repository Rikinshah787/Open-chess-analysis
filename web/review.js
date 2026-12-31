// The review of one game: board, coach, graph, report, and trying out moves.

import { Chessground } from "./vendor/chessground/chessground.min.js";
import { h } from "./dom.js";
import { Analyst, LEVELS } from "./engine.js";
import { annotatedPgn, lineScore, moveName, moveNumber, percent, scoreText, winOf } from "./format.js";
import { evalGraph } from "./graph.js";
import { badge, LABELS, NOTABLE, squareBadge } from "./labels.js";
import { loadCore, review } from "./session.js";
import { gameUrl, inExtension } from "./sources.js";
import { get } from "./store.js";

/** A practice answer may cost this much in winning chances and still count. */
const CLOSE_ENOUGH = 0.05;
const MISTAKES = new Set(["mistake", "miss", "blunder"]);
/** Where shared links open: this website, or the public one from the extension. */
const SITE = inExtension ? "https://rikinshah787.github.io/Open-chess-analysis/app/" : location.href.split("#")[0];

export async function showReview(screen, key, options, leave) {
  const { main, signal } = screen;
  const saved = await get("level");
  const level = LEVELS[options.get("level")] ? options.get("level") : LEVELS[saved] ? saved : "standard";
  const status = h("p", {}, "Loading the game…");
  const bar = h("progress", { max: 1, value: 0, "aria-label": "Analysis progress" });
  main.className = "working";
  main.replaceChildren(h("div", { class: "panel" }, status, bar));

  let view = null;
  const show = (report, final) => {
    if (signal.aborted) return;
    if (view) view.update(report, final);
    else view = createView(screen, report, final, { key, level, options, side: options.get("side") });
  };
  try {
    const accounts = Object.values((await get("accounts")) ?? {}).filter(Boolean).map((name) => name.toLowerCase());
    await review(key, {
      level, signal,
      onReport: (report, final) => {
        if (!options.has("side") && accounts.includes(report.headers.Black?.toLowerCase())) options.set("side", "black");
        show(report, final);
      },
      onProgress: (pass, share) => {
        status.textContent = "Looking through the game…";
        bar.value = share;
        view?.progress(pass, share);
      },
    });
  } catch (problem) {
    if (signal.aborted) return;
    console.error(problem);
    leave(problem.message);
  }
}

function createView({ main, signal, setKeys }, first, isFinal, { key, level, options }) {
  let report = first;
  let final = isFinal;
  let core = null;
  loadCore().then((loaded) => {
    core = loaded;
    draw();
  });
  const analyst = new Analyst();
  signal.addEventListener("abort", () => analyst.stop(), { once: true });

  const you = options.get("side") === "black" ? "black" : "white";
  let orientation = you;
  let ply = 0;
  /** What is on the board when it is not the game itself:
   *  { kind: "line", moves, at } stepping through the best line,
   *  { kind: "try", moves, result } the player's own idea, or
   *  { kind: "practice", list, at, verdict } a mistake to put right. */
  let mode = null;

  const boardEl = h("div", { class: "board" });
  const fill = h("div", { class: "fill" });
  const barScore = h("span");
  const evalBar = h("div", { class: "eval-bar", role: "img" }, fill, barScore);
  const players = { white: playerRow("white", report.headers), black: playerRow("black", report.headers) };
  const top = h("div", { class: "seat" });
  const bottom = h("div", { class: "seat" });
  const coach = h("section", { class: "coach", "aria-live": "polite" });
  const progressText = h("span");
  const progressBar = h("progress", { max: 1, value: 0, "aria-label": "Analysis progress" });
  const progressRow = h("div", { class: "refining" }, progressText, progressBar);
  const graphBox = h("div");
  const reportBody = h("div", { class: "tab-body", role: "tabpanel" });
  const movesBody = h("div", { class: "tab-body moves", role: "tabpanel" });
  let graph;
  let table;

  const tabs = { report: reportBody, moves: movesBody };
  const tabButtons = Object.keys(tabs).map((id) =>
    h("button", { role: "tab", id: `tab-${id}`, onclick: () => openTab(id) }, id === "report" ? "Report" : "Moves"));
  function openTab(id) {
    Object.entries(tabs).forEach(([name, body]) => (body.hidden = name !== id));
    tabButtons.forEach((button) => button.setAttribute("aria-selected", button.id === `tab-${id}`));
    if (id === "moves") table.select(ply);
  }

  const nav = (label, symbol, action) => h("button", { "aria-label": label, title: label, onclick: action }, symbol);
  const copyButton = (name, text) => {
    const button = h("button", {
      class: "link",
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(text());
          button.textContent = "Copied";
        } catch {
          button.textContent = "Could not copy";
        }
        setTimeout(() => (button.textContent = name), 1800);
      },
    }, name);
    return button;
  };
  const copy = copyButton("Copy PGN", () => annotatedPgn(report));
  const source = gameUrl(key);
  // Anyone can open a Lichess review by its link. The website cannot load single
  // chess.com games, and pasted games are only on this device.
  const share = key.startsWith("lichess/") && copyButton("Share link", () => `${SITE}#${key}${you === "black" ? "?side=black" : ""}`);

  main.className = "review";
  main.replaceChildren(
    h("div", { class: "table" }, top, h("div", { class: "board-row" }, evalBar, boardEl), bottom),
    h("aside", { class: "side" },
      progressRow, coach, graphBox,
      h("div", { class: "nav" },
        nav("First move", "⏮", () => go(0)), nav("Previous move", "◀", back),
        nav("Next move", "▶", forward), nav("Last move", "⏭", () => go(report.moves.length)),
        nav("Next key moment (space)", "★", nextMoment), nav("Flip board (f)", "⇅", flip)),
      h("div", { class: "tabs", role: "tablist" }, tabButtons), reportBody, movesBody,
      h("footer", {},
        source && h("a", { href: source, target: "_blank", rel: "noreferrer" }, "Original game"), share, copy,
        level !== "deep" && h("a", { href: `#${key}?${new URLSearchParams({ side: you, level: "deep" })}` }, "Analyse deeper"))));

  const board = Chessground(boardEl, {
    coordinates: true,
    animation: { duration: 180 },
    premovable: { enabled: false },
    movable: { free: false, showDests: true },
    draggable: { showGhost: true },
    events: { move: (from, to) => tried(from + to) },
  });

  setKeys((pressed) => {
    const action = {
      ArrowLeft: back, ArrowRight: forward, Home: () => go(0), End: () => go(report.moves.length),
      " ": nextMoment, f: flip, Escape: mode ? leaveMode : null,
    }[pressed];
    action?.();
    return Boolean(action);
  });
  rebuild();
  openTab("report");
  seats();
  draw();

  return {
    update(next, nowFinal) {
      report = next;
      final = nowFinal;
      rebuild();
      // Keep an ongoing try or exercise; only the game view has new facts to show.
      if (!mode || mode.kind === "line") {
        mode = null;
        draw();
      }
    },
    progress(pass, share) {
      progressText.textContent = pass === 1 ? "Looking for the best moves" : "Taking a closer look at the key moves";
      progressBar.value = share;
    },
  };

  /** Everything that depends on the report but not on the current move. */
  function rebuild() {
    progressRow.hidden = final;
    graph = evalGraph(report, go);
    graphBox.replaceChildren(graph.el);
    table = moveTable(report, go);
    movesBody.replaceChildren(table.el);
    reportBody.replaceChildren(...summary());
  }

  // ---- Moving through the game ----

  function go(next) {
    mode = null;
    ply = Math.max(0, Math.min(report.moves.length, next));
    draw();
  }

  function back() {
    if (mode?.kind === "try") {
      mode.moves.pop();
      return mode.moves.length ? evaluateTry() : leaveMode();
    }
    if (mode?.kind === "line") {
      if (mode.at === 0) mode = null;
      else mode.at--;
      return draw();
    }
    go(ply - 1);
  }

  function forward() {
    if (mode?.kind === "try") return;
    if (mode?.kind === "line") {
      mode.at = Math.min(mode.moves.length - 1, mode.at + 1);
      return draw();
    }
    go(ply + 1);
  }

  function nextMoment() {
    const { moments } = report;
    if (moments.length) go((moments.find((i) => i + 1 > ply) ?? moments[0]) + 1);
  }

  function leaveMode() {
    mode = null;
    draw();
  }

  function flip() {
    orientation = orientation === "white" ? "black" : "white";
    seats();
    draw();
  }

  function seats() {
    top.replaceChildren(players[orientation === "white" ? "black" : "white"].el);
    bottom.replaceChildren(players[orientation].el);
  }

  // ---- Playing moves by hand ----

  function currentFen() {
    if (mode?.kind === "line") return mode.moves[mode.at].fen;
    if (mode?.kind === "try") return mode.moves.at(-1).fen;
    if (mode?.kind === "practice") return mode.verdict?.move.fen ?? report.positions[mode.list[mode.at]].fen;
    return report.positions[ply].fen;
  }

  function tried(uci) {
    if (!core) return;
    let move;
    try {
      move = core.playMove(currentFen(), uci);
    } catch {
      return draw();
    }
    if (mode?.kind === "practice") return judge(move);
    // Playing the game's own next move just steps forward.
    if (!mode && report.moves[ply]?.uci === move.uci) return go(ply + 1);
    if (mode?.kind === "try") mode.moves.push(move);
    else mode = { kind: "try", moves: [...(mode?.kind === "line" ? mode.moves.slice(0, mode.at + 1) : []), move] };
    evaluateTry();
  }

  async function evaluateTry() {
    const attempt = mode;
    attempt.result = null;
    draw();
    const { fen, over } = attempt.moves.at(-1);
    if (over) return;
    const result = await analyst.ask(fen).catch(() => null);
    if (result && mode === attempt && fen === attempt.moves.at(-1)?.fen) {
      attempt.result = result.lines[0] && { fen, line: result.lines[0] };
      draw();
    }
  }

  // ---- Practice ----

  function mistakes() {
    return report.moves.flatMap((move, i) =>
      MISTAKES.has(move.label) && move.best && moveNumber(report, i).white === (you === "white") ? [i] : []);
  }

  function practise() {
    mode = { kind: "practice", list: mistakes(), at: 0, verdict: null };
    orientation = you;
    seats();
    draw();
  }

  async function judge(move) {
    const exercise = mode;
    const index = exercise.list[exercise.at];
    const { best } = report.moves[index];
    exercise.verdict = { move, state: "thinking" };
    draw();
    let state = move.uci === best[0].uci ? "best" : null;
    if (!state && move.uci === report.moves[index].uci) state = "same";
    if (!state) {
      const { fen } = report.positions[index];
      // Both answers come from the same engine at the same depth, so they compare.
      const reference = await analyst.ask(fen).catch(() => null);
      const reply = move.over ? null : await analyst.ask(move.fen).catch(() => null);
      if (mode !== exercise || exercise.verdict?.move !== move) return;
      const line = reference?.lines[0];
      if (!line || (!reply && !move.over)) state = "unknown";
      else {
        const after = move.over ? (move.san.endsWith("#") ? 1 : 0.5) : 1 - winOf(reply.lines[0]);
        state = winOf(line) - after <= CLOSE_ENOUGH ? "good" : "worse";
      }
    }
    exercise.verdict.state = state;
    draw();
  }

  // ---- Drawing ----

  function draw() {
    const move = report.moves[ply - 1];
    const fen = currentFen();
    const uci = mode?.kind === "line" ? mode.moves[mode.at].uci
      : mode?.kind === "try" ? mode.moves.at(-1).uci
      : mode?.kind === "practice" ? (mode.verdict?.move.uci ?? report.moves[mode.list[mode.at] - 1]?.uci)
      : move?.uci;
    const turn = fen.split(" ")[1] === "w" ? "white" : "black";
    // While an answer is being judged the board waits.
    const canMove = core && !(mode?.kind === "practice" && mode.verdict);
    board.set({
      fen, orientation, turnColor: turn,
      lastMove: uci ? [uci.slice(0, 2), uci.slice(2, 4)] : undefined,
      movable: { color: canMove ? turn : undefined, dests: new Map(canMove ? Object.entries(core.legalMoves(fen)) : []) },
      drawable: { autoShapes: shapes(move) },
    });

    drawBar();
    for (const side of ["white", "black"]) players[side].clock(clockAt(side));
    coach.replaceChildren(...coachText(move));
    const marked = mode?.kind === "practice" ? mode.list[mode.at] : ply;
    graph.select(marked);
    table.select(marked);
  }

  function shapes(move) {
    const arrow = (uci, brush = "green") => ({ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush });
    if (mode?.kind === "try") return mode.result ? [arrow(mode.result.line.pv[0], "blue")] : [];
    if (mode?.kind === "practice") return mode.revealed ? [arrow(report.moves[mode.list[mode.at]].best[0].uci)] : [];
    if (!move || mode) return [];
    const to = move.uci.slice(2, 4);
    const file = "abcdefgh".indexOf(to[0]);
    const list = [{ orig: to, customSvg: { html: squareBadge(move.label, orientation === "white" ? file : 7 - file) } }];
    if (move.best) list.push(arrow(move.best[0].uci));
    return list;
  }

  function drawBar() {
    let { win } = report.positions[ply];
    let text = scoreText(report, ply);
    if (mode?.kind === "try" && mode.result) {
      const { fen, line } = mode.result;
      const own = winOf(line);
      win = fen.split(" ")[1] === "w" ? own : 1 - own;
      text = lineScore(line, fen);
    } else if (mode?.kind === "practice") {
      // The bar would give the exercise away; show where things stood before it.
      ({ win } = report.positions[mode.list[mode.at]]);
      text = scoreText(report, mode.list[mode.at]);
    }
    fill.style.height = `${win * 100}%`;
    evalBar.classList.toggle("flipped", orientation === "black");
    evalBar.setAttribute("aria-label", `Evaluation ${text}`);
    barScore.textContent = text.replace(/^[+-]/, "");
    barScore.className = win >= 0.5 ? "on-white" : "on-black";
  }

  function clockAt(side) {
    for (let i = ply - 1; i >= 0; i--) {
      if (moveNumber(report, i).white === (side === "white") && report.moves[i].clock !== null) return report.moves[i].clock;
    }
    return null;
  }

  function coachText(move) {
    if (mode?.kind === "try") return tryText();
    if (mode?.kind === "practice") return practiceText();
    if (!move) return overview();
    return [
      h("h2", {}, badge(move.label, 24), moveName(report, ply - 1), h("span", { class: "label-name" }, LABELS[move.label].name), h("span", { class: "score" }, scoreText(report, ply))),
      h("p", {}, move.comment),
      move.best && h("div", { class: "line" }, h("span", { class: "muted" }, "Best line"),
        move.best.map((step, i) => h("button", {
          class: "step", "aria-pressed": String(mode?.kind === "line" && mode.at === i),
          onclick: () => {
            mode = mode?.kind === "line" && mode.at === i ? null : { kind: "line", moves: move.best, at: i };
            draw();
          },
        }, step.san))),
      move.spent !== null && h("p", { class: "muted small" }, `Played in ${move.spent.toFixed(1)}s`),
    ].filter(Boolean);
  }

  function overview() {
    const count = mistakes().length;
    return [
      h("h2", {}, report.opening?.name ?? "Game review"),
      report.moments.length
        ? h("p", {}, "The moments that decided this game:")
        : h("p", {}, "No big mistakes on either side. Step through with the arrow keys."),
      h("div", { class: "moments" }, report.moments.map((i) =>
        h("button", { onclick: () => go(i + 1), title: report.moves[i].comment }, badge(report.moves[i].label, 18), moveName(report, i)))),
      final && count > 0 && h("button", { class: "primary", onclick: practise }, count === 1 ? "Retry my mistake" : `Retry my ${count} mistakes`),
    ].filter(Boolean);
  }

  function tryText() {
    const { moves, result } = mode;
    const last = moves.at(-1);
    const reply = result && core.playMove(last.fen, result.line.pv[0]).san;
    return [
      h("h2", {}, "Trying your idea", result && h("span", { class: "score" }, lineScore(result.line, last.fen))),
      h("p", {}, h("strong", {}, moves.map((move) => move.san).join(" "))),
      h("p", { class: "muted" }, last.over ? "The game would be over here." : reply ? `The best answer is ${reply}. Play on, or go back.` : "Thinking…"),
      h("button", { class: "secondary", onclick: leaveMode }, "Back to the game"),
    ];
  }

  function practiceText() {
    const { list, at, verdict, revealed } = mode;
    const index = list[at];
    const move = report.moves[index];
    const best = move.best[0].san;
    const next = () => {
      if (at + 1 >= list.length) return leaveMode();
      mode = { kind: "practice", list, at: at + 1, verdict: null };
      draw();
    };
    const retry = () => {
      mode.verdict = null;
      draw();
    };
    const reveal = () => {
      mode.verdict = null;
      mode.revealed = true;
      draw();
    };
    const button = (text, action, kind = "secondary") => h("button", { class: kind, onclick: action }, text);
    const onward = button(at + 1 >= list.length ? "Finish" : "Next mistake", next, "primary");
    const title = h("h2", {}, `Mistake ${at + 1} of ${list.length}`, h("button", { class: "link leave", onclick: leaveMode }, "Stop"));
    const played = `You played ${moveName(report, index)}.`;
    if (verdict?.state === "thinking") return [title, h("p", {}, `Checking ${verdict.move.san}…`)];
    if (verdict?.state === "best") return [title, h("p", {}, badge("best", 20), ` ${best} is the best move.`), h("div", { class: "actions" }, onward)];
    if (verdict?.state === "good") return [title, h("p", {}, badge("excellent", 20), ` ${verdict.move.san} is good too. The engine's favourite is ${best}.`), h("div", { class: "actions" }, onward)];
    if (verdict) {
      const text = verdict.state === "same" ? `${verdict.move.san} is what you played in the game.`
        : verdict.state === "worse" ? `${verdict.move.san} is not strong enough here.` : `Could not check ${verdict.move.san}.`;
      return [title, h("p", {}, badge("mistake", 20), ` ${text}`), h("div", { class: "actions" }, button("Try again", retry, "primary"), button("Show the answer", reveal))];
    }
    if (revealed) return [title, h("p", {}, `${played} ${move.comment}`), h("div", { class: "actions" }, onward)];
    return [title, h("p", {}, `${played} Find something better on the board.`), h("div", { class: "actions" }, button("Show the answer", reveal), button("Skip", next))];
  }

  function summary() {
    const { headers, moves } = report;
    const sides = ["white", "black"];
    const row = (title, cells) => h("tr", {}, h("th", { scope: "row" }, title), cells.map((cell) => h("td", {}, cell)));
    const jump = (side, label) => {
      const count = report[side].counts[label] ?? 0;
      if (!count) return h("span", { class: "zero" }, "0");
      const own = moves.flatMap((move, i) => (move.label === label && moveNumber(report, i).white === (side === "white") ? [i + 1] : []));
      return h("button", { class: "count", title: `Show ${LABELS[label].name.toLowerCase()} moves`, onclick: () => go(own.find((i) => i > ply) ?? own[0]) }, String(count));
    };
    const ratings = sides.map((side) => report[side].rating);
    const phases = ["opening", "middlegame", "endgame"].filter((phase) => sides.some((side) => phase in report[side].phases));
    return [
      h("table", { class: "report" },
        h("thead", {}, h("tr", {}, h("td"), sides.map((side) => h("th", { scope: "col" }, headers[side === "white" ? "White" : "Black"] ?? side)))),
        h("tbody", {}, row("Accuracy", sides.map((side) => h("span", { class: `accuracy ${side}` }, percent(report[side].accuracy))))),
        h("tbody", {}, Object.entries(LABELS)
          .filter(([label]) => label !== "forced" || sides.some((side) => report[side].counts.forced))
          .map(([label, { name }]) => row(h("span", { class: "label" }, badge(label, 18), name), sides.map((side) => jump(side, label))))),
        h("tbody", {}, phases.map((phase) => row(phase[0].toUpperCase() + phase.slice(1), sides.map((side) => percent(report[side].phases[phase]))))),
        ratings.every(Boolean) && h("tbody", {}, row("Game rating", ratings.map(({ rating }) => `about ${rating}`)))),
      ratings.every(Boolean) && h("p", { class: "muted small" }, `Game rating is a rough guess on the Lichess scale. One game says little about strength, so it is typically off by ${ratings[0].margin} points.`),
    ].filter(Boolean);
  }
}

function playerRow(side, headers) {
  const title = side === "white" ? "White" : "Black";
  const clock = h("span", { class: "clock", hidden: true });
  const elo = headers[`${title}Elo`];
  return {
    el: h("div", { class: "player" }, h("span", { class: `chip ${side}` }), h("strong", {}, headers[title] ?? title), elo && elo !== "?" && h("span", { class: "muted" }, elo), clock),
    clock(seconds) {
      clock.hidden = seconds === null;
      if (seconds === null) return;
      const whole = Math.floor(seconds);
      const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, String(whole % 60).padStart(2, "0")];
      clock.textContent = hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
    },
  };
}

function moveTable(report, onSelect) {
  const buttons = [];
  const rows = [];
  report.moves.forEach((move, i) => {
    const { white, number } = moveNumber(report, i);
    if (white || !rows.length) rows.push(h("li", {}, h("span", { class: "number" }, `${number}.`), !white && h("span", {}, "…")));
    const button = h("button", { class: `move ${move.label}`, onclick: () => onSelect(i + 1) },
      h("span", { class: "mark" }, NOTABLE.has(move.label) || move.label === "book" ? badge(move.label, 16) : ""), move.san);
    buttons.push(button);
    rows.at(-1).append(button);
  });
  const el = h("ol", {}, rows);
  return {
    el,
    select(ply) {
      el.querySelector("[aria-current]")?.removeAttribute("aria-current");
      const button = buttons[ply - 1];
      button?.setAttribute("aria-current", "true");
      const box = el.parentElement;
      if (button && box?.offsetParent) box.scrollTop = button.offsetTop - box.clientHeight / 2;
    },
  };
}
