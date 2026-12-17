const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const path = require('node:path');

const { isPastCalendarEnd } = require('../server');

test('a date on December 20th is not past the calendar end', () => {
  assert.equal(isPastCalendarEnd(new Date(2026, 11, 20, 12, 0, 0)), false);
});

test('a date right at the end of December 20th is not past the calendar end', () => {
  assert.equal(isPastCalendarEnd(new Date(2026, 11, 20, 23, 59, 59, 999)), false);
});

test('a date on December 21st is past the calendar end', () => {
  assert.equal(isPastCalendarEnd(new Date(2026, 11, 21, 0, 0, 0)), true);
});

test('after the calendar end, "/" redirects to /games', async () => {
  const script = `
    const { app } = require(${JSON.stringify(path.join(__dirname, '..', 'server'))});
    const http = require('http');
    const server = app.listen(0, () => {
      const port = server.address().port;
      http.get({ host: '127.0.0.1', port, path: '/' }, (res) => {
        console.log(JSON.stringify({ status: res.statusCode, location: res.headers.location }));
        server.close();
      });
    });
  `;

  const output = await new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['-e', script],
      { env: { ...process.env, TEST_DATE_OVERRIDE: '2026-12-25' } },
      (error, stdout, stderr) => {
        if (error) return reject(new Error(`${error.message}\n${stderr}`));
        resolve(stdout);
      }
    );
  });

  const { status, location } = JSON.parse(output.trim().split('\n').pop());
  assert.equal(status, 302);
  assert.equal(location, '/games');
});

test('before the calendar end, "/" renders the home page directly', async () => {
  const script = `
    const { app } = require(${JSON.stringify(path.join(__dirname, '..', 'server'))});
    const http = require('http');
    const server = app.listen(0, () => {
      const port = server.address().port;
      http.get({ host: '127.0.0.1', port, path: '/' }, (res) => {
        console.log(JSON.stringify({ status: res.statusCode, location: res.headers.location || '' }));
        server.close();
      });
    });
  `;

  const output = await new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['-e', script],
      { env: { ...process.env, TEST_DATE_OVERRIDE: '2026-12-10' } },
      (error, stdout, stderr) => {
        if (error) return reject(new Error(`${error.message}\n${stderr}`));
        resolve(stdout);
      }
    );
  });

  const { status, location } = JSON.parse(output.trim().split('\n').pop());
  assert.equal(status, 200);
  assert.equal(location, '');
});

