// Getting games: from a link, a username or pasted PGN.

import { getGame, saveGame } from "./store.js";

export const inExtension = Boolean(globalThis.chrome?.runtime?.id);

// Eight-letter Lichess pages that look like game ids.
const NOT_GAMES = new Set(["training", "analysis", "practice", "features", "streamer"]);

/** The key of the game a link points to, such as "lichess/q7ZvsdUF", or null. */
export function gameKey(text) {
  let url;
  try {
    url = new URL(/^https?:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "");
  if (host === "lichess.org") {
    // Players see a 12-character link; the first 8 are the public game id.
    const id = url.pathname.match(/^\/(?:game\/(?:export\/)?|embed\/(?:game\/)?)?([A-Za-z0-9]{8})(?:[A-Za-z0-9]{4})?(?:\/|$)/)?.[1];
    return id && !NOT_GAMES.has(id) ? `lichess/${id}` : null;
  }
  if (host === "chess.com") {
    const match = url.pathname.match(/^\/(?:analysis\/)?game\/(?:(live|daily)\/)?(\d+)/);
    return match ? `chesscom${match[1] === "daily" ? "-daily" : ""}/${match[2]}` : null;
  }
  return null;
}

export function gameUrl(key) {
  const [site, id] = key.split("/");
  if (site === "lichess") return `https://lichess.org/${id}`;
  if (site === "chesscom") return `https://www.chess.com/game/live/${id}`;
  if (site === "chesscom-daily") return `https://www.chess.com/game/daily/${id}`;
  return null;
}

async function request(url, site, accept) {
  let response;
  try {
    response = await fetch(url, { headers: accept ? { Accept: accept } : {} });
  } catch {
    throw new Error(`Could not reach ${site}. Check your connection, or paste the PGN instead.`);
  }
  if (response.status === 404) throw new Error(`${site} does not know that game or player.`);
  if (response.status === 429) throw new Error(`${site} is asking us to slow down. Try again in a minute.`);
  if (!response.ok) throw new Error(`${site} answered with an error (${response.status}). You can paste the PGN instead.`);
  return response;
}

/** Stores pasted PGN and returns its key. */
export async function savePgn(pgn) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pgn));
  const id = [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
  await saveGame(`pgn/${id}`, { pgn });
  return `pgn/${id}`;
}

/** The PGN for a key. `core` converts chess.com's own format. */
export async function loadPgn(key, core) {
  const saved = await getGame(key);
  if (saved?.pgn) return saved.pgn;
  const pgn = saved?.chesscom ? core.chesscomToPgn(saved.chesscom) : await download(key, core);
  await saveGame(key, { pgn, chesscom: undefined });
  return pgn;
}

async function download(key, core) {
  const [site, id] = key.split("/");
  if (site === "lichess") {
    const response = await request(`https://lichess.org/game/export/${id}?clocks=true&evals=true`, "Lichess", "application/x-chess-pgn");
    const pgn = await response.text();
    if (/^\[Result "\*"\]/m.test(pgn)) throw new Error("This game is still being played. Reviews open once it is over.");
    return pgn;
  }
  if (site === "chesscom" || site === "chesscom-daily") {
    if (!inExtension) {
      throw new Error("chess.com only shares single games with its own pages. Connect your username to find the game, paste its PGN, or use the browser extension.");
    }
    const kind = site === "chesscom" ? "live" : "daily";
    const response = await request(`https://www.chess.com/callback/${kind}/game/${id}`, "chess.com");
    return core.chesscomToPgn(await response.text());
  }
  throw new Error("This review is no longer stored on this device. Paste the PGN again.");
}

/** Recent finished games of a player, newest first. */
export function recentGames(site, name, max = 20) {
  return site === "lichess" ? lichessGames(name, max) : chesscomGames(name, max);
}

const tag = (pgn, name) => pgn.match(new RegExp(`^\\[${name} "(.*)"\\]`, "m"))?.[1];

function entry(key, pgn, speed, time) {
  return {
    key,
    pgn,
    // Lichess already analysed it, so the report opens at once.
    evaluated: pgn.includes("[%eval "),
    speed,
    time,
    white: tag(pgn, "White") ?? "?",
    black: tag(pgn, "Black") ?? "?",
    whiteElo: tag(pgn, "WhiteElo"),
    blackElo: tag(pgn, "BlackElo"),
    result: tag(pgn, "Result") ?? "*",
  };
}

async function lichessGames(name, max) {
  const query = `max=${max}&pgnInJson=true&clocks=true&evals=true&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence`;
  const response = await request(`https://lichess.org/api/games/user/${encodeURIComponent(name)}?${query}`, "Lichess", "application/x-ndjson");
  return (await response.text())
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((game) => game.pgn && !["created", "started", "aborted", "noStart"].includes(game.status))
    .map((game) => entry(`lichess/${game.id}`, game.pgn, game.speed, game.createdAt));
}

async function chesscomGames(name, max) {
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(name.toLowerCase())}/games/archives`;
  const { archives } = await (await request(base, "chess.com")).json();
  const games = [];
  // Months are separate files; the newest may only hold a game or two.
  for (const url of archives.slice(-3).reverse()) {
    if (games.length >= max) break;
    if (!url.startsWith("https://api.chess.com/")) continue;
    const month = await (await request(url, "chess.com")).json();
    games.push(
      ...month.games
        .filter((game) => game.pgn && game.rules === "chess" && gameKey(game.url))
        .map((game) => entry(gameKey(game.url), game.pgn, game.time_class, game.end_time * 1000))
        .reverse(),
    );
  }
  return games.slice(0, max);
}
