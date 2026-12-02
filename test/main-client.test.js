const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

test('main module initializes the today link and saved-name greeting', async () => {
  const dom = new JSDOM('<body data-test-date-override="2026-11-13"><a id="today-link"></a><p id="day-greeting"></p></body>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
  });
  await new Promise((resolve) => dom.window.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  global.window = dom.window;
  global.document = dom.window.document;
  const { SiteCookie } = await import('../src/js/site-cookie.js');
  SiteCookie.set('name', 'Ada');
  const { initMain } = await import('../src/js/main.js');
  initMain();

  assert.equal(dom.window.document.getElementById('today-link').getAttribute('href'), '/day/11-13');
  assert.match(dom.window.document.getElementById('day-greeting').textContent, /Salut, Ada/);
});

test('the homepage date display is overwritten with the test-date override, not whatever the server rendered', async () => {
  const dom = new JSDOM(
    '<body data-test-date-override="2026-12-25"><div id="home-today-date">30 <span>Nov</span></div></body>',
    { url: 'http://localhost/', runScripts: 'dangerously' }
  );
  await new Promise((resolve) => dom.window.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  global.window = dom.window;
  global.document = dom.window.document;
  const { initMain } = await import('../src/js/main.js');
  initMain();

  const homeTodayDate = dom.window.document.getElementById('home-today-date');
  assert.equal(homeTodayDate.textContent.trim(), '25 déc'.replace('déc', 'Déc'));
});

test('a visitor who already has a name cookie does not see the name form flash on /home-name/ (static hosting trailing slash)', async () => {
  // Static hosting (Cloudflare) serves /home-name as /home-name/index.html
  // and 307-redirects the bare path to the trailing-slash one — so in
  // production `window.location.pathname` is `/home-name/`, not
  // `/home-name`. Regression test for that exact mismatch.
  const markup = `<body data-test-date-override="">
    <section>
      <p id="name-greeting" hidden></p>
      <div id="name-form-wrapper">
        <form id="nameForm-form"></form>
      </div>
    </section>
  </body>`;
  const dom = new JSDOM(markup, { url: 'http://localhost/home-name/', runScripts: 'dangerously' });
  await new Promise((resolve) => dom.window.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  global.window = dom.window;
  global.document = dom.window.document;
  global.CustomEvent = dom.window.CustomEvent;
  const { SiteCookie } = await import('../src/js/site-cookie.js');
  SiteCookie.set('name', 'Celine');
  const { initMain } = await import('../src/js/main.js');
  initMain();

  const nameGreeting = dom.window.document.getElementById('name-greeting');
  assert.equal(nameGreeting.hidden, true);
  assert.equal(nameGreeting.textContent, '');
});
