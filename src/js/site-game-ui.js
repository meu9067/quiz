// Shared "unlock the win form"/"go to the victory or defeat page" effects
// used by every day-game.
//
// Each game (hangman, memory, drop-game, flappy-game) gates a
// `{{> form ...}}` behind winning, in an element following the
// `#<game>-form-wrapper` convention (e.g. `#hangman-form-wrapper`). Rather
// than every game re-implementing the same "find it and unhide it" lookup,
// they all call `SiteGameUI.revealWinForm('<game>')` on a win.
//
// Once a game is actually over, it sends the player on to one of two
// shared pages (views/pages/victory.hbs / views/pages/defeat.hbs):
//   SiteGameUI.goToVictory(value, award) on a successful "claim your win" submit
//                                   — `value` (e.g. the player's name) and
//                                   `award` (the prize for this game) are
//                                   passed along as a query string and shown
//                                   back on the victory page.
//   SiteGameUI.goToDefeat()         on a loss, or when a page is visited
//                                   again after the game on it was already
//                                   lost.
//
// The standalone showcase copies of each game under views/pages/games/ (one
// per distinct game, see views/pages/games.hbs) opt out of all of the above
// via `data-game-preview="true"` on the game's container — see isPreview()
// below. A preview instance never checks or records a cookie-backed loss
// (so it can always be replayed) and, instead of revealing a wrapped claim
// form or going to /victory /defeat, goes straight to the shared
// views/pages/game-end.hbs page with `?result=victory` or `?result=defeat`
// via goToGameEnd() — that page offers "play again" (back to this same
// game) and "back to all games" links instead of claiming a day's letter.
export const SiteGameUI = {
  isPreview(game) {
    return !!(game && game.dataset.gamePreview === 'true');
  },
  revealWinForm(gameName) {
    const formWrapper = document.getElementById(`${gameName}-form-wrapper`);
    if (formWrapper) {
      formWrapper.hidden = false;
    }
  },
  goToVictory(value, award) {
    const params = new URLSearchParams();
    if (value) params.set('value', value);
    if (award) params.set('award', award);
    const query = params.toString();
    window.location.href = `/victory${query ? `?${query}` : ''}`;
  },
  goToDefeat() {
    window.location.href = '/defeat';
  },
  // `result` is "victory" or "defeat". `from` (the page to replay, e.g.
  // "/game/hangman") defaults to the current page, so a game only needs to
  // call this without arguments beyond `result`.
  goToGameEnd(result, from = window.location.pathname) {
    const params = new URLSearchParams({ result, from });
    window.location.href = `/game-end?${params.toString()}`;
  },
};
