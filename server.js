const path = require('path');
const fs = require('fs');
const express = require('express');
const { engine } = require('express-handlebars');

const formsConfig = require('./config/forms');

const app = express();
const PORT = process.env.PORT || 3000;

// --- "Today" used to build the /day/<date> link ---
// Set TEST_DATE_OVERRIDE in .env (e.g. TEST_DATE_OVERRIDE=2026-12-25) to
// manually test a different day without waiting for the real date to
// change. Leave it unset/empty to use the real current date. This single
// value drives both the server-rendered date and the browser's "today"
// link — see the `data-test-date-override` attribute on <body> in
// views/layouts/main.hbs, read by public/js/main.js.
try {
  process.loadEnvFile();
} catch (error) {
  // No .env file present — that's fine, just use real dates.
}

const TEST_DATE_OVERRIDE = process.env.TEST_DATE_OVERRIDE || null;

function getCurrentDate() {
  return TEST_DATE_OVERRIDE ? new Date(`${TEST_DATE_OVERRIDE}T00:00:00`) : new Date();
}

function formatDateSlug(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}-${day}`;
}

// Day number and short, capitalized month for a date, e.g. { day: '1',
// month: 'Déc' } — used wherever today's date is shown to a visitor rather
// than used as a routing slug (see todayDateSlug above, which stays in the
// MM-DD form routes need).
function formatDateParts(date) {
  const day = new Intl.DateTimeFormat('fr-FR', { day: 'numeric' }).format(date);
  const month = new Intl.DateTimeFormat('fr-FR', { month: 'short' })
    .format(date)
    .replace('.', '');
  return { day, month: month.charAt(0).toUpperCase() + month.slice(1) };
}

// Turns a day page's own "MM-DD" slug back into a Date, so a day's page
// can show its own date (e.g. in the intro modal) rather than the real
// current date — the two only differ when visiting via ?date=true, which
// bypasses the "only on its actual date" check below. The year doesn't
// matter here since nothing compares across years, so the current one is
// used as a stand-in.
function dateFromSlug(dateSlug) {
  const [month, day] = dateSlug.split('-').map(Number);
  return new Date(getCurrentDate().getFullYear(), month - 1, day);
}

// --- Build a lookup of forms per page from config/forms.js ---
// e.g. { contact: { contact: {...} }, home: { newsletter: {...} } }
// `dayLabels` (date slug -> readable label) is a sibling export, not a form
// itself — skipped here via the `.page` check so it doesn't end up as a
// bogus `formsByPage[undefined]` entry.
const formsByPage = Object.entries(formsConfig).reduce((acc, [id, form]) => {
  if (!form || typeof form !== 'object' || !form.page) return acc;
  acc[form.page] = acc[form.page] || {};
  acc[form.page][id] = { id, ...form };
  return acc;
}, {});

const VIEWS_DIR = path.join(__dirname, 'views');
const PAGES_DIR = path.join(VIEWS_DIR, 'pages');
const PARTIALS_DIR = path.join(VIEWS_DIR, 'partials');
const DAYS_DIR = path.join(PAGES_DIR, 'days');
const GAMES_DIR = path.join(PAGES_DIR, 'games');

// --- Handlebars setup ---
app.engine(
  'hbs',
  engine({
    extname: '.hbs',
    defaultLayout: 'main',
    layoutsDir: path.join(VIEWS_DIR, 'layouts'),
    partialsDir: PARTIALS_DIR,
    helpers: {
      eq: (a, b) => a === b,
      year: () => new Date().getFullYear(),
    },
  })
);
app.set('view engine', 'hbs');
app.set('views', VIEWS_DIR);

// --- JS bundle src, read from Vite's manifest (see vite.config.js) ---
// Reads fresh on every call rather than caching the path once, so a local
// `npm run watch` session always picks up the latest hash without needing
// a server restart, and so the very first request after `npm run build:js`
// (before server.js is required by scripts/build-static.js) still works.
const BUNDLE_MANIFEST_PATH = path.join(__dirname, 'public', 'js', '.vite', 'manifest.json');

function getBundleSrc() {
  try {
    const manifest = JSON.parse(fs.readFileSync(BUNDLE_MANIFEST_PATH, 'utf8'));
    const entry = manifest['src/js/main-entry.js'];
    if (entry?.file) return `/js/${entry.file}`;
  } catch (error) {
    // No manifest yet (e.g. before the first `npm run build:js`) — fall
    // back to the pre-hashing filename so the site still renders instead
    // of a crash, even though that exact file won't exist until built.
  }
  return '/js/bundle.js';
}

// `res.locals` is merged into every view's render context automatically
// (see Express's res.render docs), so every page gets `bundleSrc` — see
// views/layouts/main.hbs's <script> tag — without each of the res.render(...)
// calls below needing to pass it explicitly. Computed per-request (not
// read once at startup) so a local `npm run watch` session always serves
// whatever Vite's latest rebuild produced, without needing a server restart.
app.use((req, res, next) => {
  res.locals.bundleSrc = getBundleSrc();
  next();
});

// --- Static assets ---
app.use(express.static(path.join(__dirname, 'public')));

// --- Dynamic routing based on files inside views/pages ---
// Every file in views/pages/*.hbs becomes a route with the same name.
// e.g. views/pages/home.hbs -> "/" and "/home"
//      views/pages/about.hbs -> "/about"
function getPageNames() {
  return fs
    .readdirSync(PAGES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.hbs'))
    .map((entry) => path.basename(entry.name, '.hbs'));
}

const pageNames = getPageNames();

// French titles for the auto-routed pages in views/pages — keyed by the
// page's filename (same key used for its route). Falls back to simply
// capitalizing the filename for any page added without an entry here.
const PAGE_TITLES = {
  home: 'Accueil',
  'home-name': 'Accueil',
  about: 'À propos',
  contact: 'Contact',
  booking: 'Réservation',
  feedback: 'Avis',
  signup: 'Inscription',
  quiz: 'Quiz',
  days: 'Tous les jours',
  games: 'Tous les jeux',
  'game-end': 'Fin de partie',
  victory: 'Victoire',
  defeat: 'Défaite',
};

function pageTitle(name) {
  return PAGE_TITLES[name] || name.charAt(0).toUpperCase() + name.slice(1);
}

// --- A real page per day, under views/pages/days ---
// Each day gets its own actual .hbs file, e.g. views/pages/days/11-06.hbs
// -> routed to /day/11-06, the same way views/pages are routed.
// The file for "today" (per getCurrentDate(), which TEST_DATE_OVERRIDE can
// redirect) is created automatically the first time it's requested, so every
// day is backed by a real, inspectable template rather than one generic
// catch-all view.
const DAY_PAGE_TEMPLATE = `<section>
  <h1>La page du jour</h1>
  <p>Cette page a été générée pour le <strong>{{date}}</strong>.</p>
  <p id="day-greeting"></p>
  <p><a href="/">Retour à l'accueil</a></p>
</section>
`;

function ensureDayPageExists(dateSlug) {
  fs.mkdirSync(DAYS_DIR, { recursive: true });
  const filePath = path.join(DAYS_DIR, `${dateSlug}.hbs`);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, DAY_PAGE_TEMPLATE);
  }
  return filePath;
}

function getDayPageNames() {
  fs.mkdirSync(DAYS_DIR, { recursive: true });
  return fs
    .readdirSync(DAYS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.hbs'))
    .map((entry) => path.basename(entry.name, '.hbs'));
}

// --- One page per distinct game, under views/pages/games ---
// Several days reuse the same browser game (e.g. hangman appears on
// several different days with different words), so rather than listing
// every day again, views/pages/games holds one standalone copy of each
// *different* game — see views/pages/games/*.hbs. Routed to /game/<name>
// the same way views/pages are routed.
const GAME_TITLES = {
  fishing: 'Jeu de la pêche',
  memory: 'Jeu de mémoire',
  hangman: 'Jeu du pendu',
  flappy: 'Jeu Flappy',
  catch: 'Jeu du sac à bonbons',
  drop: 'Jeu du tri (Drop)',
  crane: 'Jeu de la grue',
  'picture-quiz': 'Quiz photo (grille)',
  labyrinth: 'Jeu du labyrinthe',
  snake: 'Jeu du serpent (Toblerone)',
  match: 'Jeu des paires (pêche)',
};

function gameTitle(name) {
  return GAME_TITLES[name] || name.charAt(0).toUpperCase() + name.slice(1);
}

function getGamePageNames() {
  fs.mkdirSync(GAMES_DIR, { recursive: true });
  return fs
    .readdirSync(GAMES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.hbs'))
    .map((entry) => path.basename(entry.name, '.hbs'));
}

// Make sure today's real page file exists before routes are registered.
ensureDayPageExists(formatDateSlug(getCurrentDate()));

// All day pages that exist on disk, sorted. Used both to register /day/*
// routes below and to list them on the "days" page, so that page never
// needs to be updated by hand as new days are added.
const dayPageNames = getDayPageNames().sort();

// All game pages that exist on disk, sorted. Used both to register /game/*
// routes below and to list them on the "games" page.
const gamePageNames = getGamePageNames().sort();

// Once the advent calendar is over (after December 20th), the home page
// stops making sense as a landing spot — visitors are sent straight to the
// "games" listing instead, so they can still browse/replay any game.
function isPastCalendarEnd(date) {
  const calendarEnd = new Date(date.getFullYear(), 11, 20, 23, 59, 59, 999);
  return date > calendarEnd;
}

pageNames.forEach((name) => {
  const routePath = name === 'home' ? '/' : `/${name}`;

  app.get(routePath, (req, res) => {
    if (name === 'home' && isPastCalendarEnd(getCurrentDate())) {
      return res.redirect('/games');
    }

    const todayDateParts = formatDateParts(getCurrentDate());

    res.render(`pages/${name}`, {
      title: pageTitle(name),
      pageName: name,
      pages: pageNames, // handy for building nav links in header partial
      days: dayPageNames.map((slug) => ({
        slug,
        // Falls back to a generic label for any day page that exists on
        // disk but isn't (yet) registered in config/forms.js's `days` (e.g.
        // a scratch/test page) — keeps the listing from crashing on those.
        label: formsConfig.dayLabels[slug] || 'Page libre',
      })), // all day pages that exist on disk, so this list stays in sync automatically
      games: gamePageNames.map((slug) => ({
        slug,
        label: gameTitle(slug),
      })), // all game pages that exist on disk, so the "games" list stays in sync automatically
      // home-name is the "no name yet" variant of home — it reuses the
      // same nameForm rather than needing its own entry in
      // config/forms.js.
      formsByName: formsByPage[name === 'home-name' ? 'home' : name] || {},
      todayDateSlug: formatDateSlug(getCurrentDate()),
      todayDateDay: todayDateParts.day,
      todayDateMonth: todayDateParts.month,
      testDateOverride: TEST_DATE_OVERRIDE || '',
      // The victory page reads these to greet the player by the value and
      // award their game passed along when it redirected here — see
      // SiteGameUI.goToVictory() in public/js/site-game-ui.js. Harmless on
      // every other page, which simply has no `value`/`award` to render.
      value: req.query.value || '',
      award: req.query.award || '',
      // The game-end page (for the standalone games/ showcase copies, see
      // SiteGameUI.goToGameEnd() in src/js/site-game-ui.js) reads these to
      // show "victory" or "defeat" and to send "Rejouer" back to the game
      // that redirected here. Harmless on every other page.
      result: req.query.result || '',
      from: req.query.from || '/games',
    });
  });

  // Also expose /home even when it's mapped to "/" so both work.
  if (name === 'home') {
    app.get('/home', (req, res) => res.redirect('/'));
  }
});

// --- A real page per day, under views/pages/days ---
// (day page files + dayPageNames are computed above, before pageNames.forEach,
// so every page's render context — including the "days" listing page — can
// include the up-to-date list of days.)
dayPageNames.forEach((dateSlug) => {
  app.get(`/day/${dateSlug}`, (req, res) => {
    const todayDateParts = formatDateParts(dateFromSlug(dateSlug));

    // A day's real content is only shown on its actual date (per
    // getCurrentDate()/TEST_DATE_OVERRIDE) — visiting another day's page
    // directly (e.g. a future day whose file already exists in the repo, or
    // a past day after it's gone by) shows the same "not available" message
    // as a date with no page file at all. ?date=true skips this
    // check entirely, showing the page regardless of the actual date.
    const skipDateCheck = req.query?.date === 'true';
    if (!skipDateCheck && dateSlug !== formatDateSlug(getCurrentDate())) {
      return res.status(404).render('day-unavailable', {
        title: 'Page non disponible',
        pages: pageNames,
        date: dateSlug,
      });
    }

    res.render(`pages/days/${dateSlug}`, {
      title: `Jour ${dateSlug}`,
      pageName: 'day',
      pages: pageNames,
      date: dateSlug,
      formsByName: formsByPage[dateSlug] || {},
      testDateOverride: TEST_DATE_OVERRIDE || '',
      todayDateDay: todayDateParts.day,
      todayDateMonth: todayDateParts.month,
      // Full-page intro modal shown before the day's quiz/game, only for
      // days that set `introText` in config/forms.js's `days` — see
      // views/partials/day-intro-modal.hbs.
      introText: formsConfig.dayIntroTexts[dateSlug] || '',
    });
  });
});

// Any date that doesn't have a real page file yet is simply not available.
app.get('/day/:date', (req, res) => {
  res.status(404).render('day-unavailable', {
    title: 'Page non disponible',
    pages: pageNames,
    date: req.params.date,
  });
});

// --- One page per distinct game, under views/pages/games ---
gamePageNames.forEach((name) => {
  app.get(`/game/${name}`, (req, res) => {
    res.render(`pages/games/${name}`, {
      title: gameTitle(name),
      pageName: 'game',
      pages: pageNames,
    });
  });
});

// --- 404 handler ---
app.use((req, res) => {
  res.status(404).render('pages/404', {
    title: 'Introuvable',
    pages: pageNames,
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`Routes created from views/pages: ${pageNames.join(', ')}`);
  });
}

module.exports = {
  app,
  pageNames,
  dayPageNames,
  gamePageNames,
  getCurrentDate,
  formatDateSlug,
  isPastCalendarEnd,
};
