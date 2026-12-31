// The landing page: a position to solve, and a way into your own games.

import { Chessground } from "./app/vendor/chessground/chessground.min.js";
import { h } from "./app/dom.js";
import { badge, squareBadge } from "./app/labels.js";
import { recentGames, savePgn } from "./app/sources.js";
import { get, set } from "./app/store.js";

const $ = (id) => document.getElementById(id);

// ---- Morphy's queen sacrifice, Paris 1858 ----

const OPERA = `[Event "Paris Opera"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duke Karl and Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

const dests = (text) => new Map(text.split(" ").map((item) => [item.slice(0, 2), item.slice(3).match(/../g)]));
const STEPS = [
  {
    fen: "4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16",
    dests: dests("a2:a3a4 b3:a3c3d3e3f3g3h3a4b4c4b5d5b6b7b8e6 c1:b1d2 c2:c3c4 d1:e1f1g1h1d2d3d4d5d6d7 f2:f3f4 g2:g3g4 g5:d2e3f4h4f6h6e7d8 h2:h3h4"),
    answer: ["b3", "b8"], label: "brilliant", reply: ["d7", "b8"],
    right: ["Brilliant!", "You gave up the queen, and it works. Now finish it."],
    wrong: ["There is something better.", "What could you give up here?"],
    hint: ["Not yet.", "Look at the queen."],
  },
  {
    fen: "1n2kb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2KR4 w k - 0 17",
    dests: dests("a2:a3a4 b2:b3b4 c1:b1d2 c2:c3c4 d1:e1f1g1h1d2d3d4d5d6d7d8 f2:f3f4 g2:g3g4 g5:d2e3f4h4f6h6e7d8 h2:h3h4"),
    answer: ["d1", "d8"], label: "best",
    right: ["Checkmate.", "Paul Morphy played this in Paris in 1858."],
    wrong: ["There is something better.", "The knight has left the d-file."],
    hint: ["Not yet.", "The rook can end it."],
  },
];

const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
let step = 0;
let misses = 0;
let timer;

const board = Chessground($("board"), {
  fen: STEPS[0].fen,
  coordinates: true,
  animation: { enabled: !calm, duration: 220 },
  premovable: { enabled: false },
  drawable: { enabled: false },
  // `after` is for the visitor's moves only, not Black's replies.
  movable: { free: false, color: "white", dests: STEPS[0].dests, showDests: true, events: { after: played } },
});

function say([title, rest], label) {
  $("say").replaceChildren(h("strong", {}, title), ` ${rest}`);
  $("mark").replaceChildren(...(label ? [badge(label, 32)] : []));
}

function mark(square, label) {
  board.setAutoShapes([{ orig: square, customSvg: { html: squareBadge(label, square.charCodeAt(0) - 97) } }]);
}

function played(from, to) {
  const { answer, label, reply, right, wrong, hint, fen, dests } = STEPS[step];
  clearTimeout(timer);
  board.set({ movable: { dests: new Map() } });
  if (from !== answer[0] || to !== answer[1]) {
    misses += 1;
    say(misses > 1 ? hint : wrong);
    timer = setTimeout(() => board.set({ fen, turnColor: "white", lastMove: undefined, movable: { color: "white", dests } }), 700);
    return;
  }
  say(right, label);
  mark(to, label);
  misses = 0;
  if (!reply) {
    $("show").textContent = "See the full review";
    $("show").onclick = openExample;
    return;
  }
  $("show").disabled = true;
  timer = setTimeout(() => {
    step += 1;
    board.setAutoShapes([]);
    board.move(...reply);
    board.set({ turnColor: "white", movable: { color: "white", dests: STEPS[step].dests } });
    $("show").disabled = false;
  }, 1300);
}

$("show").onclick = () => {
  clearTimeout(timer);
  const { fen, answer } = STEPS[step];
  board.set({ fen, turnColor: "white", lastMove: undefined });
  board.move(...answer);
  played(...answer);
};

async function openExample() {
  location.href = `app/#${await savePgn(OPERA)}`;
}

// ---- Your own games ----

$("start").onsubmit = async (event) => {
  event.preventDefault();
  const button = event.submitter ?? event.target.querySelector(".primary");
  const site = new FormData(event.target).get("site");
  const player = $("player").value.trim();
  const fail = (text) => {
    $("problem").textContent = text;
    $("problem").hidden = !text;
  };
  fail("");
  if (!player) return fail("Type your username first.");
  button.disabled = true;
  try {
    await recentGames(site, player, 1); // does this player exist?
    await set("accounts", { ...(await get("accounts")), [site]: player });
    location.href = "app/";
  } catch (problem) {
    fail(problem.message);
  } finally {
    button.disabled = false;
  }
};

// ---- Labels ----

const MEANING = {
  brilliant: ["Brilliant", "A sacrifice that works"],
  great: ["Great", "The only good move"],
  best: ["Best", "The engine's first choice"],
  excellent: ["Excellent", "Almost as strong"],
  good: ["Good", "Fine, with a slightly better one around"],
  book: ["Book", "Known opening theory"],
  inaccuracy: ["Inaccuracy", "Gives a little away"],
  mistake: ["Mistake", "Gives a lot away"],
  miss: ["Miss", "Lets the other side off"],
  blunder: ["Blunder", "Can cost you the game"],
};
$("labels").append(...Object.entries(MEANING).map(([label, [name, text]]) =>
  h("div", {}, badge(label, 36), h("dt", {}, name), h("dd", {}, text))));
