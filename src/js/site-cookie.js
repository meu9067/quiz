// Shared single-cookie storage for the whole site. Rather than every
// feature (the visitor's saved name, each day-game's win/loss) writing its
// own cookie, everything lives as fields inside one JSON-encoded cookie —
// so the site only ever sets one cookie, no matter how many forms or games
// use it.
//
// Shape of the stored JSON:
//   { "name": "Ada", "games": { "hangman-11-10": { date, failed }, ... } }
//
// Usage:
//   SiteCookie.get('name')                        -> top-level field, or null
//   SiteCookie.set('name', 'Ada')                  -> sets a top-level field
//   SiteCookie.getGame('hangman-11-10')            -> that game's result, or null
//   SiteCookie.setGame('hangman-11-10', { ... })   -> merges into `games`
//   SiteCookie.clearAllExceptName()                -> wipes everything but `name`
const COOKIE_NAME = 'site-data';
const ONE_YEAR = 60 * 60 * 24 * 365;

function readAll() {
  const match = document.cookie.match(new RegExp(`(?:^|; )${COOKIE_NAME}=([^;]*)`));
  if (!match) return {};

  try {
    return JSON.parse(decodeURIComponent(match[1])) || {};
  } catch (error) {
    return {};
  }
}

function writeAll(data) {
  document.cookie = `${COOKIE_NAME}=${encodeURIComponent(JSON.stringify(data))}; path=/; max-age=${ONE_YEAR}`;
}

export const SiteCookie = {
  get(key) {
    const data = readAll();
    return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
  },
  set(key, value) {
    const data = readAll();
    data[key] = value;
    writeAll(data);
  },
  // Game results are intentionally not persisted — every game other than
  // the saved name is disabled from using cookies, so a loss never locks a
  // game out on a later visit.
  getGame() {
    return null;
  },
  setGame() {},
  clearAll() {
    const data = readAll();
    const name = Object.prototype.hasOwnProperty.call(data, 'name') ? data.name : null;
    writeAll(name !== null ? { name } : {});
  },
};
