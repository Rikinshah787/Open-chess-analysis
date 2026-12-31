import { h } from "./dom.js";
import { showHome } from "./home.js";
import { showReview } from "./review.js";

const main = document.getElementById("main");
/** Shown by the extension on top of a Lichess page. */
const embedded = parent !== window && new URLSearchParams(location.search).has("embed");
const close = () => parent.postMessage("open-chess-analysis:close", "*");
if (embedded) document.querySelector(".top").append(h("button", { class: "back", onclick: close }, "Back to Lichess"));

let running = null;
/** The current screen's keyboard handler; returns whether it used the key. */
let onKey = null;

document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || event.target.closest?.("input, textarea, select")) return;
  if (onKey?.(event.key)) event.preventDefault();
  else if (embedded && event.key === "Escape") close();
});
window.addEventListener("hashchange", () => route());
route();

function route(message) {
  running?.abort();
  running = new AbortController();
  onKey = null;
  const [key, query] = decodeURIComponent(location.hash.slice(1)).split("?");
  document.querySelector(".new").hidden = !key || embedded;
  const screen = { main, signal: running.signal, setKeys: (handler) => (onKey = handler) };
  if (!key) return showHome(screen, message);
  return showReview(screen, key, new URLSearchParams(query), (problem) => {
    history.replaceState(null, "", "#");
    route(problem);
  });
}
