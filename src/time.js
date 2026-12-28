'use strict';

// Timezone helpers. Every time we show or slice by a wall clock we go through
// Intl, so Egypt's DST switches never shift the match windows or prayer times.

function partsIn(date, tz) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const out = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  // en-GB renders midnight as 24
  if (out.hour === '24') out.hour = '00';
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour),
    minute: Number(out.minute),
    second: Number(out.second),
  };
}

function offsetMinutes(date, tz) {
  const p = partsIn(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

// Wall-clock time in `tz` -> real instant (UTC Date).
function zonedToUtc(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0);
  let offset = offsetMinutes(new Date(guess), tz);
  let utc = guess - offset * 60000;
  // Second pass fixes the hour around a DST boundary.
  const offset2 = offsetMinutes(new Date(utc), tz);
  if (offset2 !== offset) utc = guess - offset2 * 60000;
  return new Date(utc);
}

function startOfDay(date, tz) {
  const p = partsIn(date, tz);
  return zonedToUtc(p.year, p.month, p.day, 0, 0, tz);
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function dateKey(date, tz) {
  const p = partsIn(date, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function clock(date, tz, locale = 'ar-EG-u-nu-latn') {
  return new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

function longDate(date, tz, locale = 'ar-EG-u-nu-latn') {
  return new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(date);
}

module.exports = { partsIn, offsetMinutes, zonedToUtc, startOfDay, addDays, dateKey, clock, longDate };
