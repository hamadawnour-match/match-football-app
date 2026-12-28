'use strict';

const fs = require('fs');
const path = require('path');

// Tiny .env reader so the project needs no dependencies at all.
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(path.join(__dirname, '..', '.env'));

module.exports = {
  port: Number(process.env.PORT || 3000),

  // --- football data provider (swap this file's provider to change vendors) ---
  provider: process.env.PROVIDER || 'fivedollar',
  footballApiKey: process.env.FOOTBALL_API_KEY || '',
  footballApiBase: process.env.FOOTBALL_API_BASE || 'https://api.5dollarfootballapi.com/v1',

  // Polling. One live call returns every in-play match, so the rate stays low.
  livePollMs: 75 * 1000,
  liveJitterMs: 8 * 1000, // +/- spread so we never sit on an exact beat
  todayPollMs: 5 * 60 * 1000,
  yesterdayPollMs: 30 * 60 * 1000,

  // --- prayer times ---
  aladhanBase: 'https://api.aladhan.com/v1',
  blackoutMinutes: 15,
  defaultCity: 'cairo-eg',

  // Display timezone for kickoff times and "today"/"yesterday" boundaries.
  displayTz: 'Africa/Cairo',

  // DEMO=1 serves bundled fixtures and honours ?demo_now=... (screenshots only).
  demo: process.env.DEMO === '1',
};
