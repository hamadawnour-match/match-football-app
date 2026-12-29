'use strict';

// Mobile client. Everything it shows comes from /api/state, which is served
// from the server's cache - the football API key never reaches the browser.
//
// Two rules this file exists to keep:
//   1. A sleeping host must never reach the user as an error page. While the
//      app has no data it keeps the boot screen up and retries by itself.
//   2. Nothing may look live when it is not. Demo fixtures say so loudly, and
//      a feed that stopped refreshing says so too.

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
const bootEl = document.getElementById('boot');
const bootTitle = document.getElementById('bootTitle');
const bootNote = document.getElementById('bootNote');
const bootRetry = document.getElementById('bootRetry');
const demoNotice = document.getElementById('demoNotice');
const staleNotice = document.getElementById('staleNotice');

const demoNow = new URLSearchParams(location.search).get('demo_now');

// How long the boot screen stays quiet before it explains itself.
const BOOT_PATIENT_MS = 25000;
const BOOT_LONG_MS = 90000;
// A feed older than this is not presented as current any more.
const STALE_AFTER_S = 240;

let city = localStorage.getItem('match.city') || null;
let tab = 'today';
let last = null;
let clockOffsetMs = 0; // serverNow - clientNow
let citiesCache = null;
let tickTimer = null;
let bootStartedAt = null;
let bootTimer = null;
let retryTimer = null;
let attempts = 0;
let staleView = false;

function timeLabel(iso) {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: last?.city?.tz || 'Africa/Cairo',
  }).format(new Date(iso));
}

/* ---------------- boot screen ---------------- */

function startBoot() {
  if (bootStartedAt) return;
  bootStartedAt = Date.now();
  bootEl.hidden = false;
  scheduleBootText();
}

function scheduleBootText() {
  if (bootTimer) clearTimeout(bootTimer);
  if (!bootStartedAt || bootEl.hidden) return;
  const elapsed = Date.now() - bootStartedAt;
  const wait = elapsed < BOOT_PATIENT_MS ? BOOT_PATIENT_MS - elapsed : BOOT_LONG_MS - elapsed;
  bootTimer = setTimeout(() => {
    if (bootEl.hidden) return;
    const now = Date.now() - bootStartedAt;
    if (now >= BOOT_LONG_MS) {
      bootTitle.textContent = 'لسه بنحاول';
      bootNote.textContent = 'السيرفر مش راضي يصحى. بنجرب لوحدنا كل شوية — أو دوس «جرّب تاني».';
      bootRetry.hidden = false;
    } else if (now >= BOOT_PATIENT_MS) {
      bootTitle.textContent = 'بيجهز، ثانية';
      bootNote.textContent = 'الموقع بينام لما مفيش زوار، وأول فتحة بتاخد لحد دقيقة. بنحاول لوحدنا، استنى شوية.';
    }
    scheduleBootText();
  }, Math.max(1000, wait));
}

function endBoot() {
  bootStartedAt = null;
  attempts = 0;
  if (bootTimer) clearTimeout(bootTimer);
  bootTimer = null;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  bootEl.hidden = true;
  bootRetry.hidden = true;
}

function retryDelay() {
  // 1s, 2s, 3s, 4s, then every 5s: enough to catch a wake-up quickly without
  // hammering the instance while it boots.
  return Math.min(1000 * Math.max(1, attempts), 5000);
}

function retryLater(fixedDelay) {
  attempts += 1;
  startBoot();
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    load().catch(() => {});
  }, fixedDelay || retryDelay());
}

/* ---------------- data ---------------- */

async function load() {
  const params = new URLSearchParams();
  if (city) params.set('city', city);
  if (demoNow) params.set('demo_now', demoNow);

  let data;
  try {
    const res = await fetch('/api/state?' + params.toString(), { cache: 'no-store' });
    // A host that is still waking answers 502/503 with its own page; that is
    // "not ready yet", never something to show the user.
    if (!res.ok) throw new Error('http ' + res.status);
    data = await res.json();
  } catch (err) {
    if (last && last.ready) {
      // We already have a screen: leave it up, the freshness notice covers it.
      return;
    }
    retryLater();
    return;
  }

  if (!data.ready) {
    // Awake, but the first provider poll has not landed yet.
    if (!last || !last.ready) {
      retryLater(1500);
      return;
    }
  }

  last = data;
  city = data.city.key;
  localStorage.setItem('match.city', city);
  clockOffsetMs = new Date(data.now).getTime() - Date.now();
  render();
  renderNotices();
  updateBlackout();
  endBoot();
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
    // A feed we are not refreshing cannot claim to be live this second.
    if (staleView) {
      return `<div class="score">${scoreText(match)}</div><div class="status stale">متأخر</div>`;
    }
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
  const live = match.status === 'in_play' && !staleView ? ' live' : '';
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
  staleView = feedIsStale();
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

/* ---------------- honesty notices ---------------- */

function feedAgeSeconds() {
  const age = last?.freshness?.ageSeconds;
  return typeof age === 'number' ? age : null;
}

function feedIsStale() {
  if (!last || last.demo) return false;
  const status = last.provider?.status;
  const age = feedAgeSeconds();
  if (status && status !== 'ok' && status !== 'demo') return true;
  if (age != null && age > STALE_AFTER_S) return true;
  return false;
}

function renderNotices() {
  if (!last) return;

  // Demo fixtures: say it loudly, in the same place every time.
  if (last.demo) {
    demoNotice.hidden = false;
    demoNotice.innerHTML =
      '<b>أرقام تجريبية مش نتايج حقيقية.</b> الشاشة دي ماشية على مباريات محفوظة جوه التطبيق، مش على بيانات المباريات الحقيقية. متعتمدش على أي نتيجة فيها.';
  } else {
    demoNotice.hidden = true;
  }

  const stale = feedIsStale();
  staleView = stale;
  if (stale && !last.demo) {
    const updatedAt = last.freshness?.updatedAt || last.provider?.updatedAt;
    const when = updatedAt ? timeLabel(updatedAt) : null;
    staleNotice.hidden = false;
    staleNotice.innerHTML = `<b>النتايج مش بتتحدث دلوقتي.</b> ${
      when ? `آخر تحديث للسيرفر كان الساعة ${when}.` : ''
    } الأرقام اللي تحت آخر حاجة وصلتنا، وبنحاول نجيب الجديد.`;
  } else {
    staleNotice.hidden = true;
  }
}

function renderPrayerBox() {
  if (!last?.prayersToday?.length) {
    prayerBox.hidden = true;
    return;
  }
  prayerBox.hidden = false;
  const next = last.nextPrayer?.at;
  const rows = last.prayersToday
    .map((p) => `<div><span>${escapeHtml(p.label)}</span><b>${timeLabel(p.at)}</b></div>`)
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
    try {
      const res = await fetch('/api/cities');
      citiesCache = await res.json();
    } catch (err) {
      citiesCache = { groups: [] };
    }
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
bootRetry.addEventListener('click', () => {
  attempts = 0;
  bootRetry.hidden = true;
  load().catch(() => {});
});

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    tab = btn.dataset.tab;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('is-active', b === btn));
    render();
  });
});

/* ---------------- boot ---------------- */

startBoot();
startTicking();
load().catch(() => retryLater());

setInterval(() => {
  load().catch(() => {});
}, 20000);

// Keep the shell on the phone so a sleeping host never shows an error page.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
