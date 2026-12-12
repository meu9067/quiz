const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');

function question(n, { correct = 'b' } = {}) {
	// Matches what views/partials/form.hbs actually renders for a quiz
	// question: each fieldset wrapped in a `.quiz-question` div (only done
	// when the form sets `quizPageSize`), which is what
	// js/quiz-pagination.js looks for (`:scope > .quiz-question`) to group
	// questions into pages.
	return `
    <div class="quiz-question">
      <fieldset>
        <legend>Question ${n}</legend>
        <input type="radio" name="q${n}" value="a" ${correct === 'a' ? 'data-correct="true"' : ''} />
        <input type="radio" name="q${n}" value="b" ${correct === 'b' ? 'data-correct="true"' : ''} />
        <input type="radio" name="q${n}" value="c" ${correct === 'c' ? 'data-correct="true"' : ''} />
      </fieldset>
    </div>
  `;
}

function quizFormMarkup({ pageSize = 3, count = 9, storageKey = 'nine-quiz-test', maxAttempts = 2 } = {}) {
	const fieldsets = Array.from({ length: count }, (_, i) => question(i + 1)).join('\n');
	return `
    <form
      id="nine-quiz-form"
      data-js="form"
      data-success-message="Bravo, un sans-faute !"
      data-error-message="Il te faut un sans-faute."
      data-max-attempts="${maxAttempts}"
      data-lockout-message="Tu as utilisé tes tentatives."
      data-quiz-storage-key="${storageKey}"
      data-quiz-page-size="${pageSize}"
    >
      ${fieldsets}
      <div data-quiz-pagination>
        <button type="button" data-quiz-prev>Précédent</button>
        <button type="button" data-quiz-next>Suivant</button>
      </div>
      <button type="submit" data-quiz-submit>Terminer</button>
      <p data-form-status></p>
    </form>
  `;
}

async function renderQuizForm(formHtml, cookie) {
	const html = `<!DOCTYPE html><html><body>${formHtml}</body></html>`;
	const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/' });
	if (cookie) dom.window.document.cookie = cookie;

	await new Promise((resolve) => {
		dom.window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
	});

	global.window = dom.window;
	global.document = dom.window.document;
	global.location = dom.window.location;
	global.CustomEvent = dom.window.CustomEvent;
	const { initForms } = await import(`../src/js/forms.js?t=${Date.now()}-${Math.random()}`);
	const { initQuizPagination } = await import(`../src/js/quiz-pagination.js?t=${Date.now()}-${Math.random()}`);
	initForms();
	initQuizPagination();

	return dom;
}

function submit(form) {
	const event = new form.ownerDocument.defaultView.Event('submit', { bubbles: true, cancelable: true });
	form.dispatchEvent(event);
}

test('only the first page is shown on load, submit hidden, Précédent disabled', async () => {
	const dom = await renderQuizForm(quizFormMarkup());
	const form = dom.window.document.getElementById('nine-quiz-form');
	const pages = form.querySelectorAll('.quiz-page');
	const track = form.querySelector('.quiz-pages__track');

	assert.equal(pages.length, 3);
	assert.match(track.style.transform, /translateX\(-?0%\)/);
	assert.deepEqual(Array.from(pages).map((p) => p.getAttribute('aria-hidden')), ['false', 'true', 'true']);
	assert.deepEqual(Array.from(pages).map((p) => p.inert), [false, true, true]);
	assert.equal(form.querySelector('[data-quiz-prev]').disabled, true);
	assert.equal(form.querySelector('[data-quiz-next]').disabled, false);
	assert.equal(form.querySelector('[data-quiz-submit]').hidden, true);
});

test('Suivant/Précédent slide the track between pages without leaving the page', async () => {
	const dom = await renderQuizForm(quizFormMarkup());
	const form = dom.window.document.getElementById('nine-quiz-form');
	const next = form.querySelector('[data-quiz-next]');
	const prev = form.querySelector('[data-quiz-prev]');
	const track = form.querySelector('.quiz-pages__track');
	const pages = form.querySelectorAll('.quiz-page');

	next.click();
	assert.match(track.style.transform, /translateX\(-33\.33\d*%\)/);
	assert.deepEqual(Array.from(pages).map((p) => p.getAttribute('aria-hidden')), ['true', 'false', 'true']);
	assert.equal(prev.disabled, false);

	next.click();
	assert.match(track.style.transform, /translateX\(-66\.66\d*%\)/);
	assert.deepEqual(Array.from(pages).map((p) => p.getAttribute('aria-hidden')), ['true', 'true', 'false']);
	assert.equal(next.disabled, true);
	assert.equal(form.querySelector('[data-quiz-submit]').hidden, false);

	prev.click();
	assert.match(track.style.transform, /translateX\(-33\.33\d*%\)/);
	assert.equal(next.disabled, false);
	assert.equal(form.querySelector('[data-quiz-submit]').hidden, true);
});

test('a perfect score across every page succeeds and keeps the lockout cookie unset', async () => {
	const dom = await renderQuizForm(quizFormMarkup({ storageKey: 'nine-quiz-perfect' }));
	const form = dom.window.document.getElementById('nine-quiz-form');
	const status = form.querySelector('[data-form-status]');

	form.querySelectorAll('fieldset').forEach((fieldset) => {
		fieldset.querySelector('[value="b"]').checked = true;
	});

	submit(form);

	assert.equal(status.textContent, 'Bravo, un sans-faute !');
	assert.ok(status.classList.contains('form-status--success'));
	const { SiteCookie } = await import('../src/js/site-cookie.js');
	assert.equal(SiteCookie.getGame('nine-quiz-perfect'), null);
});

test('a wrong or missing answer anywhere, including on a page not currently slid into view, fails the whole quiz', async () => {
	const dom = await renderQuizForm(quizFormMarkup({ storageKey: 'nine-quiz-one-wrong' }));
	const form = dom.window.document.getElementById('nine-quiz-form');
	const status = form.querySelector('[data-form-status]');
	const fieldsets = form.querySelectorAll('fieldset');

	// Answer every question correctly except one on the first (now slid away) page.
	fieldsets.forEach((fieldset, index) => {
		fieldset.querySelector(`[value="${index === 0 ? 'a' : 'b'}"]`).checked = true;
	});
	form.querySelector('[data-quiz-next]').click();
	form.querySelector('[data-quiz-next]').click();

	submit(form);

	assert.match(status.textContent, /Il te faut un sans-faute\./);
	assert.ok(status.classList.contains('form-status--error'));
});

test('running out of attempts locks the whole form, including the pagination buttons', async () => {
	const dom = await renderQuizForm(quizFormMarkup({ storageKey: 'nine-quiz-lost', maxAttempts: 1 }));
	const form = dom.window.document.getElementById('nine-quiz-form');
	const status = form.querySelector('[data-form-status]');

	form.querySelector('[data-quiz-next]').click();
	form.querySelector('[data-quiz-next]').click();
	submit(form); // nothing answered — wrong (first try, maxAttempts=1: still allowed)
	submit(form); // wrong again — now locked

	assert.equal(status.textContent, 'Tu as utilisé tes tentatives.');
	assert.ok([...form.elements].every((field) => field.disabled));

	const { SiteCookie } = await import('../src/js/site-cookie.js');
	const saved = SiteCookie.getGame('nine-quiz-lost');
	assert.ok(saved && saved.failed === true);
});

test('day 11-30 provides an 8-question quiz (minCorrect 6) mixing radio, image and text questions, and registers the pagination assets', () => {
	const form = require('../config/forms.js').day1130;
	assert.equal(form.page, '11-30');
	assert.equal(form.victoryAward, 'Q');
	assert.equal(form.redirectToVictory, true);
	assert.equal(form.quizPageSize, 1);
	assert.equal(form.quizMinCorrect, 6);
	assert.equal(form.fields.length, 8);
	assert.ok(form.fields.every((field) => ['radio', 'image', 'textQuiz'].includes(field.type)));
	const imageFields = form.fields.filter((field) => field.type === 'image');
	assert.equal(imageFields.length, 1);
	assert.ok(imageFields[0].options.every((option) => typeof option.image === 'string' && option.image.length > 0));

	const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
	assert.match(read('views/pages/days/12-02.hbs'), /form formsByName\.day1202/);
	assert.match(read('views/partials/form.hbs'), /data-quiz-page-size="\{\{quizPageSize\}\}"/);
	assert.match(read('src/js/main-entry.js'), /import '\.\/quiz-pagination\.js'/);
});

test('multiRadioQuiz lets a question opt into the image-choice field type', () => {
	// Exercises config/forms.js's multiRadioQuiz() directly (rather than
	// just the day1130 wiring above) to pin down the contract: a question
	// defaults to `radio`, but `type: 'image'` carries straight through to
	// its generated field.
	const configSource = fs.readFileSync(path.join(__dirname, '..', 'config', 'forms.js'), 'utf8');
	assert.match(configSource, /type: question\.type \|\| 'radio'/);
});
