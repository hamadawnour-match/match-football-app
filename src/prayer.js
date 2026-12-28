'use strict';

// Prayer times from Aladhan (free, no key). One call per city per month is
// cached on disk, so page loads and countdown ticks never touch the network.

const https = require('https');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const time = require('./time');

const CITIES = require('../data/cities.json');
const CACHE_FILE = path.join(__dirname, '..', 'data', 'prayer-cache.json');

const PRAYERS = [
  { key: 'Fajr', label: 'الفجر' },
  { key: 'Dhuhr', label: 'الظهر' },
  { key: 'Asr', label: 'العصر' },
  { key: 'Maghrib', label: 'المغرب' },
  { key: 'Isha', label: 'العشاء' },
];

const INDEX = new Map();
for (const group of CITIES) {
  for (const city of group.cities) {
    INDEX.set(city.key, {
      ...city,
      country: group.country,
      countryEn: group.countryEn,
      tz: group.tz,
      method: group.method,
    });
  }
}

let cache = loadCache();
let cacheDirty = false;

function loadCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveCache() {
  if (!cacheDirty) return;
  cacheDirty = false;
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2));
  } catch (err) {
    console.error('[prayer] could not write cache:', err.message);
  }
}

function httpJson(url, tries = 2) {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const run = () => {
      attempt += 1;
      const req = https.get(url, { headers: { Accept: 'application/json', 'User-Agent': 'match-football-app/0.1' } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode !== 200) {
            if (attempt < tries) return setTimeout(run, 1200 * attempt);
            return reject(new Error(`aladhan HTTP ${res.statusCode}`));
          }
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      });
      req.setTimeout(12000, () => req.destroy(new Error('aladhan timeout')));
      req.on('error', (err) => {
        if (attempt < tries) return setTimeout(run, 1200 * attempt);
        reject(err);
      });
    };
    run();
  });
}

function cleanTime(raw) {
  // "05:17 (EET)" -> "05:17"
  return String(raw || '').trim().split(' ')[0];
}

async function loadMonth(cityKey, year, month) {
  const city = INDEX.get(cityKey);
  if (!city) throw new Error(`unknown city ${cityKey}`);
  const key = `${cityKey}:${year}-${String(month).padStart(2, '0')}`;
  if (cache[key]) return cache[key];

  const url = `${config.aladhanBase}/calendarByCity/${year}/${month}?city=${encodeURIComponent(city.en)}&country=${encodeURIComponent(city.countryEn)}&method=${city.method}`;
  const json = await httpJson(url);
  if (json.code !== 200 || !Array.isArray(json.data)) throw new Error('aladhan bad response');

  const days = {};
  for (const row of json.data) {
    const [dd, mm, yyyy] = row.date.gregorian.date.split('-');
    const dayKey = `${yyyy}-${mm}-${dd}`;
    const entry = {};
    for (const p of PRAYERS) entry[p.key] = cleanTime(row.timings[p.key]);
    days[dayKey] = entry;
  }
  cache[key] = { fetchedAt: new Date().toISOString(), method: city.method, days };
  cacheDirty = true;
  saveCache();
  return cache[key];
}

async function timesFor(cityKey, date) {
  const city = INDEX.get(cityKey);
  const p = time.partsIn(date, city.tz);
  let month = await loadMonth(cityKey, p.year, p.month);
  const dayKey = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  if (!month.days[dayKey]) {
    // last day of a month we already hold: grab the next month too
    const nextYear = p.month === 12 ? p.year + 1 : p.year;
    const nextMonth = p.month === 12 ? 1 : p.month + 1;
    month = await loadMonth(cityKey, nextYear, nextMonth);
  }
  const row = month.days[dayKey];
  if (!row) return null;
  const out = {};
  for (const pr of PRAYERS) {
    const [hh, mi] = row[pr.key].split(':').map(Number);
    out[pr.key] = { label: pr.label, at: time.zonedToUtc(p.year, p.month, p.day, hh, mi, city.tz) };
  }
  return out;
}

// What the app needs on every request: is the blackout on, when does it end,
// and what is the next prayer.
async function state(cityKey, now) {
  const city = INDEX.get(cityKey) || INDEX.get(config.defaultCity);
  const today = await timesFor(city.key, now);
  if (!today) return { city: publicCity(city), active: false, endsAt: null, next: null, today: [] };

  const list = PRAYERS.map((p) => ({ key: p.key, label: p.label, at: today[p.key].at }));

  let active = null;
  for (const p of list) {
    const start = p.at.getTime();
    const end = start + config.blackoutMinutes * 60000;
    if (now.getTime() >= start && now.getTime() < end) active = { prayer: p, start, end };
  }

  let next = list.find((p) => p.at.getTime() > now.getTime()) || null;
  if (!next) {
    const tomorrow = new Date(now.getTime() + 86400000);
    const t = await timesFor(city.key, tomorrow);
    if (t) next = { key: 'Fajr', label: 'الفجر', at: t.Fajr.at };
  }

  return {
    city: publicCity(city),
    active: Boolean(active),
    prayer: active ? { key: active.prayer.key, label: active.prayer.label, at: new Date(active.start).toISOString() } : null,
    endsAt: active ? new Date(active.end).toISOString() : null,
    next: next ? { key: next.key, label: next.label, at: next.at.toISOString() } : null,
    today: list.map((p) => ({ key: p.key, label: p.label, at: p.at.toISOString() })),
    method: { id: city.method, note: 'طريقة الحساب حسب الدولة' },
  };
}

function publicCity(city) {
  return { key: city.key, name: city.name, country: city.country, tz: city.tz, method: city.method };
}

function listCities() {
  return CITIES.map((g) => ({
    country: g.country,
    countryEn: g.countryEn,
    cities: g.cities.map((c) => ({ key: c.key, name: c.name })),
  }));
}

function getCity(cityKey) {
  return INDEX.get(cityKey) || null;
}

module.exports = { state, timesFor, listCities, getCity, PRAYERS, INDEX };
