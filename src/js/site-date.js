// Shared "what day is it" helper for the whole site.
//
// Reads the server's TEST_DATE_OVERRIDE (set via .env — see server.js),
// baked into the page as `data-test-date-override` on <body>. This keeps
// the override as a single source of truth: set it once in .env and every
// date derived from it client-side (the "today" link, hangman/drop-game/
// quiz loss timestamps, etc.) follows it automatically. Empty/missing
// means "use the visitor's real current date".
function today() {
  const override = document.body.dataset.testDateOverride;
  return override ? new Date(`${override}T00:00:00`) : new Date();
}

export const SiteDate = {
  todaySlug() {
    const date = today();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${month}-${day}`;
  },

  // Mirrors server.js's formatDateParts(), but computed in the browser so
  // it reflects the visitor's own local calendar date rather than the
  // server/build machine's clock (which runs on UTC on the live Cloudflare
  // deploy, and can show the previous day's date for part of the evening
  // in timezones ahead of UTC, like France).
  todayDateParts() {
    const date = today();
    const day = new Intl.DateTimeFormat('fr-FR', { day: 'numeric' }).format(date);
    const month = new Intl.DateTimeFormat('fr-FR', { month: 'short' })
      .format(date)
      .replace('.', '');
    return { day, month: month.charAt(0).toUpperCase() + month.slice(1) };
  },
};
