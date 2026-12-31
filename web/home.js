// The start page: connected accounts with their latest games, and pasting.

import { h } from "./dom.js";
import { LEVELS } from "./engine.js";
import { loadCore } from "./session.js";
import { gameKey, recentGames, savePgn } from "./sources.js";
import { get, getGame, saveGame, set } from "./store.js";

const SITES = { lichess: "Lichess", chesscom: "chess.com" };
/** How often to look for a game that just ended while this page is open. */
const POLL = 20_000;

const EXAMPLE = `[Event "Paris Opera"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duke Karl and Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

export async function showHome({ main, signal }, message) {
  document.title = "Open-chess-analysis: free game review";
  const [level = "standard", accounts = {}] = await Promise.all([get("level"), get("accounts")]);
  if (signal.aborted) return;

  const error = h("p", { class: "error", role: "alert", hidden: !message }, message ?? "");
  const fail = (text) => {
    error.textContent = text;
    error.hidden = !text;
  };
  const reload = () => showHome({ main, signal });

  main.className = "home";
  main.replaceChildren(
    h("div", { class: "intro" },
      h("h1", {}, "See where the game turned"),
      h("p", { class: "lead" }, "Every brilliant move, miss and blunder from your Lichess and chess.com games. Free, with no limit, and analysed on your own computer.")),
    error,
    h("div", { class: "columns" },
      h("div", { class: "stack" }, Object.keys(SITES).map((site) => accountPanel(site, accounts, { fail, reload, signal }))),
      pastePanel(level, fail)));
}

// ---- Accounts ----

function accountPanel(site, accounts, { fail, reload, signal }) {
  const name = accounts[site];
  const save = async (value) => {
    // null, not absent: the extension must not connect it again by itself.
    await set("accounts", { ...accounts, [site]: value });
    reload();
  };

  if (!name) {
    const field = h("input", { id: `name-${site}`, autocomplete: "username", autocapitalize: "none", spellcheck: "false", placeholder: "Username" });
    const button = h("button", { class: "primary" }, "Connect");
    return h("form", {
      class: "panel connect",
      onsubmit: async (event) => {
        event.preventDefault();
        fail("");
        const player = field.value.trim();
        if (!player) return fail(`Type your ${SITES[site]} username first.`);
        button.disabled = true;
        try {
          await recentGames(site, player, 1); // does this player exist?
          await save(player);
        } catch (problem) {
          fail(problem.message);
          button.disabled = false;
        }
      },
    },
      h("label", { for: field.id }, `Connect ${SITES[site]}`),
      h("div", { class: "fields" }, field, button),
      h("p", { class: "muted small" }, "Only your public games are read. No password needed."));
  }

  const list = h("div", { class: "games", "aria-live": "polite" }, h("p", { class: "muted" }, "Loading your games…"));
  const status = h("p", { class: "muted small", hidden: site !== "lichess" }, h("span", { class: "live-dot" }), "Leave this page open and your next game opens here when it ends.");
  loadGames();
  if (site === "lichess") watchForNewGames();

  return h("section", { class: "panel" },
    h("div", { class: "panel-head" },
      h("h2", {}, SITES[site]), h("span", { class: "muted" }, name),
      h("button", { class: "link", onclick: () => save(null) }, "Disconnect")),
    list, status);

  async function loadGames() {
    try {
      const games = await recentGames(site, name, 12);
      const rows = await Promise.all(games.map((game) => gameRow(game, name)));
      if (signal.aborted) return;
      list.replaceChildren(...(rows.length ? rows : [h("p", { class: "muted" }, "No recent standard games yet.")]));
    } catch (problem) {
      list.replaceChildren(h("p", { class: "muted" }, problem.message), h("button", { class: "link", onclick: loadGames }, "Try again"));
    }
  }

  /** Opens the review by itself once a new game shows up. */
  async function watchForNewGames() {
    let newest;
    const look = async () => {
      if (signal.aborted) return;
      try {
        // Two, because the newest may still be running and is then left out.
        const [game] = await recentGames(site, name, 2);
        if (signal.aborted) return;
        if (newest !== undefined && game && game.key !== newest) return void openGame(game, name);
        newest = game?.key ?? null;
      } catch {
        // Offline or rate limited: the next look may work.
      }
      setTimeout(look, POLL);
    };
    look();
  }
}

const isBlack = (game, player) => game.black.toLowerCase() === player.toLowerCase();

async function openGame(game, player) {
  await saveGame(game.key, { pgn: game.pgn });
  location.hash = `${game.key}${isBlack(game, player) ? "?side=black" : ""}`;
}

async function gameRow(game, player) {
  const black = isBlack(game, player);
  const [white, other] = game.result.split("-");
  const points = black ? other : white;
  const outcome = points === "1" ? "Won" : points === "0" ? "Lost" : "Draw";
  const reviewed = Boolean((await getGame(game.key))?.evals);
  const day = new Date(game.time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return h("button", { type: "button", class: "game", onclick: () => openGame(game, player) },
    h("span", { class: `outcome ${outcome.toLowerCase()}` }, outcome),
    h("span", { class: "names" },
      h("span", { class: `chip ${black ? "black" : "white"}`, title: `You had ${black ? "Black" : "White"}` }),
      `${black ? game.white : game.black} `, h("span", { class: "muted" }, (black ? game.whiteElo : game.blackElo) ?? "")),
    h("span", { class: "muted when" }, reviewed ? "Reviewed" : game.evaluated ? "Lichess analysis" : "", h("span", {}, `${game.speed}, ${day}`)));
}

// ---- Pasting ----

function pastePanel(level, fail) {
  const input = h("textarea", { id: "game", rows: 5, spellcheck: "false", placeholder: "https://lichess.org/… or 1. e4 e5 2. Nf3 …" });
  const open = async (text) => {
    fail("");
    if (!text) return fail("Paste a game link or a PGN first.");
    const key = gameKey(text);
    if (key) return void (location.hash = key);
    if (/^https?:\S+$/.test(text)) return fail("That link is not a Lichess or chess.com game.");
    try {
      (await loadCore()).parseGame(text);
      location.hash = await savePgn(text);
    } catch (problem) {
      fail(problem.message);
    }
  };
  return h("form", {
    class: "panel paste",
    onsubmit: (event) => {
      event.preventDefault();
      open(input.value.trim());
    },
  },
    h("label", { for: "game" }, "Or paste a game link or PGN"), input,
    h("fieldset", { class: "levels" }, h("legend", {}, "Analysis"),
      Object.entries(LEVELS).map(([id, { label }]) =>
        h("label", {}, h("input", { type: "radio", name: "level", value: id, checked: id === level, onchange: () => set("level", id) }), h("span", {}, label)))),
    h("button", { class: "primary" }, "Review this game"),
    h("button", { type: "button", class: "link", onclick: () => open(EXAMPLE) }, "Show me an example: Morphy's Opera Game"));
}
