// Watches for the end of a game and then offers the review.
//
// Fair play: nothing is analysed or shown while a game is running. Whatever the
// page looks like, the site is asked first whether the game is really over.

const api = globalThis.browser ?? globalThis.chrome;

const sites = {
  "lichess.org": {
    find() {
      const id = location.pathname.match(/^\/(?:game\/)?([A-Za-z0-9]{8})(?:[A-Za-z0-9]{4})?(?:\/(?:white|black))?\/?$/)?.[1];
      // Only game pages have a round or analysis board.
      return id && document.querySelector("main.round, main.analyse") ? `lichess/${id}` : null;
    },
    // Unfinished correspondence games have an analysis page too; prepare() rejects those.
    looksFinished: () => Boolean(document.querySelector("main.round .result-wrap, main.analyse")),
    async prepare(key) {
      const response = await fetch(`/game/export/${key.split("/")[1]}?clocks=true&evals=true`, { headers: { Accept: "application/x-chess-pgn" } });
      if (!response.ok) return false;
      const pgn = await response.text();
      if (!/^\[Result "(1-0|0-1|1\/2-1\/2)"\]/m.test(pgn)) return false;
      await remember(key, { pgn });
      return true;
    },
    // Someone who opens the analysis board wants the whole review, not a summary.
    wantsScreen: () => Boolean(document.querySelector("main.analyse")),
    side: () => (document.querySelector(".cg-wrap.orientation-black") ? "black" : "white"),
  },
  "www.chess.com": {
    find() {
      const match = location.pathname.match(/^\/game\/(?:(live|daily)\/)?(\d+)/);
      return match ? `chesscom${match[1] === "daily" ? "-daily" : ""}/${match[2]}` : null;
    },
    looksFinished: () =>
      Boolean(document.querySelector('[class*="game-over"], [class*="game-result"]')) ||
      [...document.querySelectorAll("button, a")].some((el) => el.textContent.trim() === "Game Review"),
    async prepare(key) {
      const [site, id] = key.split("/");
      const response = await fetch(`/callback/${site === "chesscom" ? "live" : "daily"}/game/${id}`);
      if (!response.ok) return false;
      const chesscom = await response.text();
      if (JSON.parse(chesscom).game?.isFinished !== true) return false;
      await remember(key, { chesscom });
      return true;
    },
    wantsScreen: () => false,
    side: () => (document.querySelector("wc-chess-board.flipped, .board.flipped") ? "black" : "white"),
  },
};

/** Hands the game to the review page. */
async function remember(key, fields) {
  const name = `game:${key}`;
  const saved = (await api.storage.local.get(name))[name];
  // Lichess may have analysed the game since it was saved.
  const better = fields.pgn?.includes("[%eval ") && !saved?.pgn?.includes("[%eval ");
  if (!saved?.pgn || better) await api.storage.local.set({ [name]: { ...saved, ...fields } });
}

/** Connects the Lichess account that is logged in here, so nobody has to type it. */
async function connectAccount() {
  if (location.hostname !== "lichess.org") return;
  const user = document.body.dataset.user;
  if (!user) return;
  const { accounts = {} } = await api.storage.local.get("accounts");
  // null means the player disconnected it on purpose.
  if (accounts.lichess === undefined) await api.storage.local.set({ accounts: { ...accounts, lichess: user } });
}

const site = sites[location.hostname];
/** Seconds a game has to be seen running before its end opens the card by itself. */
const WATCHED = 5;
const MAX_CHECKS = 6;

let game = null;
let host = null;

function reset(key) {
  host?.remove();
  host = null;
  game = key && { key, seconds: 0, checks: 0, wait: 0, done: false };
}

function mount(height, content) {
  host?.remove();
  host = document.createElement("div");
  host.style.cssText = `all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483000;width:${height ? "300px" : "auto"}`;
  // A closed shadow root keeps the site's styles out.
  host.attachShadow({ mode: "closed" }).append(content);
  document.body.append(host);
}

function showCard() {
  const { key } = game;
  const frame = document.createElement("iframe");
  frame.src = api.runtime.getURL(`app/card.html?game=${encodeURIComponent(key)}&side=${site.side()}`);
  frame.title = "Open-chess-analysis game review";
  frame.style.cssText = "display:block;width:300px;height:290px;border:0;border-radius:14px;box-shadow:0 8px 30px rgb(0 0 0/.45);color-scheme:normal";
  mount(true, frame);
  game.frame = frame;
}

/** The full review, on top of the page. */
function showScreen() {
  const frame = document.createElement("iframe");
  frame.src = api.runtime.getURL(`app/index.html?embed=1#${game.key}?side=${site.side()}`);
  frame.title = "Open-chess-analysis game review";
  frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;color-scheme:normal";
  frame.allow = "clipboard-write"; // for Share link and Copy PGN
  // The arrow keys should step through the review, not the page behind it.
  frame.addEventListener("load", () => frame.focus());
  mount(true, frame);
  game.frame = frame;
}

const open = () => (site.wantsScreen() ? showScreen() : showCard());

function showButton() {
  const button = document.createElement("button");
  button.textContent = "Review with Open-chess-analysis";
  button.style.cssText = "font:650 14px system-ui,sans-serif;color:#fff;background:#0b7d70;border:0;border-radius:10px;padding:11px 16px;cursor:pointer;box-shadow:0 4px 16px rgb(0 0 0/.4)";
  button.addEventListener("click", async () => {
    const current = game;
    button.disabled = true;
    // Picks up a Lichess analysis that finished while this page was open.
    await site.prepare(current.key).catch(() => false);
    if (current === game) open();
  });
  mount(false, button);
}

addEventListener("message", (event) => {
  if (event.data === "open-chess-analysis:close" && game?.frame && event.source === game.frame.contentWindow) {
    host?.remove();
    host = null;
    if (site.wantsScreen()) showButton();
  }
});

async function tick() {
  const key = site.find();
  if (key !== (game?.key ?? null)) reset(key);
  const current = game;
  if (!current || current.done || current.busy) return;
  if (!site.looksFinished()) {
    current.seconds++;
    return;
  }
  if (current.wait-- > 0 || current.checks >= MAX_CHECKS) return;
  current.checks++;
  current.wait = 2 ** current.checks;
  current.busy = true;
  try {
    const finished = await site.prepare(key);
    if (!finished || current !== game) return;
    current.done = true;
    const { auto = true } = await api.storage.local.get("auto");
    if (current !== game) return;
    if (auto && (site.wantsScreen() || current.seconds >= WATCHED)) open();
    else showButton();
  } catch (error) {
    console.warn("Open-chess-analysis could not read this game yet", error);
  } finally {
    current.busy = false;
  }
}

connectAccount();
const timer = setInterval(() => {
  // After an extension update this old copy has lost its connection.
  if (!api.runtime?.id) return clearInterval(timer);
  tick();
}, 1000);
