// Finished reviews and settings, kept on this device only. Uses the extension's
// storage inside the extension and localStorage on the website.

const MAX_GAMES = 40;
const extension = globalThis.chrome?.storage?.local;

export async function get(key) {
  if (extension) return (await extension.get(key))[key];
  try {
    return JSON.parse(localStorage.getItem(key)) ?? undefined;
  } catch {
    return undefined;
  }
}

export async function set(key, value) {
  if (extension) return extension.set({ [key]: value });
  localStorage.setItem(key, JSON.stringify(value));
}

async function remove(keys) {
  if (extension) return extension.remove(keys);
  keys.forEach((key) => localStorage.removeItem(key));
}

export const getGame = (key) => get(`game:${key}`);

/** Adds to what is stored for a game and forgets the oldest games. */
export async function saveGame(key, fields) {
  try {
    const recent = [key, ...((await get("games")) ?? []).filter((k) => k !== key)];
    await remove(recent.splice(MAX_GAMES).map((k) => `game:${k}`));
    await set("games", recent);
    await set(`game:${key}`, { ...(await getGame(key)), ...fields });
  } catch (error) {
    // A full or blocked store only costs the cache, not the review.
    console.warn("Could not save this review", error);
  }
}
