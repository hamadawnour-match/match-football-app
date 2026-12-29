# ماتش (Match) — Arabic football scores with a prayer-time blackout

A mobile-first web app in Egyptian Arabic (RTL) that shows live European football
scores, today's fixtures and yesterday's results, and goes **fully dark for 15
minutes at every prayer time** for the user's country, with a calm countdown
until the scores come back.

This is the first working version. No accounts, no notifications, no ads, no
favourites — exactly the scope that was asked for.

## Run it

```bash
cd football-app
cp .env.example .env      # then put your 5DollarFootballAPI key in FOOTBALL_API_KEY
npm start                 # http://localhost:3000
```

There are **no npm dependencies** for the app itself — Node 18+ and that's it.

Screenshot/demo mode (bundled fixtures, no API calls, honours `?demo_now=`):

```bash
npm run demo              # http://localhost:3000/?demo_now=2026-12-27T17:20:00
```

## How it works

```
server.js                  HTTP + background pollers + the cache everything reads
src/providers/fivedollar.js  the only file that knows the data vendor
src/prayer.js              Aladhan month cache + blackout state
src/time.js                timezone-safe date maths (Africa/Cairo, DST included)
public/                    the app (index.html, styles.css, app.js) — no build step
data/cities.json           country → cities, timezone, Aladhan method
data/prayer-cache.json     one month of times per city, written on first use
demo/demo-data.json        fixtures used by DEMO=1 for screenshots
```

**Server-side polling.** One call (`GET /v1/fixtures?status=live&per_page=500`)
returns every in-play match; it runs every **75 s ± 8 s jitter**, plus today's
window every 5 min and yesterday's every 30 min. Visitors are served from that
cache, so the API key never reaches the browser and N visitors cost the same as
one. Budget: ~72 calls/hour against a 300/hour allowance.

**Cold start on a free host.** The free instance sleeps after 15 minutes idle
and the next request gets a hosting error page, so the app never depends on the
host answering first: `public/sw.js` keeps the shell (`index.html`, `app.js`,
`styles.css`) on the phone and serves it immediately, and the page shows a
boot screen ("بيجهز، ثانية") that retries `/api/state` on its own until the
instance is awake, then renders. Nothing is shown from cache except the shell -
`/api/*` is never cached, so no number on screen is a cached score.

**Honesty notices.** Two things must never be mistaken for live results, so the
screen says them out loud:
- `demo: true` (DEMO=1, bundled fixtures) shows a red banner: "أرقام تجريبية مش
  نتايج حقيقية".
- A feed that stopped refreshing (provider erroring, or `freshness.ageSeconds`
  over 4 minutes) shows an amber banner with the last update time, and any
  in-play match stops pulsing and reads "متأخر" instead of a live minute.

**Swapping the provider.** `src/providers/fivedollar.js` exports `fetchLive()`,
`fetchWindow(start, end)` and a `meta` block (name + attribution). Anything that
returns the same normalised match shape drops in without touching the UI.

**Prayer times and the blackout.** Aladhan `calendarByCity` is fetched once per
city per month and cached to disk (a month is 30 days of times in one call).
Each country carries its own calculation method (`data/cities.json`, Egypt = 5,
Egyptian General Authority of Survey). The blackout is enforced twice:

1. the client hides everything behind a full-screen overlay with a countdown;
2. the server **strips the scores out of the JSON** while the window is open, so
   nothing can be read out of the network tab either.

A window is `[prayer time, prayer time + 15 min]` for Fajr, Dhuhr, Asr, Maghrib
and Isha. The countdown ends, the app refetches, the scores come back.

## Data sources

- Scores, fixtures, results: [5DollarFootballAPI](https://5dollarfootballapi.com)
  — Community Access plan ($0): 300 requests/hour, the top five European leagues
  plus the Egypt country pack, 12 months of results. The plan renews free once a
  year.
- Prayer times: [Aladhan](https://api.aladhan.com) — free, no key.

Their terms require this credit on any public product, and it is in the footer:

> Football data by 5DollarFootballAPI (linked to https://5dollarfootballapi.com)

## Putting it online (and what it costs)

Data and prayer times are **$0/month**. Only hosting can cost money.

**Free path — Render free web service ($0/mo, 512 MB):**
1. Push this folder to a GitHub repo.
2. Render → New → Web Service → pick the repo.
3. Build command: `npm install` (nothing to install, it just works), start
   command: `npm start`.
4. Add environment variable `FOOTBALL_API_KEY` (and `PORT` is injected by Render).
5. Deploy. You get a free `https://<name>.onrender.com` address — no domain
   needed.
   Caveat: free instances sleep when idle, so the first visit after a quiet
   period waits ~30 s and the poller restarts.

**No-sleep path:**
- Render Starter: **$7/month** (512 MB, always on) — the same steps, just a paid
  instance.
- Fly.io: Free plan is **$0/mo including $5 of usage**, up to 3 machines, card
  required; a single 256 MB shared-CPU machine fits inside that allowance.

**Domain (optional):** a custom domain is the only other cost; a `.com` is
roughly ten dollars a year at the usual registrars. Not needed to launch.

**Later, if it gets real traffic:** Cloudflare Workers free tier gives 100,000
requests/day and 5 cron triggers, but the current code is a Node server with a
background poller — moving there is a rewrite, not a config change.

## Known limits of this version

- Team names stay in the provider's English spelling; league names are Arabic.
  Arabic team names would need our own mapping table.
- The free plan covers the five big European leagues plus Egypt. Anything else
  needs the paid plan ($5/month, 130+ competitions).
- "Today"/"yesterday" are Cairo-time windows, and yesterday's results are only
  ever the previous day — older results are never fetched or kept.
- No ads yet. Ad slots need a host that allows them and a privacy note.
