// Pages a multi-question quiz form's question wrappers (`.quiz-question`,
// each one wrapping that question's fieldset/label — see
// views/partials/form.hbs) `data-quiz-page-size` at a time (see
// `quizPageSize` in config/forms.js), with Précédent/Suivant buttons — no
// reload, no server round-trip. Questions are grouped into one `.quiz-page`
// per page, laid out side by side inside a `.quiz-pages`
// viewport/`.quiz-pages__track` pair (see scss/components/_forms.scss for
// the matching `transform` transition), so moving between pages slides the
// whole group across instead of abruptly hiding/showing questions.
//
// The real submit button (`data-quiz-submit`) only appears on the last
// page; scoring, the one-wrong-try lockout and the victory redirect are
// all still handled entirely by js/forms.js, completely unaware of
// paging/sliding — every question, on-screen or not, stays in the form it
// validates (just reparented under `.quiz-page`, never removed). Navigation
// is free: Précédent/Suivant can be used at any time, in any order, and
// answers are kept when moving between pages.
export function initQuizPagination() {
	document.querySelectorAll('form[data-quiz-page-size]').forEach((form) => {
		const pageSize = Math.max(1, parseInt(form.dataset.quizPageSize, 10) || 3);
		const fieldsets = Array.from(form.querySelectorAll(':scope > .quiz-question'));
		const prevButton = form.querySelector('[data-quiz-prev]');
		const nextButton = form.querySelector('[data-quiz-next]');
		const submitButton = form.querySelector('[data-quiz-submit]');
		if (!fieldsets.length || !prevButton || !nextButton || !submitButton) return;

		const pageCount = Math.ceil(fieldsets.length / pageSize);

		const viewport = document.createElement('div');
		viewport.className = 'quiz-pages';
		const track = document.createElement('div');
		track.className = 'quiz-pages__track';
		track.style.width = `${pageCount * 100}%`;
		viewport.appendChild(track);
		fieldsets[0].before(viewport);

		const pages = [];
		for (let index = 0; index < pageCount; index += 1) {
			const pageElement = document.createElement('div');
			pageElement.className = 'quiz-page';
			pageElement.style.width = `${100 / pageCount}%`;
			fieldsets
				.slice(index * pageSize, index * pageSize + pageSize)
				.forEach((fieldset) => pageElement.appendChild(fieldset));
			track.appendChild(pageElement);
			pages.push(pageElement);
		}

		let page = 0;

		function render() {
			track.style.transform = `translateX(-${(page * 100) / pageCount}%)`;
			pages.forEach((pageElement, index) => {
				const isActive = index === page;
				// Keeps off-screen pages out of the tab order and away from
				// assistive tech while they're slid out of view, without
				// touching `display` (that'd break the slide).
				pageElement.inert = !isActive;
				pageElement.setAttribute('aria-hidden', isActive ? 'false' : 'true');
			});
			prevButton.disabled = page === 0;
			nextButton.disabled = page === pageCount - 1;
			submitButton.hidden = page !== pageCount - 1;
		}

		prevButton.addEventListener('click', () => {
			if (page === 0) return;
			page -= 1;
			render();
		});

		nextButton.addEventListener('click', () => {
			if (page >= pageCount - 1) return;
			page += 1;
			render();
		});

		render();
	});
}

document.addEventListener('DOMContentLoaded', initQuizPagination);
