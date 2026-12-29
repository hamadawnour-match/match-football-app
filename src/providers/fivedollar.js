'use strict';

// Thin adapter over 5DollarFootballAPI.
// The rest of the app only ever sees the normalised shape produced here, so a
// different provider means writing one more file like this one - no UI changes.

const https = require('https');
const config = require('../config');

const META = {
  name: '5DollarFootballAPI',
  attribution: {
    // Required by their terms on the free tiers, for public products.
    text: 'Football data by 5DollarFootballAPI',
    url: 'https://5dollarfootballapi.com',
  },
};

// Arabic league names + flags. Unknown leagues fall through as-is.
const LEAGUES = {
  'England Premier League': { nameAr: 'الدوري الإنجليزي الممتاز', flag: 'eng', country: 'إنجلترا' },
  'Spain La Liga': { nameAr: 'الدوري الإسباني', flag: 'esp', country: 'إسبانيا' },
  'Italy Serie A': { nameAr: 'الدوري الإيطالي', flag: 'ita', country: 'إيطاليا' },
  'Germany Bundesliga I': { nameAr: 'الدوري الألماني', flag: 'ger', country: 'ألمانيا' },
  'Germany Bundesliga': { nameAr: 'الدوري الألماني', flag: 'ger', country: 'ألمانيا' },
  'France Ligue 1': { nameAr: 'الدوري الفرنسي', flag: 'fra', country: 'فرنسا' },
  'Egypt Division 1': { nameAr: 'الدوري المصري الممتاز', flag: 'egy', country: 'مصر' },
};

const rate = { limit: null, remaining: null, reset: null, calls: 0, lastError: null };

// The vendor occasionally returns the same fixture twice: different ids, the
// teams swapped, kickoffs a few seconds apart. Two rows for one match reads as
// two matches on screen, so they are collapsed here, before anything else sees
// them.
const DEDUPE_WINDOW_S = 180; // "a couple of minutes" between the two kickoffs
const MERGE_FIELDS = ['status', 'statusReason', 'minute', 'scoreHome', 'scoreAway', 'halfHome', 'halfAway'];

function nameKey(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\u2019'`.,]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function teamSet(m) {
  return [nameKey(m.home), nameKey(m.away)].sort().join('|');
}

// A provider-side marker, if the vendor ever sends one. Unknown fields are
// ignored; the fallback is the earlier kickoff.
function markedCanonical(row) {
  if (!row || typeof row !== 'object') return false;
  if (row.canonical === true || row.is_canonical === true) return true;
  if (row.primary === true || row.is_primary === true) return true;
  if (row.duplicate === true || row.duplicate_of != null) return false;
  return false;
}

function isMarkedDuplicate(row) {
  return Boolean(row && (row.duplicate === true || row.duplicate_of != null));
}

// Same fixture when it is the same league and the same two teams in either
// order, with kickoffs close together. Teams that differ in more than order
// are never merged.
function sameFixture(a, b) {
  if (a.league.id !== b.league.id) return false;
  if (teamSet(a) !== teamSet(b)) return false;
  return Math.abs(a.kickoffTs - b.kickoffTs) <= DEDUPE_WINDOW_S;
}

function dedupeFixtures(rows) {
  const kept = [];
  for (const row of rows) {
    if (isMarkedDuplicate(row)) continue;
    const idx = kept.findIndex((k) => sameFixture(k, row));
    if (idx === -1) {
      kept.push({ ...row });
      continue;
    }
    const a = kept[idx];
    // Keep the row the provider marks canonical; otherwise the earlier kickoff.
    let keep = a;
    let drop = row;
    const ca = a.canonical === true;
    const cr = row.canonical === true;
    if (cr && !ca) {
      keep = row;
      drop = a;
    } else if (!cr && !ca && row.kickoffTs < a.kickoffTs) {
      keep = row;
      drop = a;
    }
    // The row we keep supplies the fixture; the row we drop may still know
    // more about the match itself (it kicked off, it has a score).
    const merged = { ...keep };
    const started = (m) => m.status === 'in_play' || m.status === 'finished';
    const minuteOf = (m) => (typeof m.minute === 'number' ? m.minute : -1);
    if (started(drop) && (!started(merged) || minuteOf(drop) > minuteOf(merged))) {
      for (const field of MERGE_FIELDS) merged[field] = drop[field];
    } else {
      for (const field of MERGE_FIELDS) {
        if (merged[field] == null && drop[field] != null) merged[field] = drop[field];
      }
    }
    kept[idx] = merged;
  }
  // the marker is internal bookkeeping; keep it out of the served payload
  return kept.map(({ canonical, ...rest }) => rest);
}

function httpJson(url, { timeoutMs = 12000, tries = 2 } = {}) {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const run = () => {
      attempt += 1;
      const req = https.get(
        url,
        {
          headers: {
            Authorization: `Bearer ${config.footballApiKey}`,
            Accept: 'application/json',
            'User-Agent': 'match-football-app/0.1',
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8');
            if (res.headers['x-ratelimit-remaining'] != null) {
              rate.limit = Number(res.headers['x-ratelimit-limit']);
              rate.remaining = Number(res.headers['x-ratelimit-remaining']);
              rate.reset = Number(res.headers['x-ratelimit-reset']);
            }
            rate.calls += 1;
            if (res.statusCode === 200) {
              try {
                resolve(JSON.parse(body));
              } catch (err) {
                reject(new Error(`bad json from provider: ${err.message}`));
              }
              return;
            }
            const retryAfter = Number(res.headers['retry-after'] || 0);
            const retriable = res.statusCode === 429 || res.statusCode >= 500;
            if (retriable && attempt < tries) {
              const waitMs = retryAfter ? retryAfter * 1000 : 1500 * attempt;
              setTimeout(run, waitMs);
              return;
            }
            reject(new Error(`provider HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
          });
        }
      );
      req.setTimeout(timeoutMs, () => req.destroy(new Error('provider timeout')));
      req.on('error', (err) => {
        if (attempt < tries) {
          setTimeout(run, 1200 * attempt);
          return;
        }
        reject(err);
      });
    };
    run();
  });
}

function minuteOf(row) {
  const code = row.status_code;
  if (code == null) return null;
  if (code === 'half') return 'استراحة';
  if (code === 'full') return null;
  const n = Number(code);
  return Number.isFinite(n) ? n : null;
}

function normalise(row) {
  const leagueName = row.league?.name || 'ماتش';
  const league = LEAGUES[leagueName] || {};
  return {
    id: String(row.id),
    league: {
      id: String(row.league?.id ?? ''),
      name: leagueName,
      nameAr: league.nameAr || leagueName,
      flag: league.flag || '',
      country: league.country || '',
    },
    home: row.teams?.home?.name || '',
    away: row.teams?.away?.name || '',
    kickoffTs: Number(row.kickoff_ts || Math.floor(new Date(row.kickoff_utc).getTime() / 1000)),
    status: row.status, // scheduled | in_play | finished | unknown
    statusReason: row.status_reason || null,
    minute: minuteOf(row),
    scoreHome: row.goals?.home ?? null,
    scoreAway: row.goals?.away ?? null,
    halfHome: row.goals?.half_home ?? null,
    halfAway: row.goals?.half_away ?? null,
    canonical: markedCanonical(row),
  };
}

async function fetchLive() {
  const url = `${config.footballApiBase}/fixtures?status=live&per_page=500`;
  const json = await httpJson(url);
  if (!json.success) throw new Error('provider returned success:0');
  return dedupeFixtures((json.data || []).map(normalise));
}

// A window of at most 24h, in unix seconds.
async function fetchWindow(startTs, endTs) {
  const out = [];
  let page = 1;
  for (;;) {
    const url = `${config.footballApiBase}/fixtures?start_time=${startTs}&end_time=${endTs}&per_page=100&page=${page}`;
    const json = await httpJson(url);
    if (!json.success) throw new Error('provider returned success:0');
    out.push(...(json.data || []).map(normalise));
    if (!json.pagination?.has_more || page >= 3) break;
    page += 1;
  }
  return dedupeFixtures(out);
}

module.exports = { meta: META, fetchLive, fetchWindow, normalise, dedupeFixtures, rate };
