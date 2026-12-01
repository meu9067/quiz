// Vanilla JS entry point shared across all pages.
// Form validation/success handling now lives in js/forms.js, shared by every
// page's form via the `data-js="form"` convention — see that file.

import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';

export function initMain() {
  // Resolved here, in the browser, rather than baked in at build time — so
  // the link always points at whatever day it actually is for the visitor,
  // even on a static deploy that was built days ago.
  const todayLink = document.getElementById('today-link');

  if (todayLink) {
    todayLink.href = `/day/${SiteDate.todaySlug()}`;
  }

  // The homepage's date display is server-rendered (see home.hbs), which on
  // the live static deploy bakes in whatever date it was at build time on
  // the build machine's clock (UTC). Overwriting it here with the visitor's
  // own local date keeps it correct regardless of build time or the
  // visitor's timezone.
  const homeTodayDate = document.getElementById('home-today-date');

  if (homeTodayDate) {
    const { day, month } = SiteDate.todayDateParts();
    homeTodayDate.innerHTML = `${day} <span>${month}</span>`;
  }

  const dayGreeting = document.getElementById('day-greeting');

  if (dayGreeting) {
    const name = SiteCookie.get('name');
    dayGreeting.textContent = name
      ? `Salut, ${name} ! Profite bien de la page du jour.`
      : "On ne connaît pas encore ton prénom — renseigne-le sur la page d'accueil pour un message personnalisé.";
  }

  const homeNameGreeting = document.getElementById('home-name-greeting');

  if (homeNameGreeting) {
    const name = SiteCookie.get('name');
    homeNameGreeting.textContent = name ? `${name} ` : '';
  }

  // "/" now is the content itself (what used to live on game.hbs) — a
  // visitor without a name cookie yet is sent to home-name.hbs to enter it
  // first, then bounced back here once it's set.
  //
  // Static hosting (Cloudflare) serves each page as <name>/index.html and
  // 307-redirects a bare `/home-name` to `/home-name/` — so in production
  // `window.location.pathname` actually ends in a trailing slash, which
  // `=== '/home-name'` would never match (this worked locally against the
  // Express dev server, which serves the exact path with no such
  // redirect/trailing slash, masking the bug). Stripping a trailing slash
  // first keeps every path comparison below working the same in both.
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const hasName = Boolean(SiteCookie.get('name'));

  if (path === '/' && !hasName) {
    window.location.replace('/home-name');
    return;
  }

  if (path === '/home-name' && hasName) {
    window.location.replace('/');
    return;
  }

  const nameGreeting = document.getElementById('name-greeting');
  const nameFormWrapper = document.getElementById('name-form-wrapper');

  const clearCookiesLink = document.getElementById('clear-cookies-link');

  if (clearCookiesLink) {
    clearCookiesLink.addEventListener('click', (event) => {
      event.preventDefault();
      SiteCookie.clearAll();
      window.location.reload();
    });
  }

  if (nameGreeting && nameFormWrapper) {
    showNameState();

    nameFormWrapper.addEventListener('form:success', (event) => {
      if (event.detail.form.id === 'nameForm-form') {
        // home-name is only ever shown to visitors without a name yet —
        // once they submit it, send them on to regles.hbs rather than
        // flashing the greeting on this page first.
        if (path === '/home-name') {
          window.location.replace('/bienvenue');
          return;
        }

        showNameState();
      }
    });
  }

  function showNameState() {
    const name = SiteCookie.get('name');

    if (name) {
      nameGreeting.textContent = `Salut, ${name} !`;
      nameGreeting.hidden = false;
      nameFormWrapper.hidden = true;
    } else {
      nameGreeting.hidden = true;
      nameFormWrapper.hidden = false;
    }
  }
}

document.addEventListener('DOMContentLoaded', initMain);
