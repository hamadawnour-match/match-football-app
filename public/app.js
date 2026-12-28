'use strict';

// Mobile client. Everything it shows comes from /api/state, which is served
// from the server's cache - the football API key never reaches the browser.

const feed = document.getElementById('feed');
const todayLabel = document.getElementById('todayLabel');
const cityNameEl = document.getElementById('cityName');
const cityBtn = document.getElementById('cityBtn');
const sheet = document.getElementById('sheet');
const sheetBackdrop = document.getElementById('sheetBackdrop');
const sheetClose = document.getElementById('sheetClose');
const cityList = document.getElementById('cityList');
const prayerBox = document.getElementById('prayerBox');
const blackoutEl = document.getElementById('blackout');
const boPrayer = document.getElementById('boPrayer');
const boTimer = document.getElementById('boTimer');
const boBack = document.getElementById('boBack');
const boMinutes = document.getElementById('boMinutes');

const demoNow = new URLSearchParams(location.search).get('demo_now');
const CLOCK = { 'ar-EG-u-nu-latn': true };

let city = localStorage.getItem('match.city') || null;
let tab = 'today';
let last = null;
let clockOffsetMs = 0; // serverNow - clientNow
let citiesCache = null;
let tickTimer = null;

function timeLabel(iso) {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: last?.city?.tz || 'Africa/Cairo',
  }).format(new Date(iso));
}

async function load() {
  const params = new URLSearchParams();
  if (city) params.set('city', city);
  if (demoNow) params.set('demo_now', demoNow);
  const res = await fetch('/api/state?' + params.toString(), { cache: 'no-store' });
  if (!res.ok) throw new Error('state failed: ' + res.status);
  const data = await res.json();

  // Cold start (free hosting sleeps): the cache is still filling up. Show the
  // loading state and check again shortly instead of a false "no matches".
  if (!data.ready) {
    last = data;
    if (!feed.querySelector('.skeleton')) {
      feed.innerHTML = '<div class="skeleton-wrap"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>';
    }
    setTimeout(() => load().catch(() => {}), 1500);
    return;
  }

  last = data;
  city = data.city.key;
  localStorage.setItem('match.city', city);
  clockOffsetMs = new Date(data.now).getTime() - Date.now();
  render();
  updateBlackout();
}

/* ---------------- rendering ---------------- */

// Simple inline flags for the leagues we cover (no emoji font needed).
const FLAGS = {
  eng: '<rect width="24" height="16" fill="#fff"/><rect x="10" width="4" height="16" fill="#c8102e"/><rect y="6" width="24" height="4" fill="#c8102e"/>',
  esp: '<rect width="24" height="16" fill="#c8102e"/><rect y="4" width="24" height="8" fill="#ffc400"/>',
  ita: '<rect width="8" height="16" fill="#008c45"/><rect x="8" width="8" height="16" fill="#f4f5f0"/><rect x="16" width="8" height="16" fill="#cd212a"/>',
  ger: '<rect width="24" height="16" fill="#000"/><rect y="5.33" width="24" height="5.34" fill="#dd0000"/><rect y="10.67" width="24" height="5.33" fill="#ffce00"/>',
  fra: '<rect width="8" height="16" fill="#0055a4"/><rect x="8" width="8" height="16" fill="#f4f5f0"/><rect x="16" width="8" height="16" fill="#ef4135"/>',
  egy: '<rect width="24" height="16" fill="#ce1126"/><rect y="5.33" width="24" height="5.34" fill="#fff"/><rect y="10.67" width="24" height="5.33" fill="#000"/>',
};

function flagSvg(code) {
  const inner = FLAGS[code];
  if (!inner) return '<span class="flag flag-empty" aria-hidden="true"></span>';
  return `<span class="flag" aria-hidden="true"><svg viewBox="0 0 24 16" preserveAspectRatio="none">${inner}</svg></span>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function statusCell(match) {
  if (match.status === 'in_play') {
    const label =
      match.minute === 'استراحة' ? 'استراحة' : match.minute != null ? `<span dir="ltr">${match.minute}&#39;</span>` : 'جارية';
    return `<div class="score">${scoreText(match)}</div><div class="status live"><span class="pulse"></span>${label}</div>`;
  }
  if (match.status === 'finished') {
    return `<div class="score">${scoreText(match)}</div><div class="status">انتهت</div>`;
  }
  if (match.status === 'unknown') {
    return `<div class="score">${scoreText(match)}</div><div class="status">لسه مش معروف</div>`;
  }
  return `<div class="score kickoff">${escapeHtml(match.kickoffLabel || '—')}</div><div class="status">${tab === 'yesterday' ? 'ملعبتش' : 'لسه'}</div>`;
}

function scoreText(match) {
  if (match.scoreHome == null || match.scoreAway == null) return '<span class="num">-</span>';
  return `<span class="num">${match.scoreHome}</span><span class="dash">-</span><span class="num">${match.scoreAway}</span>`;
}

function matchRow(match) {
  const live = match.status === 'in_play' ? ' live' : '';
  return `
    <li class="match${live}">
      <div class="side home"><span class="team-name">${escapeHtml(match.home)}</span></div>
      <div class="center">${statusCell(match)}</div>
      <div class="side away"><span class="team-name">${escapeHtml(match.away)}</span></div>
    </li>`;
}

function leagueBlock(group) {
  const n = group.matches.length;
  const countLabel = n === 1 ? 'ماتش واحد' : n === 2 ? 'ماتشين' : `${n} ماتشات`;
  return `
    <section class="league">
      <header class="league-head">
        ${flagSvg(group.league.flag)}
        <h3>${escapeHtml(group.league.nameAr || group.league.name)}</h3>
        <span class="count">${countLabel}</span>
      </header>
      <ul class="matches">${group.matches.map(matchRow).join('')}</ul>
    </section>`;
}

function emptyBlock(which) {
  const icon =
    which === 'today'
      ? '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M8 3.5v3M16 3.5v3M3.5 10.5h17"/></svg>'
      : '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
  return `
    <div class="empty">
      <span class="icon">${icon}</span>
      <h3>${which === 'today' ? 'مفيش ماتشات النهاردة' : 'مفيش نتايج امبارح'}</h3>
      <p>${
        which === 'today'
          ? 'الدوريات اللي عندنا مش بيلعب فيها النهاردة. بص على تبويب «امبارح» تشوف نتايج إمبارح.'
          : 'مفيش ماتشات كانت إمبارح في الدوريات اللي بنغطيها.'
      }</p>
    </div>`;
}

function render() {
  if (!last) return;
  const view = last[tab];
  todayLabel.textContent = last[tab].dateLabel;
  cityNameEl.textContent = last.city.name;

  if (!view.groups.length) {
    feed.innerHTML = emptyBlock(tab);
  } else {
    feed.innerHTML = view.groups.map(leagueBlock).join('');
  }

  renderPrayerBox();
}

function renderPrayerBox() {
  if (!last?.prayersToday?.length) {
    prayerBox.hidden = true;
    return;
  }
  prayerBox.hidden = false;
  const next = last.nextPrayer?.at;
  const rows = last.prayersToday
    .map(
      (p) => `<div><span>${escapeHtml(p.label)}</span><b>${timeLabel(p.at)}</b></div>`
    )
    .join('');
  prayerBox.innerHTML = `
    <h4>مواعيد الصلاة النهاردة — ${escapeHtml(last.city.name)}</h4>
    <div class="prayer-rows">${rows}</div>
    ${next ? `<div class="prayer-next">الصلاة الجاية: ${escapeHtml(last.nextPrayer.label)} الساعة ${timeLabel(next)}</div>` : ''}`;
}

/* ---------------- blackout ---------------- */

function serverNow() {
  return Date.now() + clockOffsetMs;
}

function updateBlackout() {
  if (!last) return;
  const ends = last.blackout?.endsAt ? new Date(last.blackout.endsAt).getTime() : null;
  const active = last.blackout?.active && ends && ends > serverNow();

  if (!active) {
    blackoutEl.hidden = true;
    document.body.style.overflow = '';
    return;
  }

  blackoutEl.hidden = false;
  document.body.style.overflow = 'hidden';
  boPrayer.textContent = last.blackout.prayer ? `وقت صلاة ${last.blackout.prayer.label}` : 'وقت الصلاة';
  boBack.textContent = timeLabel(last.blackout.endsAt);
  if (last.blackout.minutes) boMinutes.textContent = String(last.blackout.minutes);

  const left = Math.max(0, ends - serverNow());
  const total = Math.floor(left / 1000);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  boTimer.textContent = `${mm}:${ss}`;
}

function startTicking() {
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = setInterval(() => {
    updateBlackout();
    const ends = last?.blackout?.endsAt ? new Date(last.blackout.endsAt).getTime() : 0;
    if (last?.blackout?.active && ends && ends <= serverNow()) {
      // prayer window just closed: pull fresh scores straight away
      load().catch(() => {});
    }
  }, 1000);
}

/* ---------------- city sheet ---------------- */

async function openSheet() {
  sheet.hidden = false;
  sheetBackdrop.hidden = false;
  document.body.style.overflow = 'hidden';
  if (!citiesCache) {
    const res = await fetch('/api/cities');
    citiesCache = await res.json();
  }
  renderCities();
  renderPrayerBox();
}

function closeSheet() {
  sheet.hidden = true;
  sheetBackdrop.hidden = true;
  if (blackoutEl.hidden) document.body.style.overflow = '';
}

function renderCities() {
  const groups = citiesCache?.groups || [];
  cityList.innerHTML = groups
    .map(
      (g) => `
      <div class="city-group">
        <h4>${escapeHtml(g.country)}</h4>
        <div class="city-grid">
          ${g.cities
            .map(
              (c) =>
                `<button class="city-option${c.key === city ? ' is-active' : ''}" data-city="${c.key}" type="button">${escapeHtml(
                  c.name
                )}</button>`
            )
            .join('')}
        </div>
      </div>`
    )
    .join('');
}

cityList.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-city]');
  if (!btn) return;
  city = btn.dataset.city;
  localStorage.setItem('match.city', city);
  closeSheet();
  feed.innerHTML = '<div class="skeleton-wrap"><div class="skeleton"></div></div>';
  await load();
});

cityBtn.addEventListener('click', openSheet);
sheetClose.addEventListener('click', closeSheet);
sheetBackdrop.addEventListener('click', closeSheet);

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    tab = btn.dataset.tab;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('is-active', b === btn));
    render();
  });
});

/* ---------------- boot ---------------- */

load().then(startTicking).catch((err) => {
  feed.innerHTML = `
    <div class="empty">
      <h3>مش قادرين نجيب النتايج دلوقتي</h3>
      <p>${escapeHtml(err.message)}<br/>جرّب تحديث الصفحة بعد شوية.</p>
    </div>`;
});

setInterval(() => {
  load().catch(() => {});
}, 20000);
