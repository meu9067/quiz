const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { app, gamePageNames } = require('../server');

let server;
let port;

before(() => {
  server = app.listen(0);
  port = server.address().port;
});

after(() => {
  server.close();
});

function get(urlPath) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: urlPath }, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode, body }));
      })
      .on('error', reject);
  });
}

// Mirrors the "days" listing page (views/pages/days.hbs), which shows a
// screenshot (see scripts/screenshot-days.js) alongside every day's link —
// the "games" listing page now does the same for every standalone game
// page (see scripts/screenshot-games.js).
test('the games listing page shows a screenshot image for every game, pointing at /images/games/<slug>.png', async () => {
  assert.ok(gamePageNames.length, 'expected at least one game page to test against');

  const { status, body } = await get('/games');

  assert.equal(status, 200);
  gamePageNames.forEach((slug) => {
    assert.match(
      body,
      new RegExp(`<img src="/images/games/${slug}\\.png"[^>]*class="days-list__screenshot"`),
      `expected a screenshot <img> for the "${slug}" game`
    );
  });
});
