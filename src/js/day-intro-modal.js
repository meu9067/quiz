// Full-page intro modal shown before a day's quiz/game starts (see
// views/partials/day-intro-modal.hbs, rendered only for days that set
// `introText` in config/forms.js's `days`). Clicking the close button just
// hides the modal — the quiz/game underneath is already rendered, so
// dismissing the modal is all it takes to "start" it.
const modal = document.querySelector('[data-js="day-intro-modal"]');
const closeButton = document.querySelector('[data-js="day-intro-modal-close"]');

if (modal && closeButton) {
  closeButton.addEventListener('click', () => {
    modal.remove();
  });
}
