// Rewards: the daily bonus and the level gifts, in a room of their own.
// It opens on two tiles, one for each, saying whether it is ready; a tile
// opens that reward's own page, with a way back. Nothing is collected from
// anywhere else, and nothing pops up on its own: the Rewards button in the
// lobby carries a badge while something is waiting.

import { esc } from '../uiHelpers.js';
import * as S from '../session.js';
import * as P from '../progress.js';
import { collectReward } from '../celebrate.js';

const fmt = (n) => Math.round(n || 0).toLocaleString();
const short = (n) => n >= 1e6 ? `${+(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : fmt(n);

const ICON = {
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="M8 13.5h2M14 13.5h2M8 16.5h2"/></svg>',
  gift: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="9" width="17" height="11.5" rx="1.5"/><path d="M2.5 9h19V6.5h-19zM12 6.5v14M12 6.5C10 3 6.5 3.2 6.8 5.4 7 6.6 10 6.5 12 6.5zm0 0c2-3.5 5.5-3.3 5.2-1.1-.2 1.2-3.2 1.1-5.2 1.1z"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
};

/** How many rewards are waiting: what the lobby's badge shows. */
export function rewardsWaiting() {
  if (!P.prog.loaded) return 0;
  return (P.bonusState().ready ? 1 : 0) + P.giftsWaiting();
}

let st = null;   // { page: 'hub' | 'daily' | 'gifts', busy, note, shown }

export function openRewards(page = 'hub') {
  st = { page, busy: false, note: '', shown: S.session.chips || 0 };
  draw();
}
export function closeRewards() {
  st = null;
  const el = document.getElementById('rwOverlay');
  if (el) el.remove();
}
export function isRewardsOpen() { return !!st; }

function until(t) {
  const ms = Math.max(0, t - Date.now()), h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
  return h ? `${h}h ${m}m` : `${m}m`;
}

function balanceHtml() {
  return `<span class="rw-balance" id="rwBalance"><span class="chip-dot"></span><span id="rwBalanceNum">${fmt(st.shown)}</span></span>`;
}

function header(title) {
  const back = st.page !== 'hub' ? `<button class="rw-back" data-rw="hub" aria-label="Back to rewards">${ICON.back}</button>` : '';
  return `
    <header class="pf-titlebar rw-titlebar">
      ${back}<span class="pf-rule"></span><h2>${title}</h2><span class="pf-rule"></span>
      <button class="pf-close" data-rw="close" aria-label="Close">${ICON.close}</button>
    </header>`;
}

function hubHtml() {
  const b = P.bonusState();
  const g = P.giftsWaiting();
  const tile = (id, icon, kicker, title, status, ready) => `
    <button class="rw-tile ${ready ? 'ready' : ''}" data-rw="${id}">
      <span class="rw-tile-icon">${icon}</span>
      <span class="rw-tile-text">
        <span class="rw-kicker">${kicker}</span>
        <span class="rw-tile-title">${title}</span>
        <span class="rw-tile-status">${status}</span>
      </span>
      ${ready ? '<span class="rw-ready">Ready</span>' : ''}
      <span class="rw-chevron">${ICON.chevron}</span>
    </button>`;
  return `
    ${header('Rewards')}
    <div class="rw-sub">${balanceHtml()}</div>
    <div class="rw-tiles">
      ${tile('daily', ICON.calendar, 'Every day', 'Daily Bonus',
        b.ready ? `Day ${b.day} of 7 · ${short(b.amount)} chips` : `Next bonus in ${until(b.nextAt)}`, b.ready)}
      ${tile('gifts', ICON.gift, 'Every level', 'Level Gifts',
        g ? `${g} ${g === 1 ? 'gift' : 'gifts'} to open · ${short(P.allGiftsTotal())} chips` : `Next gift at level ${P.prog.giftsClaimed + 2}`, g > 0)}
    </div>`;
}

function dailyHtml() {
  const b = P.bonusState();
  const days = P.BONUS.map((amt, i) => {
    const d = i + 1;
    const done = d < b.day || (!b.ready && d === b.day);
    const cls = done ? 'done' : d === b.day && b.ready ? 'today' : '';
    return `<div class="bn-day ${cls}"><span class="bn-label">Day ${d}</span><span class="bn-amt">${short(amt)}</span>${done ? '<span class="bn-tick">&#10003;</span>' : ''}</div>`;
  }).join('');
  return `
    ${header('Daily Bonus')}
    <div class="rw-sub">${balanceHtml()}</div>
    <div class="rw-page">
      <h3 class="rw-title">${b.ready ? `Day ${b.day} of 7` : 'Collected for today'}</h3>
      <p class="rw-line">The bonus grows each day you return, up to ${short(P.BONUS[6])} on day 7. Miss a day and it starts again.</p>
      <div class="bn-days">${days}</div>
      ${b.ready
        ? `<button class="pf-btn lg rw-collect" data-rw="collect-daily" ${st.busy ? 'disabled' : ''}>Collect ${fmt(b.amount)} chips</button>`
        : `<p class="rw-wait">Your next bonus is ready in <b>${until(b.nextAt)}</b>.</p>`}
    </div>`;
}

function giftsHtml() {
  const g = P.giftsWaiting();
  const lp = P.levelProgress(P.prog.xp);
  const list = [];
  for (let i = 0; i < Math.min(g, 6); i++) {
    const level = P.prog.giftsClaimed + 2 + i;
    list.push(`<li><span class="rw-gift-level">Level ${level}${level % 10 === 0 ? ' <em>Grand gift</em>' : ''}</span><b>${short(P.giftFor(level))}</b></li>`);
  }
  const more = g > 6 ? `<li class="rw-more">and ${g - 6} more</li>` : '';
  const next = P.prog.giftsClaimed + 2 + g;
  return `
    ${header('Level Gifts')}
    <div class="rw-sub">${balanceHtml()}</div>
    <div class="rw-page">
      <div class="rw-level">
        <span class="rw-level-num">Level ${lp.level}</span>
        <span class="rw-bar"><i style="width:${Math.round(lp.frac * 100)}%"></i></span>
        <span class="rw-line">${fmt(lp.into)} of ${fmt(lp.need)} XP to level ${lp.level + 1}</span>
      </div>
      ${g ? `
        <ul class="rw-gifts">${list.join('')}${more}</ul>
        <button class="pf-btn lg rw-collect" data-rw="collect-gifts" ${st.busy ? 'disabled' : ''}>${g > 1 ? `Collect all · ${fmt(P.allGiftsTotal())} chips` : `Open gift · ${fmt(P.allGiftsTotal())} chips`}</button>`
      : `<p class="rw-wait">Your next gift, <b>${short(P.giftFor(next))} chips</b>, opens at level ${next}. Every tenth level brings a grand gift.</p>`}
    </div>`;
}

function html() {
  const body = st.page === 'daily' ? dailyHtml() : st.page === 'gifts' ? giftsHtml() : hubHtml();
  return `<div class="pf-card rw-card rw-${st.page}" role="dialog" aria-modal="true" aria-label="Rewards">${body}${st.note ? `<p class="pf-note">${esc(st.note)}</p>` : ''}</div>`;
}

function draw() {
  if (!st) return;
  let el = document.getElementById('rwOverlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'rwOverlay';
    el.className = 'pf-overlay';
    el.addEventListener('click', onClick);
    document.body.appendChild(el);
  }
  el.innerHTML = html();
}

async function giveChips(n) {
  S.session.chips += n;
  await S.saveAccountChips(S.session.uid, S.session.name, S.session.chips).catch(() => {});
  S.refresh();
}

async function onClick(e) {
  if (e.target === e.currentTarget) return closeRewards();
  const b = e.target.closest('[data-rw]');
  if (!b || !st || st.busy) return;
  const act = b.dataset.rw;
  if (act === 'close') return closeRewards();
  if (act === 'hub' || act === 'daily' || act === 'gifts') { st.page = act; st.note = ''; return draw(); }
  if (act !== 'collect-daily' && act !== 'collect-gifts') return;
  st.busy = true; st.note = '';
  b.disabled = true;
  const before = S.session.chips || 0;
  let n = 0;
  try {
    n = act === 'collect-daily' ? await P.claimBonus(giveChips) : await P.claimAllGifts(giveChips);
  } catch { n = 0; }
  if (!st) return;
  if (!n) { st.busy = false; st.note = 'That did not go through. Please try again.'; return draw(); }
  b.textContent = `+${fmt(n)}`;
  b.classList.add('rw-collected');
  await collectReward({
    from: b,
    to: document.getElementById('rwBalance'),
    amount: n,
    onCount: (v) => { const num = document.getElementById('rwBalanceNum'); if (num) num.textContent = fmt(before + v); },
  });
  if (!st) return;
  st.busy = false;
  st.shown = S.session.chips || 0;
  st.page = 'hub';
  st.note = act === 'collect-daily' ? `Daily bonus collected: ${fmt(n)} chips.` : `Level gifts opened: ${fmt(n)} chips.`;
  draw();
}

// The card follows progress while it is open (a level gained mid-visit).
P.addProgressListener(() => { if (st && !st.busy) draw(); });
