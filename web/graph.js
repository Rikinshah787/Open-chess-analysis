import { h } from "./dom.js";
import { badge, LABELS, NOTABLE } from "./labels.js";
import { moveName, scoreText } from "./format.js";

const HEIGHT = 92;

/** White's winning chances over the game. Hover to read, click to jump. */
export function evalGraph(report, onSelect) {
  const { positions, moves } = report;
  const last = positions.length - 1;
  const tooltip = h("div", { class: "tooltip", hidden: true });
  const svg = h("svg", { height: HEIGHT, role: "img", "aria-label": "White's winning chances after each move. The move list has the same information as text." });
  const root = h("div", { class: "graph" }, svg, tooltip);
  let width = 0;
  let current = 0;
  let hover = null;
  let cursor;
  let crosshair;

  const x = (i) => (i / last) * width;
  const y = (i) => 6 + (1 - positions[i].win) * (HEIGHT - 12);

  function draw() {
    if (!width) return;
    const points = positions.map((_, i) => `${x(i).toFixed(1)},${y(i).toFixed(1)}`);
    cursor = h("line", { y1: 0, y2: HEIGHT, class: "cursor" });
    crosshair = h("line", { y1: 0, y2: HEIGHT, class: "crosshair" });
    svg.setAttribute("width", width);
    svg.replaceChildren(
      h("path", { class: "white-area", d: `M0,${HEIGHT}L${points.join("L")}L${width},${HEIGHT}Z` }),
      h("line", { x1: 0, x2: width, y1: HEIGHT / 2, y2: HEIGHT / 2, class: "even" }),
      cursor,
      crosshair,
      ...moves.flatMap((move, i) =>
        NOTABLE.has(move.label) && move.label !== "inaccuracy"
          ? [h("circle", { cx: x(i + 1), cy: y(i + 1), r: 4, fill: LABELS[move.label].color, class: "dot" })]
          : [],
      ),
    );
    place();
  }

  function place() {
    if (!cursor) return;
    for (const [line, i] of [[cursor, current], [crosshair, hover]]) {
      line.style.display = i === null ? "none" : "";
      line.setAttribute("x1", x(i ?? 0));
      line.setAttribute("x2", x(i ?? 0));
    }
    tooltip.hidden = hover === null;
    if (hover === null) return;
    const move = moves[hover - 1];
    tooltip.replaceChildren(
      h("strong", {}, scoreText(report, hover)),
      move ? h("span", {}, badge(move.label, 14), ` ${moveName(report, hover - 1)} ${LABELS[move.label].name}`) : h("span", {}, "Start"),
    );
    const half = tooltip.offsetWidth / 2;
    tooltip.style.left = `${Math.max(half, Math.min(width - half, x(hover)))}px`;
  }

  const nearest = (event) => {
    const box = svg.getBoundingClientRect();
    return Math.max(0, Math.min(last, Math.round(((event.clientX - box.left) / box.width) * last)));
  };
  svg.addEventListener("pointermove", (event) => {
    hover = nearest(event);
    place();
  });
  svg.addEventListener("pointerleave", () => {
    hover = null;
    place();
  });
  svg.addEventListener("click", (event) => onSelect(nearest(event)));
  new ResizeObserver(([entry]) => {
    width = entry.contentRect.width;
    draw();
  }).observe(root);

  return {
    el: root,
    select(ply) {
      current = ply;
      place();
    },
  };
}
