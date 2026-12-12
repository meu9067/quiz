const { test } = require('node:test');
const assert = require('node:assert/strict');

const forms = require('../config/forms');

// Every December day form (config/forms.js's `days`) carries a single-letter
// `victoryAward` for its `page` (the "MM-DD" date slug). Reading those
// awards from the last day of December back to the first, and keeping only
// every other one (starting with the last day), spells out a hidden message
// — a nice little easter egg for whoever collects every letter. This test
// guards against that message ever drifting out of sync as days are added,
// removed or reordered in config/forms.js.
test('December awards, read backwards and keeping every other one, spell "JE VOUS AIME"', () => {
  const decemberAwards = Object.values(forms)
    .filter((form) => typeof form.page === 'string' && form.page.startsWith('12-'))
    .sort((a, b) => b.page.localeCompare(a.page)) // latest day first
    .map((form) => form.victoryAward);

  const message = decemberAwards.filter((_, index) => index % 2 === 0).join('');

  assert.equal(message, 'JEVOUSAIME');
});
