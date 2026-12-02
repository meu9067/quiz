// Worker entry point for the live deployment (see wrangler.toml's `main`).
//
// Everything is served as static assets from dist/ (built by
// scripts/build-static.js) except /day/:date, which needs a tiny bit of
// routing logic: "is the requested date actually today?" is decided here,
// live, on every request — not baked into the static build — so the site
// never needs a daily rebuild/redeploy just to roll which day is "today".
// `dist/day-available/<date>/` holds every day's real content, pre-rendered
// once and for all regardless of build date (see scripts/build-static.js).
// ?date=true bypasses the "is this actually today" check, also serving the
// day-available variant, for previewing a day ahead of time.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/day\/([^/]+)\/?$/);

    if (!match) {
      return env.ASSETS.fetch(request);
    }

    return handleDayRequest(request, env, match[1]);
  },
};

// Cloudflare Workers run on UTC, which can disagree with the calendar date
// in France (UTC+1/+2) for part of the evening. Paris is used explicitly
// here (rather than relying on the runtime's local time zone, which is
// always UTC on Workers) so "today" always matches the slug a French
// visitor expects, regardless of where/when the Worker executes.
function todaySlugInParis() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const month = parts.find((p) => p.type === 'month').value;
  const day = parts.find((p) => p.type === 'day').value;
  return `${month}-${day}`;
}

async function handleDayRequest(request, env, date) {
  const url = new URL(request.url);
  const bypassDateCheck = url.searchParams.get('date') === 'true';
  const isToday = date === todaySlugInParis();

  if (bypassDateCheck || isToday) {
    const pageUrl = new URL(`/day-available/${date}/`, url);
    const pageResponse = await env.ASSETS.fetch(new Request(pageUrl, request));

    if (pageResponse.status === 200) {
      return pageResponse;
    }
  }

  const fallbackUrl = new URL('/day-unavailable.html', url);
  const fallbackResponse = await env.ASSETS.fetch(new Request(fallbackUrl, request));
  const body = await fallbackResponse.text();

  return new Response(body, {
    status: 404,
    headers: { 'content-type': 'text/html; charset=UTF-8' },
  });
}
