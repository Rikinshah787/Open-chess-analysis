// The small card the extension shows on the game page once a game is over.

import { h } from "./dom.js";
import { percent } from "./format.js";
import { badge, LABELS } from "./labels.js";
import { review } from "./session.js";

const main = document.getElementById("main");
const params = new URLSearchParams(location.search);
const key = params.get("game");
const side = params.get("side") === "black" ? "black" : "white";

const close = h("button", { class: "close", "aria-label": "Close", onclick: () => parent.postMessage("open-chess-analysis:close", "*") }, "✕");
const head = h("header", {}, h("img", { src: "icons/48.png", alt: "", width: 18, height: 18 }), "Open-chess-analysis", close);
const bar = h("progress", { max: 1, value: 0, "aria-label": "Analysis progress" });
const status = h("p", { class: "muted" }, "Reviewing your game…");
const working = new AbortController();
const open = h("button", {
  class: "primary",
  onclick: () => {
    chrome.tabs.create({ url: chrome.runtime.getURL(`app/index.html#${key}?side=${side}`) });
    // The full review carries on from what is done here.
    working.abort();
    parent.postMessage("open-chess-analysis:close", "*");
  },
}, "Open full review");
main.replaceChildren(head, status, bar);

const labels = ["brilliant", "great", "best", "mistake", "miss", "blunder"];
const other = side === "white" ? "black" : "white";

function show(report, final) {
  const name = (color) => report.headers[color === "white" ? "White" : "Black"] ?? color;
  main.replaceChildren(
    head,
    h("div", { class: "scores" }, [side, other].map((color) =>
      h("div", {}, h("span", { class: `accuracy ${color}` }, percent(report[color].accuracy)), h("span", { class: "muted name" }, name(color))))),
    h("ul", { class: "counts" }, labels.map((label) =>
      h("li", { title: LABELS[label].name }, badge(label, 20), h("strong", {}, String(report[side].counts[label] ?? 0)), h("span", { class: "muted" }, LABELS[label].name)))),
    open);
  // A thin line along the top edge while the key moves get a closer look.
  if (!final) main.append(bar);
  bar.className = "edge";
}

try {
  // Two engines at most: the player may already be in the next game.
  await review(key, {
    level: "standard",
    workers: 2,
    signal: working.signal,
    onReport: show,
    onProgress: (_pass, share) => (bar.value = share),
  });
} catch (problem) {
  if (!working.signal.aborted) {
    console.error(problem);
    main.replaceChildren(head, h("p", {}, problem.message));
  }
}
