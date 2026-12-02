const { test } = require('node:test');
const assert = require('node:assert/strict');

// Fakes Cloudflare's `env.ASSETS` binding: a tiny in-memory map of
// path -> response body, with a 404 for anything not in the map — close
// enough to how the real Workers Static Assets binding behaves for paths
// that don't exist in dist/.
function fakeAssets(pages) {
  return {
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const body = pages[pathname];

      if (body === undefined) {
        return new Response('not found', { status: 404 });
      }

      return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
    },
  };
}

async function loadWorker() {
  const mod = await import('../src/worker.js');
  return mod.default;
}

// Sets the fake "now" the worker sees, then restores real timers after the
// test — used to check /day/<date>'s today/not-today decision for dates and
// times the real clock won't be at when tests run.
function withSystemTime(t, isoString, fn) {
  t.mock.timers.enable({ apis: ['Date'] });
  t.mock.timers.setTime(new Date(isoString).getTime());
  return fn();
}

test("/day/<date> serves the available page when <date> is today in Europe/Paris", async (t) => {
  const worker = await loadWorker();
  const env = {
    ASSETS: fakeAssets({
      '/day-available/12-02/': 'content for 12-02',
      '/day-unavailable.html': 'Page non disponible',
    }),
  };

  await withSystemTime(t, '2026-12-02T10:00:00Z', async () => {
    const response = await worker.fetch(new Request('http://example.com/day/12-02'), env);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'content for 12-02');
  });
});

test("/day/<date> serves the unavailable page when <date> is not today", async (t) => {
  const worker = await loadWorker();
  const env = {
    ASSETS: fakeAssets({
      '/day-available/12-02/': 'content for 12-02',
      '/day-available/12-03/': 'content for 12-03',
      '/day-unavailable.html': 'Page non disponible',
    }),
  };

  await withSystemTime(t, '2026-12-02T10:00:00Z', async () => {
    const response = await worker.fetch(new Request('http://example.com/day/12-03'), env);
    assert.equal(response.status, 404);
    assert.equal(await response.text(), 'Page non disponible');
  });
});

test('/day/<date> for a date with no pre-rendered page at all is also unavailable', async (t) => {
  const worker = await loadWorker();
  const env = {
    ASSETS: fakeAssets({
      '/day-unavailable.html': 'Page non disponible',
    }),
  };

  await withSystemTime(t, '2026-12-02T10:00:00Z', async () => {
    const response = await worker.fetch(new Request('http://example.com/day/01-01'), env);
    assert.equal(response.status, 404);
    assert.equal(await response.text(), 'Page non disponible');
  });
});

test('?date=true bypasses the today check and serves the available page regardless of the real date', async (t) => {
  const worker = await loadWorker();
  const env = {
    ASSETS: fakeAssets({
      '/day-available/12-25/': 'content for 12-25',
      '/day-unavailable.html': 'Page non disponible',
    }),
  };

  await withSystemTime(t, '2026-12-02T10:00:00Z', async () => {
    const response = await worker.fetch(new Request('http://example.com/day/12-25?date=true'), env);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'content for 12-25');
  });
});

test('?date=true still falls back to unavailable when no page exists for that date', async (t) => {
  const worker = await loadWorker();
  const env = {
    ASSETS: fakeAssets({
      '/day-unavailable.html': 'Page non disponible',
    }),
  };

  await withSystemTime(t, '2026-12-02T10:00:00Z', async () => {
    const response = await worker.fetch(new Request('http://example.com/day/01-01?date=true'), env);
    assert.equal(response.status, 404);
    assert.equal(await response.text(), 'Page non disponible');
  });
});

test('requests outside /day/* are passed straight through to the assets binding', async (t) => {
  const worker = await loadWorker();
  const env = { ASSETS: fakeAssets({ '/about/': 'about page' }) };

  const response = await worker.fetch(new Request('http://example.com/about/'), env);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'about page');
});

// Workers always run on UTC, but the site's "today" is meant to track the
// French calendar date (Europe/Paris). These two moments are each a case
// where the UTC date and the Paris date disagree — one in winter (UTC+1),
// one in summer/DST (UTC+2) — so the worker must use the Paris date, not
// the UTC one, when deciding what "today" is.
test('late evening in Paris during winter time (UTC+1) resolves to the Paris date, not the UTC date', async (t) => {
  const worker = await loadWorker();
  const env = {
    ASSETS: fakeAssets({
      '/day-available/01-02/': 'content for 01-02',
      '/day-unavailable.html': 'Page non disponible',
    }),
  };

  // 2026-01-01T23:30:00Z is already 2026-01-02 00:30 in Paris (UTC+1).
  await withSystemTime(t, '2026-01-01T23:30:00Z', async () => {
    const response = await worker.fetch(new Request('http://example.com/day/01-02'), env);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'content for 01-02');
  });
});

test('late evening in Paris during summer time (UTC+2) resolves to the Paris date, not the UTC date', async (t) => {
  const worker = await loadWorker();
  const env = {
    ASSETS: fakeAssets({
      '/day-available/07-01/': 'content for 07-01',
      '/day-unavailable.html': 'Page non disponible',
    }),
  };

  // 2026-06-30T22:30:00Z is already 2026-07-01 00:30 in Paris (UTC+2).
  await withSystemTime(t, '2026-06-30T22:30:00Z', async () => {
    const response = await worker.fetch(new Request('http://example.com/day/07-01'), env);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'content for 07-01');
  });
});

// Sweeps a whole year of "nows" (one per day, at a fixed UTC hour) to make
// sure the today/not-today decision holds for any given day, not just the
// handful of dates spelled out above.
test('each day of the year is "today" only for itself, for any given day', async (t) => {
  const worker = await loadWorker();
  const dates = [];

  for (let d = new Date('2026-01-01T00:00:00Z'); d < new Date('2027-01-01T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    dates.push(new Date(d));
  }

  for (const now of dates) {
    const slug = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(now)
      .reduce((acc, p) => (p.type === 'month' || p.type === 'day' ? { ...acc, [p.type]: p.value } : acc), {});
    const todaySlug = `${slug.month}-${slug.day}`;
    const otherSlug = todaySlug === '06-15' ? '06-16' : '06-15';

    const env = {
      ASSETS: fakeAssets({
        [`/day-available/${todaySlug}/`]: 'today content',
        [`/day-available/${otherSlug}/`]: 'other day content',
        '/day-unavailable.html': 'Page non disponible',
      }),
    };

    await withSystemTime(t, now.toISOString(), async () => {
      const todayResponse = await worker.fetch(new Request(`http://example.com/day/${todaySlug}`), env);
      assert.equal(todayResponse.status, 200, `expected ${todaySlug} to be today at ${now.toISOString()}`);

      const otherResponse = await worker.fetch(new Request(`http://example.com/day/${otherSlug}`), env);
      assert.equal(
        otherResponse.status,
        404,
        `expected ${otherSlug} to not be today at ${now.toISOString()}`
      );
    });

    t.mock.timers.reset();
  }
});
