// Single source of truth for every form on the site.
//
// Add a new form by adding a key here — no other JS is needed. The page
// named in `page` gets this form available as `formsByName.<key>` in its
// template context (see server.js), ready to render with the shared
// `{{> form }}` partial (see views/partials/form.hbs).
//
// Field types supported by the partial: text, email, password, tel, number,
// textarea, select (needs `options: [{ value, label }]`), checkbox, radio
// (needs `options: [{ value, label, correct }]`), image (like radio, but each
// option also needs an `image` URL and renders as a picture to click instead
// of text — see views/partials/form.hbs).
// Field validation (required, minlength, pattern, min, max, etc.) maps
// straight to native HTML5 attributes, which js/forms.js relies on to
// validate.
//
// Optional `saveToCookie: '<fieldName>'` stores that field's value in a
// cookie of the same name once the form succeeds (see js/forms.js).
//
// Quizzes (multiple-choice or image-choice, "pick the right answer") share
// one more behaviour: only one wrong try is allowed. A second miss locks the
// form, shows a final message, and records the loss in the shared cookie
// (see `maxAttempts`/`lockoutMessage` in js/forms.js) so refreshing the page
// doesn't grant a new attempt. `radioQuiz(...)` and `imageQuiz(...)` below
// build that whole form config from just a page, a question, and the
// options.
//
// Every option below the `page`/`question`/`options` can be left out to use
// the sensible default shown in each helper's signature.
function quiz(fieldType) {
	return ({
				page,
				question,
				options,
				storageKey,
				maxAttempts = 1,
				submitLabel = 'Ok!',
				successMessage = 'Correct ! Bien joué.',
				errorMessage = 'Pas tout à fait — retente ta chance.',
				lockoutMessage = "Tu as utilisé ta tentative pour aujourd'hui — reviens un autre jour pour réessayer.",
				victoryAward,
			}) => ({
		page,
		submitLabel,
		successMessage,
		errorMessage,
		maxAttempts,
		lockoutMessage,
		// Keyed by page so the same question reused on two different pages
		// doesn't share a lockout — see data-quiz-storage-key in js/forms.js.
		// Follows the same `<game>-<date>` scheme used by js/hangman-game.js
		// and js/drop-game.js's storage keys.
		quizStorageKey: storageKey || `quiz-${page}`,
		// A quiz is won the moment the right answer is submitted — no separate
		// "claim your win" step — so it redirects straight to the shared
		// victory page on success, the same way the win-claim forms do (see
		// data-victory-redirect handling in js/forms.js). The chosen option's
		// value (e.g. "b") is passed along as there's no player-name field here.
		redirectToVictory: true,
		victoryValueField: 'choice',
		// A fixed prize amount for this day, shown on the victory page
		// alongside `value` — see `victoryAward` handling in js/forms.js.
		victoryAward,
		fields: [
			{
				name: 'choice',
				label: question,
				type: fieldType,
				required: true,
				options,
			},
		],
	});
}

const radioQuiz = quiz('radio');
const imageQuiz = quiz('image');

// Free-text quiz — the player types the answer instead of picking an
// option. Matched case-insensitively (and trimmed) against `answer` — see
// the `textQuiz` field type in views/partials/form.hbs and the
// `data-correct-answer` handling in js/forms.js. Shares the same one-wrong-
// try lockout behaviour as radioQuiz/imageQuiz above.
function textQuiz({
	page,
	question,
	answer,
	storageKey,
	maxAttempts = 2,
	submitLabel = 'Ok!',
	successMessage = 'Correct ! Bien joué.',
	errorMessage = 'Pas tout à fait — retente ta chance.',
	lockoutMessage = "Tu as utilisé ta tentative pour aujourd'hui — reviens un autre jour pour réessayer.",
	victoryAward,
}) {
	return {
		page,
		submitLabel,
		successMessage,
		errorMessage,
		maxAttempts,
		lockoutMessage,
		quizStorageKey: storageKey || `quiz-${page}`,
		redirectToVictory: true,
		victoryValueField: 'choice',
		victoryAward,
		fields: [
			{
				name: 'choice',
				label: question,
				type: 'textQuiz',
				required: true,
				correctAnswer: answer.trim().toLowerCase(),
			},
		],
	};
}

// The default form for a day in `days` below that doesn't name a game: no
// input fields, just a "claim your victory" submit button, gated behind
// nothing, straight to the victory page. `overrides` lets a game-specific
// claim variant (see `games` below) tweak bits like `successMessage` without
// repeating the whole shape.
function claimForm(page, victoryAward, overrides = {}) {
	return {
		page,
		submitLabel: 'Réclamer ta victoire',
		successMessage: 'Bien joué — ta victoire a été enregistrée !',
		errorMessage: "Une erreur est survenue — réessaie.",
		redirectToVictory: true,
		victoryAward,
		fields: [],
		...overrides,
	};
}

// Every reusable "game" a day can use, keyed by the name referenced from
// `days` below, each built as a function of (page, victoryAward). This is
// the only place quiz/game *content* (questions, options, images, custom
// wording...) needs editing — `days` only ever references a game by name,
// so it never needs to change when a game's content does.
const games = {
	// Image-choice quiz — reuses the shared `imageQuiz()` builder, which
	// adds the one-wrong-try lockout behaviour described above.
	imageQuiz: (page, victoryAward) => imageQuiz({
		page,
		question: 'Sélectionne le chien que papi avait quand il était jeune.',
		victoryAward,
		options: [
			{value: 'a', label: 'A', image: '/images/quiz/dog1.png'},
			{value: 'b', label: 'B', image: '/images/quiz/dog2.png', correct: true},
			{value: 'c', label: 'C', image: '/images/quiz/dog3.png'},
		],
	}),

	additionQuiz: (page, victoryAward) => radioQuiz({
		page,
		question: 'Combien font 2 + 2 ?',
		successMessage: 'Correct ! Tu as réussi le quiz du jour.',
		victoryAward,
		options: [
			{value: 'a', label: '3'},
			{value: 'b', label: '4', correct: true},
			{value: 'c', label: '5'},
		],
	}),

	marsQuiz: (page, victoryAward) => radioQuiz({
		page,
		question: 'Quelle planète est surnommée la planète rouge ?',
		victoryAward,
		options: [
			{value: 'a', label: 'Vénus'},
			{value: 'b', label: 'Mars', correct: true},
			{value: 'c', label: 'Jupiter'},
		],
	}),

	mathQuiz: (page, victoryAward) => radioQuiz({
		page,
		question: 'Combien font 6 + 7 ?',
		victoryAward,
		options: [
			{value: 'a', label: '12'},
			{value: 'b', label: '13', correct: true},
			{value: 'c', label: '14'},
		],
	}),

	planetQuiz: (page, victoryAward) => radioQuiz({
		page,
		question: 'Quelle est la plus grande planète du système solaire ?',
		victoryAward,
		options: [
			{value: 'a', label: 'Jupiter', correct: true},
			{value: 'b', label: 'Saturne'},
			{value: 'c', label: 'Neptune'},
		],
	}),

	// Free-text quiz — guess the saint Papi admired, from the photos shown
	// on the page (see views/pages/days/12-01.hbs). Accepts any case.
	charlesQuiz: (page, victoryAward) => textQuiz({
		page,
		question: 'Qui est ce saint que Papi admirait tant ?',
		answer: 'charles de foucauld',
		successMessage: 'Correct ! Tu as deviné.',
		victoryAward,
	}),

	// Claim-only variants: no quiz here, just a name field — these days are
	// instead gated behind a browser game played elsewhere on the page (see
	// js/memory-game.js, js/hangman-game.js, js/drop-game.js and
	// js/flappy-game.js and js/crane-game.js, which reveal the wrapped form once that game is
	// won — see views/partials/win-form-wrapper.hbs). Only the success
	// wording differs per game, so each is a thin `claimForm` variant.
	memoryClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien joué — ta victoire a été enregistrée !',
	}),

	hangmanClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien deviné — ta victoire a été enregistrée !',
	}),

	dropClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien trié — ta victoire a été enregistrée !',
	}),

	flappyClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien volé — ta victoire a été enregistrée !',
	}),

	craneClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien empilé — ta victoire a été enregistrée !',
	}),
};

// Every day's form, across both months, in one place. Each entry is keyed
// by the form name used in `formsByName.<key>` (and thus by the matching
// views/pages/days/<day>.hbs template) and lists:
//   day    the page slug (matches a views/pages/days/<day>.hbs file)
//   award  the letter/number given to the player on success
//   game   optional — the name of an entry in `games` above that gates this
//          day; omit it to fall back to the plain `claimForm` (just a name
//          field, no quiz, nothing else required)
// Add a day by adding an entry here; add, remove or swap its quiz/claim
// wording by editing `games`, never here.
const days = {
	dayQuiz1106: {day: '11-06', award: 'C', game: 'imageQuiz'},
	dayQuiz1107: {day: '11-07', award: 'A', game: 'additionQuiz'},
	dayQuiz1108: {day: '11-08', award: 'B', game: 'marsQuiz'},
	dayMemory1109: {day: '11-09', award: 'D', game: 'memoryClaim'},
	dayHangman1110: {day: '11-10', award: 'E', game: 'hangmanClaim'},
	dayDrop1111: {day: '11-11', award: 'D', game: 'dropClaim'},
	dayFlappy1112: {day: '11-12', award: 'F', game: 'flappyClaim'},
	dayFlappy1119: {day: '11-19', award: 'F', game: 'flappyClaim'},
	dayFlappy1113: {day: '11-13', award: 'G', game: 'craneClaim'},

	day1201: {day: '12-01', award: 'E', game: 'charlesQuiz'},
	day1202: {day: '12-02', award: 'T'},
	day1203: {day: '12-03', award: 'M', game: 'imageQuiz'},
	day1204: {day: '12-04', award: 'C'},
	day1205: {day: '12-05', award: 'I'},
	day1206: {day: '12-06', award: 'F', game: 'planetQuiz'},
	day1207: {day: '12-07', award: 'A'},
	day1208: {day: '12-08', award: 'A'},
	day1209: {day: '12-09', award: 'S'},
	day1210: {day: '12-10', award: 'L'},
	day1211: {day: '12-11', award: 'U'},
	day1212: {day: '12-12', award: 'R'},
	day1213: {day: '12-13', award: '0'},
	day1214: {day: '12-14', award: 'M'},
	day1215: {day: '12-15', award: 'V'},
	day1216: {day: '12-16', award: 'I'},
	day1217: {day: '12-17', award: 'E'},
	day1218: {day: '12-18', award: 'X'},
	day1219: {day: '12-19', award: 'J'},
};

// Human-readable label for each `game` key above, shown next to a day's
// auto-generated name on the "Tous les jours" page (views/pages/days.hbs) —
// so that listing says what's actually on each day, not just its date.
const GAME_LABELS = {
	imageQuiz: "Quiz (choix d'image)",
	additionQuiz: 'Quiz (calcul)',
	marsQuiz: 'Quiz (planète Mars)',
	mathQuiz: 'Quiz (calcul)',
	planetQuiz: 'Quiz (plus grande planète)',
	charlesQuiz: 'Quiz (question libre)',
	memoryClaim: 'Jeu de mémoire',
	hangmanClaim: 'Jeu du pendu',
	dropClaim: 'Jeu du tri (Drop)',
	flappyClaim: 'Jeu Flappy',
	craneClaim: 'Jeu de la grue',
};

// Label for a day with no `game` entry — just the plain claim form (see
// claimForm() above): no quiz, no browser game, just a button to claim the
// day's letter.
const NO_GAME_LABEL = 'Formulaire (réclame la lettre)';

// date slug -> readable label, derived straight from `days`/`GAME_LABELS`
// above so it's never out of sync with what a day's page actually uses.
const dayLabels = Object.fromEntries(
	Object.values(days).map(({day, game}) => [day, (game && GAME_LABELS[game]) || NO_GAME_LABEL])
);

module.exports = {



	nameForm: {
		page: 'home',
		submitLabel: 'Enregistrer',
		successMessage: 'Merci ! Nous retiendrons ton prénom.',
		errorMessage: "Merci de saisir ton prénom.",
		// Stores the given field's value in a cookie of the same name once the
		// form succeeds — see `saveToCookie` handling in js/forms.js.
		saveToCookie: 'name',
		fields: [{name: 'name', label: "Quel est ton prénom ?", type: 'text', required: true, minlength: 1}],
	},


	quiz: radioQuiz({
		page: 'quiz',
		question: 'Quelle option est correcte ?',
		successMessage: "Correct ! C'est la bonne.",
		errorMessage: "Pas tout à fait — choisis l'option du milieu.",
		options: [
			{value: 'a', label: 'Option A'},
			{value: 'b', label: 'Option B', correct: true},
			{value: 'c', label: 'Option C'},
		],
	}),

	rebous: textQuiz({
		page: 'rebous',
		question: 'Écris ta réponse ici...',
		answer: 'charles de foucauld',
		successMessage: "Correct ! C'est la bonne.",
		errorMessage: "Pas tout à fait — retente ta chance.",
	}),

	// Every day's form (Nov 6-13 and Dec 1-19), generated from `days` and
	// `games` above — add, remove or rework a day there, not here.
	...Object.fromEntries(
		Object.entries(days).map(([key, {day, award, game}]) => [
			key,
			((game && games[game]) || claimForm)(day, award),
		])
	),

	// date slug -> readable label (e.g. "11-12" -> "Jeu Flappy"), used by the
	// "Tous les jours" listing page (views/pages/days.hbs) to show what's on
	// each day next to its auto-generated name.
	dayLabels,
};
