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
// of text — see views/partials/form.hbs). Any of these plain field types
// (i.e. not radio/image/textQuiz, which already have their own `<fieldset>`/
// `<legend>`) can also set `legend` to wrap the field in a `<fieldset>` with
// that legend, on top of its usual `label`.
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

// Several radio or image-choice questions on one <form>, paged `pageSize`
// at a time (see data-quiz-page-size, handled client-side by
// js/quiz-pagination.js, purely to show/hide fieldsets — no page reload).
// Each question defaults to a `radio` question (plain text options) but can
// set `type: 'image'` instead for an image-choice question (each option
// then needs an `image` URL — see the `image` field type in
// views/partials/form.hbs, the same one `imageQuiz()` above uses). Scoring,
// the one-wrong-try lockout and the victory redirect are all the same
// generic form engine `radioQuiz`/`imageQuiz` use (js/forms.js):
// `hasCorrectAnswers()` there already requires *every* `data-correct` group
// on the form to match regardless of field type, so a miss or a skip on
// any one of the questions counts as a single wrong try — a perfect score
// is required to win. Fields are left `required: false`: unanswered
// questions are already caught by `hasCorrectAnswers()`, and marking them
// required would otherwise block submitting the last page over groups
// left behind on an earlier, hidden page.
// `minCorrect` lets a quiz be won without a perfect score — e.g. 6 right
// answers out of more questions — by setting `data-quiz-min-correct` (see
// js/forms.js). Left unset, the quiz keeps the default all-or-nothing
// behaviour. A question can also use `type: 'text'` for a free-text field
// with no right answer at all (no `data-correct`/`data-correct-answer` is
// rendered for it — see views/partials/form.hbs) — anything typed there
// counts, it just never costs a point.
function multiRadioQuiz({
	page,
	questions,
	pageSize = 3,
	storageKey,
	maxAttempts = 2,
	minCorrect,
	submitLabel = 'Terminer',
	successMessage = 'Bravo, un sans-faute ! Tu as réussi le quiz.',
	errorMessage = 'Reviens sur les questions précédentes pour corriger tes réponses. Et retente ta chance une dernière fois !',
	lockoutMessage = "Tu as utilisé tes tentatives pour aujourd'hui — reviens un autre jour pour réessayer.",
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
		victoryAward,
		quizPageSize: pageSize,
		quizMinCorrect: minCorrect,
		fields: questions.map((question, index) => ({
			name: `q${index + 1}`,
			label: question.question,
			type: question.type || 'radio',
			required: false,
			options: question.options,
			legend: question.legend,
			// For a `type: 'textQuiz'` question — matched case-insensitively
			// (and trimmed) against whatever's typed, same as the standalone
			// textQuiz() builder above (see js/forms.js's hasCorrectAnswers()).
			correctAnswer: question.answer,
		})),
	};
}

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


	// Free-text quiz — guess the saint Papi admired, from the photos shown
	// on the page (see views/pages/days/12-01.hbs). Accepts any case.
	charlesQuiz: (page, victoryAward) => textQuiz({
		page,
		question: 'Demande à un parent d\'écrire la réponse pour toi pour être sûr de ne pas te tromper !',
		answer: 'charles de foucauld',
		successMessage: 'Correct ! Tu as deviné.',
		victoryAward,
	}),


	rebusQuiz: (page, victoryAward) => textQuiz({
		page,
		question: 'Demande à un parent d\'écrire la réponse pour toi pour être sûr de ne pas te tromper !',
		answer: 'aucune bete au monde',
		successMessage: 'Correct ! Tu as deviné.',
		victoryAward,
	}),

	// Claim-only variants: no quiz here, just a name field — these days are
	// instead gated behind a browser game played elsewhere on the page (see
	// js/memory-game.js, js/hangman-game.js, js/drop-game.js,
	// js/picture-quiz-game.js, js/flappy-game.js and js/crane-game.js, which reveal the wrapped form once that game is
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

	pictureQuizClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien répondu — ta victoire a été enregistrée !',
	}),

	craneClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien empilé — ta victoire a été enregistrée !',
	}),

	labyrinthClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien navigué — ta victoire a été enregistrée !',
	}),

	fishingClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien pêché — ta victoire a été enregistrée !',
	}),

	catchClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien attrapé — ta victoire a été enregistrée !',
	}),

	snakeClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien croqué — ta victoire a été enregistrée !',
	}),

	matchClaim: (page, victoryAward) => claimForm(page, victoryAward, {
		successMessage: 'Bien relié — ta victoire a été enregistrée !',
	}),

	// Multiple-choice quiz, shown 3 at a time (see multiRadioQuiz() above and
	// js/quiz-pagination.js) — only 6 of the questions need to be right to
	// win. Mixes plain radio questions with one image-choice question
	// (reusing the same car photos as `imageQuiz` above) and ends on a
	// free-text question where anything typed counts, to show all the
	// question types are supported.
	multipleChoiceQuiz: (page, victoryAward) => multiRadioQuiz({
		page,
		victoryAward,
		minCorrect: 6,
		pageSize: 1,
		questions: [
			{
				question: 'Quelle était la voiture de beau gosse de Patrick Bonte quand il était jeune ?',
				type: 'image',
				options: [
					{value: 'a', label: 'A', image: '/images/quiz/car1.png'},
					{value: 'b', label: 'B', image: '/images/quiz/car2.png'},
					{value: 'c', label: 'C', image: '/images/quiz/car3.png', correct: true},
				],
			},
			{
				question: 'Où Papifou est-il né ?',
				options: [
					{value: 'a', label: 'À Marrakech'},
					{value: 'b', label: 'À Lille, dans le Nord de la France', correct: true},
					{value: 'c', label: 'À Paris sous le ciel gris'},
					{value: 'd', label: 'Dans une station de ski'},
				],
			},
			{
				question: 'Combien papi avait-il de frères ?',
				options: [
					{value: 'a', label: '2'},
					{value: 'b', label: '3'},
					{value: 'c', label: '4', correct: true},
					{value: 'd', label: 'Une équipe entière de foot !'},
				],
			},
			{
				question: 'Mais Patrick avait aussi un autre moyen de transport plutôt original… Comment s\'appelait son cheval ?',
				options: [
					{value: 'a', label: 'Tornado'},
					{value: 'b', label: 'Bambin', correct: true},
					{value: 'c', label: "Galopin"},
					{value: 'd', label: "Ferrari"},
				],
			},

			{
				question: 'Que faisait Patrick pendant sa jeunesse pour rencontrer des filles ?',
				options: [
					{value: 'a', label: 'Il allait aux rallyes danser', correct: true},
					{value: 'b', label: 'Il organisait des concours de tricot'},
					{value: 'c', label: 'Il faisait des parties de Scrabble'},
					{value: 'd', label: 'Il se cachait derrière les rideaux'},
				],
			},
			{
				question: 'Quelles études ton papi rêvait-t-il de faire quand il était jeune ?',
				options: [
					{value: 'a', label: 'École de Dessin à Paris'},
					{value: 'b', label: 'Université de Droit de Casablanca'},
					{value: 'c', label: 'l\'école buissonnière'},
					{value: 'd', label: 'École militaire de Saint-Cyr à Saumur', correct: true},
				],
			},
			{
				question: 'Où étaient Granny et Papi pour leur voyage de noces ?',
				options: [
					{value: 'a', label: "En caravane dans le Sud de la France"},
					{value: 'b', label: "En scooter en Grèce", correct: true},
					{value: 'c', label: "En avion en Patagonie"},
					{value: 'd', label: "En Mercedes rouge jusqu'en Italie"},
				],
			},
			{
				legend: 'Quel était le jeu de cartes préféré de Papifou ?',
				type: 'textQuiz',
				answer: 'bridge',
			},

		],
	}),

	multipleChoiceQuiz2: (page, victoryAward) => multiRadioQuiz({
		page,
		victoryAward,
		maxAttempts: 1,
		pageSize: 1,
		questions: [
			{
				question: '1. Sélectionne le chien que papi avait quand il était jeune.',
				type: 'image',
				options: [
					{value: 'a', label: 'A', image: '/images/quiz/dog1.png'},
					{value: 'b', label: 'B', image: '/images/quiz/dog2.png', correct: true},
					{value: 'c', label: 'C', image: '/images/quiz/dog3.png'},
				],
			},
			{
				question: '2. Un jour en randonnée sur un glacier, Papifou est tombé dans une crevasse ! Mais qui l\'a aidé à remonter et à se sortir de ce pétrin ?',
				options: [
					{value: 'a', label: 'Brahim'},
					{value: 'b', label: 'Grany'},
					{value: 'c', label: 'Rémy et Céline', correct: true},
					{value: 'd', label: 'Des équipes de secours'},
				],
			},
			{
				question: '3. Quelles trouvailles Papifou faisait-il lors de ses marches en forêt ou en montagne ?',
				options: [
					{value: 'a', label: 'Des crottes de chèvre'},
					{value: 'b', label: 'Des taupes'},
					{value: 'c', label: 'Des améthystes'},
					{value: 'd', label: 'Des pierres/outils préhistoriques', correct: true},
				],
			},
			{
				question: '4. À quel endroit Papi était le plus heureux du monde ?',
				options: [
					{value: 'a', label: 'Dans un avion'},
					{value: 'b', label: 'Au bord de la plage'},
					{value: 'c', label: 'Au travail'},
					{value: 'd', label: 'Sur sa terrasse à Ifourir', correct: true},
				],
			},
			{
				question: '5. Quel surnom était donné à Papifou par les berbères dans son village du Haut-Atlas ?',
				options: [
					{value: 'a', label: 'Papi des plages'},
					{value: 'b', label: 'Papi tranquille'},
					{value: 'c', label: 'Papi des Montagnes'},
					{value: 'd', label: 'Monsieur Patrick', correct: true},
					{value: 'e', label: 'Monsieur Latifa'},
					{value: 'f', label: 'Jean-Paul Belmondo'},
				],
			},
			{
				question: '6. Papifou avait une obsession un peu particulière avec les livres. Que faisait-il avec ?',
				options: [
					{value: 'a', label: 'Bah il les lisait !'},
					{value: 'b', label: 'Il les revendait aux puces'},
					{value: 'c', label: 'Il les mettait à la cave'},
					{value: 'd', label: 'Il les recouvrait de cuir', correct: true},
				],
			},
			{
				question: '7. Un jour Papifou n’a pas pu passer la frontière du Maroc avec… ?',
				options: [
					{value: 'a', label: 'Son passeport périmé'},
					{value: 'b', label: 'Des pots d’amlou sans étiquettes'},
					{value: 'c', label: 'Trop de rouleaux de scotch', correct: true},
					{value: 'd', label: 'Une chèvre qu’il avait volée'},
				],
			},
			{
				question: '8. Parmi toutes les choses qu\'il aimait dans la vie, laquelle était la plus précieuse pour lui ?',
				options: [
					{value: 'a', label: 'Sa collection de jeux'},
					{value: 'b', label: 'Sa maison au Maroc'},
					{value: 'c', label: 'Sa famille', correct: true},
					{value: 'd', label: 'Ses rouleaux de scotch'},
				],
			},



		],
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
	dayFishing1122: {day: '11-22', award: 'K', game: 'fishingClaim', introText: '<p>Aujourd\'hui est un jour important puisqu\'on se retrouve tous dans une grande maison pour rendre hommage à notre Papifou.</p>\n' +
			'<p>Et un des 3 messages TRÈS IMPORTANTS laissés par votre grand-père avant de partir et qu\'il ne faudra jamais oublier (et noter dans son carnet) était :</p><p>RESTEZ TOUJOURS SOUDÉS</p><p>Il était très clair là-dessus. Alors on va tâcher de tout faire pour se retrouver le plus souvent possible, avec Granny, les tontons et tatas et les cousins qu\'on adore. OK ?!</p><p>Et en attendant cette réunion de famille qui commence, le jeu d\'aujourd\'hui sera donc... d\'aller à la pêche aux Bonte !</p>'},
	dayCatch1128: {day: '11-28', award: 'N', game: 'catchClaim', introText: '<p>Des bonbons tombent du ciel... mais attention, du charbon aussi !</p><p>Fais glisser le sac de Papi de gauche à droite pour attraper 15 bonbons. Si tu attrapes du charbon plus de trois fois, c\'est perdu !</p>'},
	daySnake1123: {day: '11-23', award: 'W', game: 'snakeClaim'},
	dayMatch1124: {day: '11-24', award: 'D', game: 'matchClaim'},
	day1130: {day: '11-30', award: 'Q', game: 'multipleChoiceQuiz'},

	day1201: {day: '12-01', award: 'E', game: 'charlesQuiz', introText: '<p>Aujourd’hui on va parler d’un saint homme que Papi admirait énormément. </p> <p> Il fait partie de ce que l’on peut appeler les “7 guides spirituels de Papi” et aujourd’hui c’est justement sa fête ! Quand tu auras deviné de qui il s’agit,  demande à tes parents de te raconter ce qu’ils savent de lui et ses points communs avec Papifou.</p>'},
	day1202: {day: '12-02', award: 'T', game: 'multipleChoiceQuiz', introText: '<p>Aujourd’hui Papifou va te tester un peu.</p><p>Aventurier, collectionneur, têtu professionnel et grand joueur de bridge… Connais-tu aussi bien que tu le crois notre Papifou ?</p><p>N\'oublie pas de noter les choses que tu ne savais pas dans ton carnet,  un grand quiz final aura lieu à Saint-Jean Pied de Porc avec tous les cousins et les réponses sont peut-être dans ce qui suit !</p>'},
	day1203: {day: '12-03', award: 'M', game: 'memoryClaim', introText:'<p>Maintenant qu’on connaît un peu plus encore le bonhomme, il nous reste à rassembler toutes les petites choses qui nous font penser à lui.</p><p>Sauras-tu retrouver les paires qui vont ensemble ?</p>'},
	day1204: {day: '12-04', award: 'C', game: 'hangmanClaim', introText:'<h1 style="font-size:2rem">“LATIFAAAAA !!!!!!!.....”</h1>'},
	day1205: {day: '12-05', award: 'I', game: 'dropClaim', introText:'<p>Papifou a toujours eu une énergie incroyable. Rien ne l\'arrêtait, que ce soit pour construire des terrasses à Ifourir, pour monter des sommets de 4000 mètres ou pour aller au bout de ce qu\'il avait en tête.</p><p>Montre donc à notre cher Hamilton que toi aussi tu as hérité de cette force de vie ! Clique plusieurs fois sans t\'arrêter sur lui pour l\'amener à la victoire, et ne le lâche surtout pas !</p>'},
	day1206: {day: '12-06', award: 'F', game: 'catchClaim', introText:'<p class="small">Papifou est né à Lille et a grandi dans le Nord de la France. Et pour les gens du Nord, aujourd\'hui le 6 décembre est un jour important, celui de la Fête de St Nicolas !</p><p class="small">Quand Papifou était petit, il se souvenait que cette fête était très importante pour tous les petits enfants. Saint Nicolas était un peu leur Père Noël à eux, qui arrivait très en avance. Il récompensait les enfants sages avec des bonbons, alors que le Père Fouettard lui, venait fouetter les enfants pas sages et leur laissait plutôt des morceaux de charbon !</p><p class="small">Pensez-vous que c\'est pour cette raison que Tonton Nicolas aime autant les bonbons ??? ;)</p><p class="small">À ton tour de prouver que tu as été sage cette année et ramasse le plus de bonbons possibles dans la boîte pour accéder à la lettre du jour !</p>'},
	day1207: {day: '12-07', award: 'A', game: 'flappyClaim', introText:'<p>Papifou se déplaçait rarement sans un sac à dos. Une vieille habitude de montagnard...</p><p>Sauf que dans le sac de Papifou, il n’y avait pas qu’un KWAY pour la pluie et une barre de céréales... Sauras-tu retrouver ce que Papi emportait toujours avec lui quand il voyageait ?</p>'},
	day1208: {day: '12-08', award: 'A', game: 'craneClaim', introText:'<p>Papifou est né un 21 / 02 / 1947.</p><p>En numérologie, si on additionne tous les chiffres de sa date de naissance et qu\'on réduit le nombre à un chiffre entre 1 et 9, cela fait 8.</p><p>Un chemin de vie 8 comme celui de Papifou, c\'est une vie au cours de laquelle on construit, on fabrique, et on ne s\'arrête jamais de faire des choses ! Par exemple, des terrasses à l\'Ermitage... Tu te souviens la passion de Papifou pour construire des terrasses ?</p><p>À ton tour maintenant, empile des terrasses pour trouver la lettre du jour !</p>'},
	day1209: {day: '12-09', award: 'S', game: 'pictureQuizClaim', introText:'<p>Tu sais que si ton grand-père n\'avait pas existé, tu ne serais pas là non plus aujourd\'hui ? C\'est grâce à lui et à Grany que tes parents ont pu te donner la vie.</p><p>Alors sans Papifou, pas de famille de fous ! Eh oui, on a tous hérité du petit grain de folie de Papi et on est donc tous des êtres extraordinaires, mais connais-tu vraiment ta famille ?</p><p>Voilà un petit jeu pour te mettre à l\'épreuve ! N\'oublie pas de noter ce que tu apprendras sur ton Papifou ;)</p>'},
	day1210: {day: '12-10', award: 'L', game: 'hangmanClaim', introText: '<p>Le souhait le plus cher pour Papifou avant de mourir, c\'était que ses petits-enfants reviennent à....</p>'},
	day1211: {day: '12-11', award: 'U', game: 'snakeClaim', introText: '<p class="small">Une des grandes caractéristiques chez les Bonte, c\'est d\'aimer MANGER. Et notamment manger du CHOCOLAT.</p><p class="small">On raconte même que le panier des cigognes qui apportaient les bébés Bonte étaient faits en chocolat, parce-que dans le Nord il faisait froid donc ils ne risquaient pas de fondre. Et que le bébé Bonte était prêt à intégrer sa famille quand il avait mangé tout son panier jusqu\'au bout tout seul.</p><p class="small">Naaaaaan c\'est pas vrai... mais ça aurait pu !</p><p class="small">Sais-tu quel chocolat Papifou adorait et achetait quand il passait à l\'aéroport ? Découvre le maintenant et aide-le à en ramasser un maximum pour récupérer la lettre du jour !</p>'},
	day1212: {day: '12-12', award: 'R', game: 'flappyClaim', introText:'<p>Papifou a toujours eu une énergie incroyable. Rien ne l\'arrêtait, que ce soit pour construire des terrasses à Ifourir, pour monter des sommets de 4000 mètres ou pour aller au bout de ce qu\'il avait en tête.</p><p>Montre donc à notre cher Hamilton que toi aussi tu as hérité de cette force de vie ! Clique plusieurs fois sans t\'arrêter sur lui pour l\'amener à la victoire, et ne le lâche surtout pas !</p>'},
	day1213: {day: '12-13', award: 'O', game: 'dropClaim', introText:'<p>Papifou adorait aller au restaurant, il était d\'ailleurs souvent le premier assis, avec sa canne et son chapeau posés sur la chaise et quelques donnes de bridge posées sur la table...</p><p>Essaie de te rappeler ce que papi commandait le plus souvent et sers-lui dans l\'assiette sans te tromper pour récupérer la lettre du jour !</p>'},
	day1214: {day: '12-14', award: 'M', game: 'hangmanClaim', introText: '<p>Papifou souriait tout le temps sur les photos, même quand il était bébé !</p><p>Sauras-tu le reconnaître quand il était tout petit sur une photo ? Et d\'autres membres de ta famille aussi ???</p>'},
	day1215: {day: '12-15', award: 'V', game: 'labyrinth', introText: '<p>Tu sais quel était le meilleur ami berbère de Papifou ? Note son prénom dans ton carnet et pour récupérer la lettre du jour, fais en sorte que Papi le retrouve, maintenant qu\'ils sont tous les deux au Ciel !</p><p>Tu vas sûrement y arriver, in Challah !</p>'},
	day1216: {day: '12-16', award: 'I', game: 'craneClaim', introText: '<p>La plus grande collection de Papifou c\'était... les JEUX DE SOCIÉTÉ !!!</p><p>Eh oui, il en avait tellement que ça débordait des placards... </p><p>Veux-tu l\'aider à les ranger ? En récompense tu auras une des dernières lettre pour résoudre la grande énigme finale de dimanche !</p>'},
	day1217: {day: '12-17', award: 'E', game: 'multipleChoiceQuiz2', introText: '<p>Allez, un dernier petit quiz avant le grand Quiz de dimanche !</p><p>Seulement 8 questions, c\'est trop facile !</p><p>N\'oublie pas de prendre des notes dans ton carnet...</p>'},
	day1218: {day: '12-18', award: 'X', game: 'rebusQuiz', introText: '<p>Papifou c\'était tout un personnage, tu ne crois pas ?</p><p>Rien ne lui faisait peur, il partait escalader des sommets de 4000 mètres sans guide, allait tout seul en hiver à Ifourir ou marchait sur les Chemins de Saint Jacques pendant des semaines... </p><p>Une expression le caractérisait bien... sauras-tu la retrouver ?</p><p>L\'avant-dernière lettre du jeu t\'attend !</p>'},
	day1219: {day: '12-19', award: 'J', game: 'fishingClaim', introText: '<p class="small">Ça y est ! Aujourd\'hui on se retrouve tous pour Noël, mais aussi pour rendre un bel hommage à notre Papifou qui nous manque beaucoup beaucoup...</p><p class="small">Avant d\'aller au Ciel, Papifou répétait une chose qui pour lui était très très importante : RESTEZ TOUJOURS SOUDÉS.</p><p class="small">N\'oublie jamais cette phrase, même dans les disputes, l\'éloignement et le temps qui passe. Une famille forte est une famille unie, et Papifou le savait bien.</p><p class="small">Pour rester bien soudés, il va falloir partir à la pêche aux Bonte et tous les réunir pour cette belle fête !</p><p class="small">Bonne chance, c\'est le dernier jeu, mets le paquet !!</p>'},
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
	pictureQuizClaim: 'Quiz photo (grille)',
	flappyClaim: 'Jeu Flappy',
	craneClaim: 'Jeu de la grue',
	labyrinthClaim: 'Jeu du labyrinthe',
	fishingClaim: 'Jeu de la pêche',
	catchClaim: 'Jeu du sac à bonbons',
	snakeClaim: 'Jeu du serpent (Toblerone)',
	matchClaim: 'Jeu des paires (pêche)',
	multipleChoiceQuiz: 'Quiz à choix multiples',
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

// date slug -> intro modal text, for days that set `introText` in `days`
// above. Shown in a full-page modal when that day's page loads, dismissed
// by a "Commencer" button that reveals the quiz/game underneath — see
// views/partials/day-intro-modal.hbs and js/day-intro-modal.js. Days
// without an `introText` simply get no modal (see the `.filter` below).
const dayIntroTexts = Object.fromEntries(
	Object.values(days)
		.filter(({introText}) => introText)
		.map(({day, introText}) => [day, introText])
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

	// date slug -> intro modal text (only for days that set `introText`).
	dayIntroTexts,
};
