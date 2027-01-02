// Drives the content script with a stand-in page: `node --test tests/`
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../extension/content.js", import.meta.url), "utf8");

/** A page with a clock we control. `state` can change while the "game" goes on. */
function page(state) {
  const stored = { ...state.stored };
  const fetched = [];
  const mounted = [];
  let receive;
  let tick;
  const element = (tag) => ({
    tag, style: {}, children: [],
    attachShadow() { return { append: (child) => this.children.push(child) }; },
    addEventListener(_, handler) { this.click = handler; },
    remove() { mounted.splice(mounted.indexOf(this), 1); },
  });
  const context = {
    URL, encodeURIComponent, console: { warn() {} },
    location: state.location,
    addEventListener: (_, handler) => (receive = handler),
    setInterval: (callback) => ((tick = callback), 1),
    clearInterval() {},
    document: {
      createElement: element,
      body: { dataset: state.user ? { user: state.user } : {}, append: (el) => mounted.push(el) },
      querySelector: (selector) => (state.selectors.some((s) => selector.includes(s)) ? {} : null),
      querySelectorAll: () => (state.buttons ?? []).map((textContent) => ({ textContent })),
    },
    fetch: async (url) => {
      fetched.push(url);
      const text = url.startsWith("/game/export/")
        ? `[White "A"]\n[Result "${state.result ?? "1-0"}"]\n\n1. e4 ${state.analysed ? "{ [%eval 0.3] } " : ""}*`
        : JSON.stringify({ game: { isFinished: state.finished } });
      return { ok: true, text: async () => text };
    },
    chrome: {
      runtime: { id: "x", getURL: (path) => `chrome-extension://x/${path}` },
      storage: { local: { get: async (key) => ({ [key]: stored[key] }), set: async (value) => Object.assign(stored, value) } },
    },
  };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  return {
    fetched, stored,
    close: () => receive({ data: "open-chess-analysis:close", source: undefined }),
    shown: () => mounted[0]?.children[0],
    async seconds(n) {
      for (let i = 0; i < n; i++) {
        tick();
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
}

const chesscom = { hostname: "www.chess.com", pathname: "/game/191350623426" };
const lichess = { hostname: "lichess.org", pathname: "/q7ZvsdUFabcd" };

test("chess.com: nothing happens during a game, the card opens at the end", async () => {
  const state = { location: chesscom, selectors: [], finished: false };
  const p = page(state);
  await p.seconds(30);
  assert.equal(p.shown(), undefined);
  assert.deepEqual(p.fetched, [], "no request while the game runs");

  Object.assign(state, { buttons: ["Game Review"], finished: true });
  await p.seconds(3);
  assert.deepEqual(p.fetched, ["/callback/live/game/191350623426"]);
  assert.equal(p.shown().tag, "iframe");
  assert.match(p.shown().src, /card\.html\?game=chesscom%2F191350623426&side=white$/);
  assert.ok(p.stored["game:chesscom/191350623426"].chesscom);
});

test("chess.com: a page that looks finished is not trusted if the game is not", async () => {
  const p = page({ location: chesscom, selectors: ["game-over"], finished: false });
  await p.seconds(300);
  assert.equal(p.shown(), undefined);
  assert.ok(p.fetched.length <= 6, `${p.fetched.length} requests`);
});

test("an old game gets a button instead of starting by itself", async () => {
  const p = page({ location: chesscom, selectors: ["game-over"], finished: true });
  await p.seconds(3);
  assert.equal(p.shown().tag, "button");
  await p.shown().click();
  assert.equal(p.shown().tag, "iframe");
});

test("the automatic card can be switched off", async () => {
  const state = { location: chesscom, selectors: [], finished: true, stored: { auto: false } };
  const p = page(state);
  await p.seconds(10);
  state.selectors = ["game-over"];
  await p.seconds(3);
  assert.equal(p.shown().tag, "button");
});

test("lichess: uses the public game id and the player's side", async () => {
  const state = { location: lichess, selectors: ["main.round,"] };
  const p = page(state);
  await p.seconds(10);
  assert.equal(p.shown(), undefined);
  state.selectors = ["main.round", "orientation-black"];
  await p.seconds(3);
  assert.match(p.shown().src, /game=lichess%2Fq7ZvsdUF&side=black$/);
});

test("lichess: other pages are left alone, and leaving a game removes the card", async () => {
  const other = page({ location: { hostname: "lichess.org", pathname: "/training" }, selectors: [] });
  await other.seconds(10);
  assert.equal(other.shown(), undefined);

  const state = { location: { ...lichess }, selectors: ["main.round"] };
  const p = page(state);
  await p.seconds(3);
  assert.ok(p.shown());
  state.location.pathname = "/";
  await p.seconds(1);
  assert.equal(p.shown(), undefined);
});

test("lichess: the analysis page opens the full review straight away", async () => {
  const p = page({ location: { hostname: "lichess.org", pathname: "/q7ZvsdUF/black" }, selectors: ["main.analyse", "orientation-black"] });
  await p.seconds(1);
  assert.match(p.shown().src, /app\/index\.html\?embed=1#lichess\/q7ZvsdUF\?side=black$/);
  assert.match(p.stored["game:lichess/q7ZvsdUF"].pgn, /1\. e4/);

  p.close();
  assert.equal(p.shown().tag, "button", "a way back in");
  await p.shown().click();
  assert.equal(p.shown().tag, "iframe");
});

test("lichess: recognises the newer /game/ addresses", async () => {
  for (const pathname of ["/game/q7ZvsdUF", "/game/q7ZvsdUF/black", "/game/q7ZvsdUFabcd"]) {
    const p = page({ location: { hostname: "lichess.org", pathname }, selectors: ["main.analyse"] });
    await p.seconds(1);
    assert.match(p.shown()?.src ?? "nothing shown", /#lichess\/q7ZvsdUF\?side=white$/, pathname);
  }
});

test("lichess: analysing an unfinished correspondence game shows nothing", async () => {
  const p = page({ location: lichess, selectors: ["main.analyse"], result: "*" });
  await p.seconds(200);
  assert.equal(p.shown(), undefined);
  assert.ok(p.fetched.length <= 6);
});

test("lichess: with automatic reviews off, analysis only gets a button", async () => {
  const p = page({ location: lichess, selectors: ["main.analyse"], stored: { auto: false } });
  await p.seconds(2);
  assert.equal(p.shown().tag, "button");
});

test("lichess: takes over an analysis that Lichess finished later", async () => {
  const state = { location: lichess, selectors: ["main.analyse"] };
  const p = page(state);
  await p.seconds(1);
  const saved = p.stored["game:lichess/q7ZvsdUF"];
  assert.doesNotMatch(saved.pgn, /%eval/);
  saved.evals = ["engine work"];

  state.analysed = true;
  p.close();
  await p.shown().click();
  assert.match(p.stored["game:lichess/q7ZvsdUF"].pgn, /%eval 0\.3/);
  assert.deepEqual(p.stored["game:lichess/q7ZvsdUF"].evals, ["engine work"], "our own work is kept");
});

test("leaving while the button is loading opens nothing", async () => {
  const state = { location: { ...lichess }, selectors: ["main.analyse"], stored: { auto: false } };
  const p = page(state);
  await p.seconds(2);
  const loading = p.shown().click();
  state.location.pathname = "/";
  await p.seconds(1);
  await loading;
  assert.equal(p.shown(), undefined);
});

test("lichess: connects the account that is logged in, unless told not to", async () => {
  const at = { location: { hostname: "lichess.org", pathname: "/" }, selectors: [], user: "ada" };
  const accounts = async (state) => {
    const p = page({ ...at, ...state });
    await p.seconds(1);
    return p.stored.accounts && { ...p.stored.accounts };
  };
  assert.deepEqual(await accounts({}), { lichess: "ada" });
  assert.deepEqual(await accounts({ stored: { accounts: { chesscom: "bob" } } }), { chesscom: "bob", lichess: "ada" });
  assert.deepEqual(await accounts({ stored: { accounts: { lichess: "carl" } } }), { lichess: "carl" }, "keeps the player's choice");
  assert.deepEqual(await accounts({ stored: { accounts: { lichess: null } } }), { lichess: null }, "stays disconnected");
  assert.equal(await accounts({ user: undefined }), undefined);
});
