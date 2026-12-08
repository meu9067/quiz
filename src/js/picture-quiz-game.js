// Reusable "picture quiz" game: a 3x3 grid of 9 images, with 9 questions
// asked one at a time underneath it. Each question's answer is exactly one
// of the 9 images — click it to flip that card to its back; click the
// wrong one and it gets a red error outline (plus a brief red cross over
// the face) instead. Only 3 wrong answers are allowed in the whole game.
// A wrong answer doesn't change the question on screen — it stays until
// answered correctly, so a wrong click never looks like it skipped ahead.
//
// Any element opting in with `data-js="picture-quiz-game"` gets the grid
// built and the first question shown automatically — no per-page JS
// required, the same convention as js/memory-game.js and js/hangman-game.js.
// The grid's image order is shuffled on every load, so the same image
// doesn't always land in the same spot.
//
// Expected child elements inside the container:
//   data-picture-quiz-grid        where the 9 image cards get built
//   data-picture-quiz-question    where the current question text is shown
//   data-picture-quiz-status      status text (errors left / win / lose)
//
// The 9 images and the 9 questions both live on the page itself, as hidden
// source lists (never removed, just reparented data pulled from them — the
// same "declare content in markup, let the script build the widget" shape
// as js/memory-game.js's `[data-memory-images]`):
//   data-picture-quiz-images      one <img data-key="..."> per grid image
//   data-picture-quiz-questions   one element per question, each with
//                                 data-answer="<key>" matching one image's
//                                 data-key, and its text as the question
//
// Optional attributes on the container:
//   data-picture-quiz-max-errors   wrong answers allowed before losing
//                                  (default 3)
//   data-picture-quiz-storage-key  key used to remember a loss so a page
//                                  refresh can't be used to retry (defaults
//                                  to `picture-quiz-<path>`, derived from
//                                  the URL, matching the `<game>-<date>`
//                                  scheme used by js/hangman-game.js and
//                                  js/drop-game.js) — stored via the shared
//                                  SiteCookie (see js/site-cookie.js).
//
// On a win (every question answered before running out of errors), this
// shows `#picture-quiz-form-wrapper` (if present on the page) — the same
// way js/memory-game.js and js/hangman-game.js gate their "claim your win"
// form.
//
// On the configured number of wrong answers, the shared SiteCookie records
// `{ date, failed: true }` under this game's storage key. If that's already
// present on load, the game renders as already lost and the grid is locked
// — refreshing the page does not grant a new attempt.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

export function initPictureQuizGame() {
  const games = document.querySelectorAll('[data-js="picture-quiz-game"]');

  games.forEach((game) => {
    const grid = game.querySelector('[data-picture-quiz-grid]');
    const questionEl = game.querySelector('[data-picture-quiz-question]');
    const status = game.querySelector('[data-picture-quiz-status]');
    if (!grid) return;

    const imagesContainer = game.querySelector('[data-picture-quiz-images]');
    const images = imagesContainer
      ? [...imagesContainer.querySelectorAll('img')].map((img) => ({
          key: img.dataset.key,
          src: img.getAttribute('src'),
        }))
      : [];

    const questionsContainer = game.querySelector('[data-picture-quiz-questions]');
    const questions = questionsContainer
      ? [...questionsContainer.children].map((el) => ({
          answer: el.dataset.answer,
          text: el.textContent.trim(),
        }))
      : [];

    if (!images.length || !questions.length) return;

    const maxErrors = parseInt(game.dataset.pictureQuizMaxErrors, 10) || 3;
    const storageKey = game.dataset.pictureQuizStorageKey || `picture-quiz-${location.pathname}`;
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form.
    const preview = SiteGameUI.isPreview(game);

    const cardsByKey = new Map();
    let errors = 0;
    let queue = [...questions];
    let over = false;
    // The question actually being displayed/asked — kept separate from
    // queue[0] because a wrong answer reorders the queue without changing
    // what's on screen (see onWrong), so comparisons must use this instead.
    let currentQuestion = queue[0] || null;

    grid.innerHTML = '';
    shuffle(images).forEach((image) => {
      const card = createCard(image);
      cardsByKey.set(image.key, card);
      grid.appendChild(card);
    });

    if (!preview && SiteCookie.getGame(storageKey)) {
      over = true;
      lockGrid();
      setStatus('Tu as déjà perdu cette partie — reviens un autre jour pour réessayer.');
      setQuestion('');
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
      return;
    }

    showQuestion();

    function createCard(image) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'quiz-grid-card';
      card.dataset.key = image.key;
      card.setAttribute('aria-label', 'Image du quiz');
      card.innerHTML = `
        <span class="quiz-grid-card__face quiz-grid-card__face--front" aria-hidden="true">
          <img src="${image.src}" alt="" class="quiz-grid-card__image">
        </span>
        <span class="quiz-grid-card__face quiz-grid-card__face--back" aria-hidden="true"></span>
      `;
      card.addEventListener('click', () => onCardClick(card));
      return card;
    }

    function onCardClick(card) {
      if (over || card.classList.contains('is-answered')) return;

      const current = currentQuestion;
      if (!current) return;

      if (card.dataset.key === current.answer) {
        card.classList.add('is-answered', 'is-flipped');
        queue = queue.filter((question) => question !== current);

        if (queue.length === 0) {
          onWin();
        } else {
          showQuestion();
        }
      } else {
        onWrong(card);
      }
    }

    function onWrong(card) {
      errors += 1;
      card.classList.add('is-wrong');
      setTimeout(() => card.classList.remove('is-wrong'), 500);

      if (errors >= maxErrors) {
        onLose();
      } else {
        // The question on screen stays put — a wrong click doesn't move on
        // to a different question, it just counts against the error limit.
        setStatus(`Mauvaise réponse ! ${maxErrors - errors} erreur(s) restante(s).`);
      }
    }

    function showQuestion() {
      currentQuestion = queue[0] || null;
      const answered = questions.length - queue.length;
      setQuestion(currentQuestion ? currentQuestion.text : '');
      setStatus(`Question ${answered + 1}/${questions.length} — ${maxErrors - errors} erreur(s) restante(s).`);
    }

    function onWin() {
      over = true;
      lockGrid();
      setQuestion('');
      setStatus(`Bravo, tu as trouvé ! Eh oui c'est Louis Bonte qui a ressenti deux fois la présence de papi à ses côtés. La première fois en allumant une bougie pour Nico et la deuxième fois en priant à genoux à Rocamadour 🙏 Tu peux comme lui prier Papifou dès que tu penses à lui pour lui envoyer des messages et en recevoir de lui !`);

      if (preview) {
        SiteGameUI.goToGameEnd('victory');
      } else {
        SiteGameUI.revealWinForm('picture-quiz');
      }

      game.dispatchEvent(new CustomEvent('picture-quiz-game:won', { bubbles: true }));
    }

    function onLose() {
      over = true;
      lockGrid();
      setQuestion('');
      setStatus(`Perdu ! Tu as fait ${maxErrors} erreurs.`);
      game.dispatchEvent(new CustomEvent('picture-quiz-game:lost', { bubbles: true }));

      if (preview) {
        SiteGameUI.goToGameEnd('defeat');
        return;
      }

      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
    }

    function lockGrid() {
      cardsByKey.forEach((card) => card.classList.add('is-locked'));
    }

    function setStatus(message) {
      if (status) status.textContent = message;
    }

    function setQuestion(message) {
      if (!questionEl) return;

      // Slide the current text out first, swap it for the new question once
      // that's finished, then slide the new text in — rather than jumping
      // straight to the new text, which made question changes easy to miss.
      questionEl.classList.remove('is-sliding-in');
      questionEl.classList.add('is-sliding-out');

      setTimeout(() => {
        questionEl.textContent = message;
        questionEl.classList.remove('is-sliding-out');
        questionEl.classList.add('is-sliding-in');
      }, 200);
    }
  });

  // Fisher-Yates shuffle, done in place — randomizes which position each
  // image lands on in the grid, so the layout isn't the same on every
  // playthrough (the same convention as js/drop-game.js's shuffle()).
  function shuffle(array) {
    const result = [...array];
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }
}

document.addEventListener('DOMContentLoaded', initPictureQuizGame);
