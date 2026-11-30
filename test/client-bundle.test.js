const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('the layout loads one built module instead of individual client scripts', () => {
  const layout = fs.readFileSync(path.join(__dirname, '../views/layouts/main.hbs'), 'utf8');
  const scripts = [...layout.matchAll(/<script\b[^>]*><\/script>/g)].map(([tag]) => tag);

  // The bundle's filename is content-hashed (see vite.config.js) so a
  // stale cached copy can never be served after a deploy — the layout
  // reads the real filename from server.js's `bundleSrc` (built from
  // Vite's manifest.json) rather than hardcoding it.
  assert.deepEqual(scripts, ['<script type="module" src="{{bundleSrc}}"></script>']);

  const jsDir = path.join(__dirname, '../public/js');
  const manifest = JSON.parse(fs.readFileSync(path.join(jsDir, '.vite/manifest.json'), 'utf8'));
  const bundleFile = manifest['src/js/main-entry.js'].file;

  assert.match(bundleFile, /^bundle-.+\.js$/);
  assert.ok(fs.statSync(path.join(jsDir, bundleFile)).size > 0);
});
