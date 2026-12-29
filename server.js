'use strict';

// Server: keeps a warm cache of live scores in the background and serves the
// mobile web app from it. The API key never leaves this process.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const config = require('./src/config');
const provider = require('./src/providers/fivedollar');
const prayer = require('./src/prayer');
const time = require('./src/time');

const PUBLIC_DIR = path.join(__dirname, 'public');
const DEMO_FILE = path.join(__dirname, 'demo', 'demo-data.json');

const state = {
  live: [],
  today: [],
  yesterday: [],
  liveUpdatedAt: null,
  todayUpdatedAt: null,
  yesterdayUpdatedAt: null,
  status: 'starting',
  lastError: null,
};

/* ------------------------------------------------------------------ */
/* background polling                                                  */
/* ------------------------------------------------------------------ */

function jitter(base, spread) {
  return Math.round(base + (Math.random() * 2 - 1) * spread);
}

function markOk() {
  state.status = 'ok';
  state.lastError = null;
}

function markFail(err) {
  state.status = 'error';
  state.lastError = err.message;
  console.error('[poll]', err.message);
}

async function pollLive() {
  try {
    const rows = await provider.fetchLive();
    state.live = rows;
    state.liveUpdatedAt = new Date().toISOString();
    markOk();
  } catch (err) {
    markFail(err);
  } finally {
    setTimeout(pollLive, jitter(config.livePollMs, config.liveJitterMs));
  }
}

function dayWindow(offsetDays) {
  const start = time.addDays(time.startOfDay(new Date(), config.displayTz), offsetDays);
  return [Math.floor(start.getTime() / 1000), Math.floor(start.getTime() / 1000) + 86400];
}

async function pollToday() {
  try {
    const [start, end] = dayWindow(0);
    state.today = await provider.fetchWindow(start, end);
    state.todayUpdatedAt = new Date().toISOString();
    markOk();
  } catch (err) {
    markFail(err);
  } finally {
    setTimeout(pollToday, config.todayPollMs);
  }
}

async function pollYesterday() {
  try {
    const [start, end] = dayWindow(-1);
    // Only the previous day is ever fetched: older results are not kept.
    state.yesterday = await provider.fetchWindow(start, end);
    state.yesterdayUpdatedAt = new Date().toISOString();
    markOk();
  } catch (err) {
    markFail(err);
  } finally {
    setTimeout(pollYesterday, config.yesterdayPollMs);
  }
}

function startPolling() {
  pollLive();
  pollToday();
  pollYesterday();
  // keep today's list fresh just after local midnight too
  setInterval(() => {
    pollToday();
    pollYesterday();
  }, 6 * 60 * 60 * 1000);
}

/* ------------------------------------------------------------------ */
/* demo mode (screenshots only)                                        */
/* ------------------------------------------------------------------ */

function demoData() {
  const raw = JSON.parse(fs.readFileSync(DEMO_FILE, 'utf8'));
  const now = raw.now ? new Date(raw.now) : new Date();
  return { today: raw.today || [], yesterday: raw.yesterday || [], live: raw.live || [], now };
}

/* ------------------------------------------------------------------ */
/* shaping                                                             */
/* ------------------------------------------------------------------ */

function mergeLive(today, live) {
  const byId = new Map(today.map((m) => [m.id, { ...m }]));
  for (const l of live) {
    const cur = byId.get(l.id);
    if (cur) {
      Object.assign(cur, {
        status: l.status,
        statusReason: l.statusReason,
        minute: l.minute,
        scoreHome: l.scoreHome,
        scoreAway: l.scoreAway,
        halfHome: l.halfHome,
        halfAway: l.halfAway,
      });
    } else {
      byId.set(l.id, { ...l });
    }
  }
  return [...byId.values()];
}

function groupByLeague(matches) {
  const map = new Map();
  for (const m of matches) {
    const key = m.league.name;
    if (!map.has(key)) map.set(key, { league: m.league, matches: [] });
    map.get(key).matches.push(m);
  }
  const groups = [...map.values()];
  for (const g of groups) g.matches.sort((a, b) => a.kickoffTs - b.kickoffTs);
  groups.sort((a, b) => {
    const liveA = a.matches.some((m) => m.status === 'in_play') ? 0 : 1;
    const liveB = b.matches.some((m) => m.status === 'in_play') ? 0 : 1;
    if (liveA !== liveB) return liveA - liveB;
    return Math.min(...a.matches.map((m) => m.kickoffTs)) - Math.min(...b.matches.map((m) => m.kickoffTs));
  });
  return groups;
}

function hideScores(matches) {
  return matches.map((m) => ({
    ...m,
    scoreHome: null,
    scoreAway: null,
    minute: null,
    hidden: true,
  }));
}

function decorate(matches) {
  return matches.map((m) => ({
    ...m,
    kickoffLabel: time.clock(new Date(m.kickoffTs * 1000), config.displayTz),
  }));
}

/* ------------------------------------------------------------------ */
/* http                                                                */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function sendJson(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, {
    ...CORS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    const headers = {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    };
    if (rel === '/sw.js') headers['Service-Worker-Allowed'] = '/';
    res.writeHead(200, headers);
    res.end(buf);
  });
}

async function buildState(query) {
  const cityKey = query.get('city') || config.defaultCity;
  const demoNow = config.demo ? query.get('demo_now') : null;

  let now = new Date();
  let today = state.today;
  let yesterday = state.yesterday;
  let live = state.live;
  let updatedAt = state.todayUpdatedAt;

  if (config.demo) {
    const demo = demoData();
    now = demoNow ? new Date(demoNow) : demo.now;
    today = demo.today;
    yesterday = demo.yesterday;
    live = demo.live;
    updatedAt = new Date().toISOString();
  }

  const blackout = await prayer.state(cityKey, now);
  // merging live rows in can reintroduce a duplicate the provider sent twice
  const mergedToday = provider.dedupeFixtures(mergeLive(today, live));
  const visibleToday = blackout.active ? hideScores(mergedToday) : mergedToday;
  const visibleYesterday = blackout.active ? hideScores(yesterday) : yesterday;

  // How old the numbers on screen are, so the client can say plainly that a
  // feed stopped refreshing instead of passing it off as live.
  const ageSeconds = config.demo
    ? 0
    : state.todayUpdatedAt
    ? Math.max(0, Math.round((Date.now() - new Date(state.todayUpdatedAt).getTime()) / 1000))
    : null;

  return {
    now: now.toISOString(),
    demo: config.demo,
    // false right after a cold start until the first poll lands
    ready: config.demo ? true : Boolean(state.todayUpdatedAt),
    freshness: {
      ageSeconds,
      status: config.demo ? 'demo' : state.status,
      lastError: config.demo ? null : state.lastError,
      updatedAt: config.demo ? now.toISOString() : state.todayUpdatedAt,
      liveUpdatedAt: config.demo ? now.toISOString() : state.liveUpdatedAt,
    },
    city: blackout.city,
    blackout: {
      active: blackout.active,
      prayer: blackout.prayer,
      endsAt: blackout.endsAt,
      minutes: config.blackoutMinutes,
    },
    nextPrayer: blackout.next,
    prayersToday: blackout.today,
    today: {
      groups: groupByLeague(decorate(visibleToday)),
      count: visibleToday.length,
      dateLabel: time.longDate(now, config.displayTz),
    },
    yesterday: {
      groups: groupByLeague(decorate(visibleYesterday)),
      count: visibleYesterday.length,
      dateLabel: time.longDate(new Date(now.getTime() - 86400000), config.displayTz),
    },
    provider: {
      name: provider.meta.name,
      attribution: provider.meta.attribution,
      status: config.demo ? 'demo' : state.status,
      lastError: state.lastError,
      updatedAt,
      rate: provider.rate,
      pollSeconds: Math.round(config.livePollMs / 1000),
    },
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS).end();
      return;
    }

    if (url.pathname === '/api/cities') {
      return sendJson(res, 200, { groups: prayer.listCities(), default: config.defaultCity });
    }

    if (url.pathname === '/api/state') {
      const body = await buildState(url.searchParams);
      return sendJson(res, 200, body);
    }

    if (url.pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        demo: config.demo,
        provider: state.status,
        liveCount: state.live.length,
        liveUpdatedAt: state.liveUpdatedAt,
        todayUpdatedAt: state.todayUpdatedAt,
        yesterdayUpdatedAt: state.yesterdayUpdatedAt,
        calls: provider.rate.calls,
        remaining: provider.rate.remaining,
      });
    }

    return serveStatic(res, url.pathname);
  } catch (err) {
    console.error('[http]', err.message);
    return sendJson(res, 500, { error: err.message });
  }
});

server.listen(config.port, () => {
  console.log(`match app on http://localhost:${config.port} (demo=${config.demo})`);
  if (!config.demo) {
    if (!config.footballApiKey) console.warn('FOOTBALL_API_KEY is empty - set it in .env');
    startPolling();
  }
});
