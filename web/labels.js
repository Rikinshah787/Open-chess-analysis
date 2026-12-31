import { h } from "./dom.js";

// Every label has its own symbol as well as a colour, so neither has to be told
// apart by hue alone. `ink` is the symbol's colour on the badge.
export const LABELS = {
  brilliant: { name: "Brilliant", symbol: "!!", color: "#12a594", ink: "#fff" },
  great: { name: "Great", symbol: "!", color: "#4a7fd6", ink: "#fff" },
  best: { name: "Best", symbol: "★", color: "#4f9a3c", ink: "#fff" },
  excellent: { name: "Excellent", symbol: "✓", color: "#6fa85a", ink: "#fff" },
  good: { name: "Good", symbol: "+", color: "#87a878", ink: "#14161b" },
  book: { name: "Book", symbol: "≡", color: "#a98563", ink: "#fff" },
  forced: { name: "Forced", symbol: "→", color: "#8b919c", ink: "#14161b" },
  inaccuracy: { name: "Inaccuracy", symbol: "?!", color: "#f2c037", ink: "#14161b" },
  mistake: { name: "Mistake", symbol: "?", color: "#ee8a3a", ink: "#14161b" },
  miss: { name: "Miss", symbol: "✕", color: "#ec6f7b", ink: "#14161b" },
  blunder: { name: "Blunder", symbol: "??", color: "#d1323a", ink: "#fff" },
};

/** Labels worth pointing out in the move list and on the graph. */
export const NOTABLE = new Set(["brilliant", "great", "inaccuracy", "mistake", "miss", "blunder"]);

export function badge(label, size = 20) {
  const { name, symbol, color, ink } = LABELS[label];
  const svg = h("svg", { viewBox: "0 0 100 100", width: size, height: size, class: "badge", role: "img", "aria-label": name });
  svg.append(...badgeParts(symbol, color, ink));
  return svg;
}

function badgeParts(symbol, color, ink) {
  return [
    h("circle", { cx: 50, cy: 50, r: 50, fill: color }),
    h("text", { x: 50, y: 53, fill: ink, "font-size": symbol.length > 1 ? 58 : 66, "font-weight": 800, "text-anchor": "middle", "dominant-baseline": "central", "font-family": "system-ui, sans-serif" }, symbol),
  ];
}

/** The badge as markup for a corner of a board square (100×100 units). */
export function squareBadge(label, column) {
  const { symbol, color, ink } = LABELS[label];
  const group = h("g", { transform: `translate(${column === 7 ? 62 : 78} -8) scale(.38)` });
  group.append(...badgeParts(symbol, color, ink));
  return group.outerHTML;
}
