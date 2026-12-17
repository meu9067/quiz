// Generic form handler shared by every page.
//
// Any <form> that opts in with `data-js="form"` gets the same validation
// and success/error messaging, so individual pages only need to declare
// their own fields in markup — no per-page JS required.
//
// Supported attributes (all optional unless noted):
//   data-js="form"                 (required) opts the form into this handler
//   data-success-message="..."     message shown in the status element on success
//   data-error-message="..."       message shown in the status element on invalid input
//   data-status-target="#selector" explicit status element (defaults to the
//                                  closest [data-form-status] inside the form,
//                                  or an element with id `${form.id}-status`)
//
// Validation relies on native HTML5 constraints (required, type="email",
// minlength, pattern, etc.) declared directly on the fields.
//
// Some forms (e.g. a quiz) only count as "correct" when a specific option is
// picked. Mark that option's input with `data-correct="true"` (see the
// `radio` field type in views/partials/form.hbs) and this handler will treat
// any other choice in that input's name-group as a validation failure.
//
// A free-text quiz works the same way but compares a typed value instead of
// a picked option: mark that input with `data-correct-answer="<answer>"`
// (see the `textQuiz` field type in views/partials/form.hbs) and this
// handler treats anything that doesn't match, case-insensitively and
// trimmed, as a validation failure.
//
// A multi-question quiz normally needs every question right to win, but can
// instead accept a minimum number of correct answers by setting
// `data-quiz-min-correct="<n>"` on the <form> (driven by the `minCorrect`
// config option — see config/forms.js). Any field left without
// `data-correct`/`data-correct-answer` (e.g. a free-text question where any
// answer counts) is simply never checked, so it can't cost a point.
//
// A form can also persist a field's value as a top-level field in the
// shared site cookie on success by setting `data-save-cookie-field="<fieldName>"`
// on the <form> (driven by the `saveToCookie` config option — see
// config/forms.js). Storage goes through SiteCookie (see js/site-cookie.js)
// so this doesn't create its own cookie.
//
// A quiz-style form (one using `data-correct`) — or any other form that
// declares `maxAttempts` (e.g. a text field validated with `pattern`) — can
// be limited to a number of wrong tries by setting `data-max-attempts="<n>"`
// on the <form> (driven by the `maxAttempts` config option — see
// config/forms.js). Both a failed native validation (required/pattern/etc.)
// and an incorrect `data-correct` choice count as a wrong try. Once a wrong
// answer has been submitted more than `maxAttempts` times, the form
// locks: `data-lockout-message` (or `lockoutMessage` in config) is shown
// instead of the usual error, every field is disabled, the whole page dims
// (via js/site-page-fade.js, like js/hangman-game.js and js/drop-game.js do
// on a loss), and the shared SiteCookie records `{ date, failed: true }`
// under this form's storage key (`data-quiz-storage-key`, defaulting to the
// form's id). If that's already present on load, the form renders as
// already locked and a page refresh does not grant a new attempt. Either
// way, the player is sent on to the shared defeat page (views/pages/defeat.hbs)
// via SiteGameUI.goToDefeat() — see public/js/site-game-ui.js.
//
// A form that gates a "claim your win" step behind a game (set
// `redirectToVictory: true` in config/forms.js, rendered as
// `data-victory-redirect="true"`) sends the player on to the shared victory
// page (views/pages/victory.hbs) once it succeeds, via
// SiteGameUI.goToVictory(value, award) — `value` is read from the field
// named by `data-victory-value-field` (`victoryValueField` in config), e.g.
// the player's name, and `award` comes straight from `data-victory-award`
// (`victoryAward` in config), a fixed prize for that game/day.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

export function initForms() {
  const forms = document.querySelectorAll('form[data-js="form"]');

  forms.forEach((form) => {
    const status = findStatusElement(form);
    const maxAttempts = parseInt(form.dataset.maxAttempts, 10) || null;
    const storageKey = form.dataset.quizStorageKey || form.id;
    let wrongAttempts = 0;

    if (maxAttempts && SiteCookie.getGame(storageKey)) {
      lockForm(form, status);
      SitePageFade.fadeOut();
      goToDefeat();
      return;
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();

      if (!form.checkValidity()) {
        form.reportValidity();

        if (maxAttempts) {
          wrongAttempts += 1;

          if (wrongAttempts > maxAttempts) {
            SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
            lockForm(form, status);
            SitePageFade.fadeOut();
            form.dispatchEvent(new CustomEvent('form:locked', { bubbles: true, detail: { form } }));
            goToDefeat();
            return;
          }
        }

        setStatus(
          status,
          withRemainingAttempts(
            form.dataset.errorMessage || 'Merci de corriger les champs en surbrillance et de réessayer.',
            maxAttempts,
            wrongAttempts
          ),
          'error'
        );
        return;
      }

      if (!hasCorrectAnswers(form)) {
        wrongAttempts += 1;

        if (maxAttempts && wrongAttempts > maxAttempts) {
          SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
          lockForm(form, status);
          SitePageFade.fadeOut();
          form.dispatchEvent(new CustomEvent('form:locked', { bubbles: true, detail: { form } }));
          goToDefeat();
          return;
        }

        setStatus(
          status,
          withRemainingAttempts(
            form.dataset.errorMessage || 'Cette réponse n\'est pas tout à fait bonne — réessaie.',
            maxAttempts,
            wrongAttempts
          ),
          'error'
        );
        return;
      }

      saveCookieField(form);

      // Captured before form.reset() clears field values/checked state below.
      const victoryValue = readVictoryValue(form);

      setStatus(
        status,
        form.dataset.successMessage || 'Merci ! Ta soumission a bien été reçue.',
        'success'
      );
      form.reset();
      form.querySelectorAll('fieldset.is-wrong').forEach((fieldset) => fieldset.classList.remove('is-wrong'));

      // Let page-specific code react to a successful submit (e.g. redirect,
      // send analytics) without having to duplicate validation logic.
      form.dispatchEvent(
        new CustomEvent('form:success', { bubbles: true, detail: { form } })
      );

      if (form.dataset.victoryRedirect === 'true') {
        SiteGameUI.goToVictory(victoryValue, form.dataset.victoryAward);
      }
    });
  });

  function readVictoryValue(form) {
    const valueField = form.dataset.victoryValueField;
    if (!valueField) return '';
    const field = form.elements.namedItem(valueField);
    return field ? field.value || '' : '';
  }

  function goToDefeat() {
    SiteGameUI.goToDefeat();
  }

  function lockForm(form, status) {
    setStatus(
      status,
      form.dataset.lockoutMessage || "Tu as utilisé ta tentative — reviens un autre jour pour réessayer.",
      'error'
    );
    [...form.elements].forEach((field) => {
      field.disabled = true;
    });
  }

  function withRemainingAttempts(message, maxAttempts, wrongAttempts) {
    if (!maxAttempts) return message;

    const remaining = maxAttempts - wrongAttempts;

    // One wrong answer left before the form locks for good — warn the
    // player so the lockout (see lockForm()) doesn't come as a surprise.
    if (remaining <= 0) {
      return `${message} (attention, la prochaine erreur sera fatale)`;
    }

    return message;
  }

  function hasCorrectAnswers(form) {
    const minCorrect = parseInt(form.dataset.quizMinCorrect, 10) || null;

    const groupNames = new Set(
      [...form.querySelectorAll('[data-correct]')].map((el) => el.name)
    );

    let total = 0;
    let correct = 0;

    for (const name of groupNames) {
      total += 1;
      const checked = form.querySelector(`[name="${name}"]:checked`);
      const isCorrect = Boolean(checked && checked.dataset.correct === 'true');
      if (isCorrect) correct += 1;
      markQuestion(form, name, isCorrect);
    }

    for (const field of form.querySelectorAll('[data-correct-answer]')) {
      total += 1;
      const expected = (field.dataset.correctAnswer || '').trim().toLowerCase();
      const actual = (field.value || '').trim().toLowerCase();
      const isCorrect = actual === expected;
      if (isCorrect) correct += 1;
      markQuestion(form, field.name, isCorrect);
    }

    // Without a `minCorrect` threshold, a quiz keeps its default all-or-
    // nothing behaviour: every question must be right to win.
    return minCorrect ? correct >= minCorrect : correct === total;
  }

  // Outlines a question's fieldset in red once it's been marked wrong (see
  // `.is-wrong` in scss/components/_forms.scss), so a multi-question quiz
  // (e.g. multipleChoiceQuiz, which allows some wrong answers via
  // `data-quiz-min-correct`) shows exactly which ones to go back and fix
  // instead of just a generic error message. Re-marked on every submit, so
  // fixing an answer and resubmitting clears its highlight again.
  function markQuestion(form, name, isCorrect) {
    const field = form.elements.namedItem(name);
    const input = field && field.length !== undefined ? field[0] : field;
    const fieldset = input?.closest('fieldset');
    if (!fieldset) return;
    fieldset.classList.toggle('is-wrong', !isCorrect);
  }

  function saveCookieField(form) {
    const fieldName = form.dataset.saveCookieField;
    if (!fieldName) return;

    const field = form.elements.namedItem(fieldName);
    if (!field) return;

    SiteCookie.set(fieldName, field.value);
  }

  function findStatusElement(form) {
    if (form.dataset.statusTarget) {
      return document.querySelector(form.dataset.statusTarget);
    }
    return (
      form.querySelector('[data-form-status]') ||
      document.getElementById(`${form.id}-status`) ||
      null
    );
  }

  function setStatus(element, message, state) {
    if (!element) return;
    element.textContent = message;
    element.classList.remove('form-status--success', 'form-status--error');
    element.classList.add(state === 'error' ? 'form-status--error' : 'form-status--success');
  }
}

document.addEventListener('DOMContentLoaded', initForms);
