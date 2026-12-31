/** Engine score of a position from White's side: "+1.3", "-M4", or the result of a finished game. */
export function scoreText(report, index) {
  const position = report.positions[index];
  if (report.moves[index - 1]?.san.endsWith("#")) return position.win > 0.5 ? "1-0" : "0-1";
  if ("mate" in position) return `${position.mate < 0 ? "-" : "+"}M${Math.abs(position.mate)}`;
  const pawns = position.cp / 100;
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`.replace("-0.0", "0.0");
}

const start = (report) => {
  const [, turn, , , , number] = report.positions[0].fen.split(" ");
  return { black: turn === "b", number: Number(number) };
};

/** Whether move `index` was White's, and its number. */
export function moveNumber(report, index) {
  const { black, number } = start(report);
  const half = index + (black ? 1 : 0);
  return { white: half % 2 === 0, number: number + Math.floor(half / 2) };
}

export function moveName(report, index) {
  const { white, number } = moveNumber(report, index);
  return `${number}${white ? "." : "..."} ${report.moves[index].san}`;
}

export const percent = (value) => (value === null || value === undefined ? "–" : value.toFixed(1));

/** Winning chances (0-1) of the side to move, from an engine line. See core/src/score.rs. */
export function winOf({ cp, mate }) {
  const capped = mate !== undefined ? (mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, cp));
  return 1 / (1 + Math.exp(-0.00368208 * capped));
}

/** "+1.3" from White's side, for a line from the side to move in `fen`. */
export function lineScore({ cp, mate }, fen) {
  const sign = fen.split(" ")[1] === "w" ? 1 : -1;
  if (mate !== undefined) return `${mate * sign < 0 ? "-" : "+"}M${Math.abs(mate)}`;
  const pawns = (cp * sign) / 100;
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`.replace("-0.0", "0.0");
}

const MATE = /^(1-0|0-1)$/;
const NAGS = { brilliant: "$3", great: "$1", inaccuracy: "$6", mistake: "$2", miss: "$2", blunder: "$4" };

/** "4... Nc6 5. h3 Bxf3", for a line that starts instead of move `index`. */
function numbered(report, index, line) {
  return line
    .map((step, i) => {
      const { white, number } = moveNumber(report, index + i);
      return `${white ? `${number}. ` : i === 0 ? `${number}... ` : ""}${step.san}`;
    })
    .join(" ");
}

/** The game with labels, scores and best lines, for Lichess studies and other tools. */
export function annotatedPgn(report) {
  const clean = (text) => text.replaceAll("}", ")");
  const tags = Object.entries(report.headers).map(([name, value]) => `[${name} "${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"]`);
  const body = report.moves.map((move, i) => {
    const { white, number } = moveNumber(report, i);
    const score = scoreText(report, i + 1);
    const evaluation = MATE.test(score) ? "" : `[%eval ${score.replace("+M", "#").replace("-M", "#-").replace("+", "")}]`;
    const note = NAGS[move.label] ? clean(move.comment) : "";
    const remarks = [evaluation, note].filter(Boolean).join(" ");
    const best = NAGS[move.label] && move.best
      ? ` (${numbered(report, i, move.best)})`
      : "";
    return `${number}${white ? "." : "..."} ${move.san}${NAGS[move.label] ? ` ${NAGS[move.label]}` : ""}${remarks && ` { ${remarks} }`}${best}`;
  });
  // Pasted moves may come without a result; a mate on the board speaks for itself.
  const last = scoreText(report, report.moves.length);
  const result = report.headers.Result ?? (MATE.test(last) ? last : "*");
  return `${tags.map((line) => `${line}\n`).join("")}${tags.length ? "\n" : ""}${body.join(" ")} ${result}\n`;
}
