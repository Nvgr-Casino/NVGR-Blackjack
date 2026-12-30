// Friends, presence and direct messages.
//
// Data shape in Realtime Database:
//   users/<key>              { name, online, lastSeen }   public directory
//   friendRequests/<to>/<from> { name, at }               pending invites
//   friends/<key>/<other>    { name, since }              accepted, both ways
//   dms/<threadId>/<pushId>  { from, name, text, at }     the conversation
//   dmInbox/<to>/<from>      { name, preview, at }        unread marker
//
// Messages live in the database rather than in a session, so anything sent
// while someone is offline is simply waiting for them next time they open
// the app.
import { ref, get, set, push, update, remove, onValue, onDisconnect } from 'firebase/database';
import { db } from '../firebase/config.js';
import { safeKey } from './roomLogic.js';
import { session, refresh } from './session.js';

export let friends = [];      // [{ key, name, online, lastSeen }]
export let requests = [];     // [{ key, name, at }]
export let inbox = {};        // friendKey -> { name, preview, at }
export let dmWith = null;     // { key, name }
export let dmMessages = [];
export let socialNotice = '';

let unsubs = [];
let dmUnsub = null;
const watchedUsers = new Set();

export function setSocialNotice(text) { socialNotice = text; refresh(); }
// invite.js listens to the inbox for invitations to a table.
let inboxListener = null;
export function setInboxListener(fn) { inboxListener = fn; }

// Both halves of a conversation share one thread, so the id has to be the
// same whichever side builds it.
export function threadId(a, b) { return [a, b].sort().join('__'); }

export function initSocial() {
  stopSocial();
  if (!session.uid) return;
  const me = safeKey(session.uid);

  // Presence: mark this player online now, and let the server mark them
  // offline if the connection drops without a clean sign-out.
  const meRef = ref(db, 'users/' + me);
  unsubs.push(onValue(ref(db, '.info/connected'), (snap) => {
    if (!snap.val()) return;
    onDisconnect(meRef).update({ online: false, lastSeen: Date.now() })
      .then(() => update(meRef, { name: session.name, online: true, lastSeen: Date.now() }))
      .catch(() => {});
  }));

  unsubs.push(onValue(ref(db, 'friends/' + me), (snap) => {
    const val = snap.val() || {};
    const known = new Map(friends.map((f) => [f.key, f]));
    friends = Object.keys(val).map((k) => known.get(k) || { key: k, name: val[k].name, online: false, lastSeen: 0 });
    friends.forEach((f) => { if (val[f.key] && val[f.key].name) f.name = val[f.key].name; });
    refresh();
    Object.keys(val).forEach(watchUser);
  }));

  unsubs.push(onValue(ref(db, 'friendRequests/' + me), (snap) => {
    const val = snap.val() || {};
    requests = Object.entries(val).filter(([key]) => !isBlocked(key)).map(([key, r]) => ({ key, name: r.name, at: r.at }));
    refresh();
    showRequestToast();
  }));

  // The block list lives with the account, so it follows the player to
  // every device; this device keeps a copy for the moments before it loads.
  unsubs.push(onValue(ref(db, `accounts/${me}/blocked`), (snap) => {
    const val = snap.val();
    if (val) saveLocal('blocked', val);
    else {
      const here = loadLocal('blocked', {});
      if (Object.keys(here).length) set(ref(db, `accounts/${me}/blocked`), here).catch(() => {});
    }
    requests = requests.filter((r) => !isBlocked(r.key));
    if (inbox) inbox = Object.fromEntries(Object.entries(inbox).filter(([key]) => !isBlocked(key)));
    refresh();
  }));

  unsubs.push(onValue(ref(db, 'dmInbox/' + me), (snap) => {
    const all = snap.val() || {};
    inbox = Object.fromEntries(Object.entries(all).filter(([key]) => !isBlocked(key)));
    refresh();
    if (inboxListener) inboxListener(inbox);
  }));
}

function watchUser(key) {
  if (watchedUsers.has(key)) return;
  watchedUsers.add(key);
  unsubs.push(onValue(ref(db, 'users/' + key), (snap) => {
    const v = snap.val() || {};
    const f = friends.find((x) => x.key === key);
    if (!f) return;
    f.online = !!v.online;
    f.lastSeen = v.lastSeen || 0;
    if (v.name) f.name = v.name;
    refresh();
  }));
}

export function stopSocial() {
  unsubs.forEach((u) => { try { u(); } catch (e) { /* already detached */ } });
  unsubs = [];
  if (dmUnsub) { dmUnsub(); dmUnsub = null; }
  watchedUsers.clear();
  friends = []; requests = []; inbox = {}; dmMessages = []; dmWith = null;
}

export async function goOffline() {
  if (!session.uid) return;
  await update(ref(db, 'users/' + safeKey(session.uid)), { online: false, lastSeen: Date.now() }).catch(() => {});
}

export function isFriend(key) { return friends.some((f) => f.key === key); }
export function requestPending(key) { return requests.some((r) => r.key === key); }

// ---------- requests sent, and players met ----------
// Kept in this browser, per player: a request once sent shows as sent
// (the other player's inbox can't be read from here), and the players
// sat with at a table are there to add later from the Friends page.
const local = (name) => `nvgr-${name}:${session.uid ? safeKey(session.uid) : ''}`;
const loadLocal = (name, fallback) => { try { return JSON.parse(localStorage.getItem(local(name))) || fallback; } catch { return fallback; } };
const saveLocal = (name, value) => { try { localStorage.setItem(local(name), JSON.stringify(value)); } catch { /* private mode */ } };

export function requestSent(key) { return !!loadLocal('sent', {})[key]; }

/** Players this player has sat with lately, newest first: [{ key, name, at }]. */
export function recentPlayers() { return loadLocal('met', []).filter((p) => !isFriend(p.key) && !isBlocked(p.key)); }
let metSeen = '';
/** Notes the other players at `room`'s table (called as the table is shown). */
export function notePlayers(room) {
  if (!session.uid || !room || room.offline || !room.players) return;
  const me = safeKey(session.uid);
  const here = Object.entries(room.players).filter(([k, p]) => k !== me && !p.bot && p.name).map(([k, p]) => ({ key: k, name: p.name }));
  const sig = here.map((p) => p.key).sort().join(',');
  if (!sig || sig === metSeen) return;
  metSeen = sig;
  const met = loadLocal('met', []).filter((p) => !here.some((h) => h.key === p.key));
  saveLocal('met', here.map((p) => ({ ...p, at: Date.now() })).concat(met).slice(0, 30));
}

// ---------- blocking and reporting ----------
// A block is kept with the account (and copied on this device): their
// table chat, friend requests and messages are hidden, their voice is
// silenced, and any friendship is ended. Reports go to the house in the
// database, or as a ready-made email to the feedback address if that fails.
const FEEDBACK_EMAIL = 'feedback@nvgrcasino.com';

export function isBlocked(key) { return !!key && !!loadLocal('blocked', {})[key]; }
/** Everyone this player has blocked, newest first: [{ key, name, at }]. */
export function blockedPlayers() {
  return Object.entries(loadLocal('blocked', {})).map(([key, b]) => ({ key, name: b.name, at: b.at })).sort((a, b) => b.at - a.at);
}

export async function blockPlayer(key, name) {
  if (!session.uid || !key || key === safeKey(session.uid)) return;
  const all = loadLocal('blocked', {});
  all[key] = { name: (name || 'Player').slice(0, 40), at: Date.now() };
  saveLocal('blocked', all);
  requests = requests.filter((r) => r.key !== key);
  if (inbox && inbox[key]) { inbox = { ...inbox }; delete inbox[key]; }
  if (dmWith && dmWith.key === key) closeDm();
  const me = safeKey(session.uid);
  // Ends any friendship and clears what they've sent; best effort, as the
  // block itself already holds on this device.
  await Promise.all([
    set(ref(db, `accounts/${me}/blocked/${key}`), all[key]),
    isFriend(key) ? removeFriend(key) : null,
    remove(ref(db, `friendRequests/${me}/${key}`)),
    remove(ref(db, `dmInbox/${me}/${key}`)),
  ].filter(Boolean).map((p) => p.catch(() => {})));
  refresh();
}

export function unblockPlayer(key) {
  const all = loadLocal('blocked', {});
  delete all[key];
  saveLocal('blocked', all);
  if (session.uid) remove(ref(db, `accounts/${safeKey(session.uid)}/blocked/${key}`)).catch(() => {});
  refresh();
}

export const REPORT_REASONS = [
  ['abuse', 'Abusive or hateful chat'],
  ['harass', 'Harassment or threats'],
  ['name', 'Offensive name or picture'],
  ['cheat', 'Cheating or exploiting'],
  ['other', 'Something else'],
];

/** Sends a report about player `key`. Resolves to 'sent' or 'email'. */
export async function reportPlayer(key, name, reason, details = '', where = '') {
  const label = (REPORT_REASONS.find(([id]) => id === reason) || REPORT_REASONS[4])[1];
  const report = {
    kind: 'player', reason, about: key, aboutName: (name || '').slice(0, 40),
    text: (details || '').trim().slice(0, 1000), where: (where || '').slice(0, 16),
    name: (session.name || '').slice(0, 40), at: Date.now(),
  };
  try {
    await push(ref(db, 'reports/' + safeKey(session.uid)), report);
    return 'sent';
  } catch {
    const subject = encodeURIComponent(`NVGR Casino: report of a player (${label})`);
    const body = encodeURIComponent(
      `Player reported: ${report.aboutName} (id ${key})\nReason: ${label}\n${where ? `Table: ${where}\n` : ''}`
      + `${report.text ? `\nWhat happened:\n${report.text}\n` : ''}\n— Reported by ${report.name} (id ${safeKey(session.uid)})`);
    window.location.href = `mailto:${FEEDBACK_EMAIL}?subject=${subject}&body=${body}`;
    return 'email';
  }
}

export async function sendFriendRequest(toKey, toName) {
  const me = safeKey(session.uid);
  if (!toKey || toKey === me || isFriend(toKey)) return;
  // They asked first: this is a yes.
  if (requestPending(toKey)) { await acceptRequest(toKey, toName); return; }
  await set(ref(db, `friendRequests/${toKey}/${me}`), { name: session.name, at: Date.now() });
  saveLocal('sent', { ...loadLocal('sent', {}), [toKey]: Date.now() });
  setSocialNotice('Friend request sent to ' + toName + '.');
}

// ---------- finding players ----------
let directory = null;
let directoryAt = 0;
/** Players whose name has `query` in it (from the public directory), up to 20. */
export async function findPlayers(query) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  if (!directory || Date.now() - directoryAt > 60000) {
    const snap = await get(ref(db, 'users'));
    directory = Object.entries(snap.val() || {}).map(([key, u]) => ({ key, name: u.name || '', online: !!u.online, lastSeen: u.lastSeen || 0 }));
    directoryAt = Date.now();
  }
  const me = session.uid ? safeKey(session.uid) : null;
  return directory.filter((u) => u.key !== me && u.name.toLowerCase().includes(q))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
    .slice(0, 20);
}

// ---------- a request, wherever the player is ----------
// A request that comes in shows at once, on any page, at a table too, with
// its answer right there — not only on the Friends page, where it was
// easy never to see.
const dismissed = new Set();
function showRequestToast() {
  let box = document.getElementById('friendToast');
  const r = requests.find((x) => !dismissed.has(x.key));
  if (!r || session.screen === 'friends' || session.screen === 'loading' || session.screen === 'auth') { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement('div');
    box.id = 'friendToast';
    box.className = 'friend-toast';
    box.setAttribute('role', 'status');
    document.body.appendChild(box);
  }
  if (box.dataset.key === r.key) return;
  box.dataset.key = r.key;
  const safe = String(r.name).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  box.innerHTML = `<span class="ft-text"><b>${safe}</b> wants to be friends</span>
    <button class="btn btn-sm btn-primary" data-ft-accept>Accept</button>
    <button class="btn btn-sm btn-quiet" data-ft-later>Later</button>`;
  box.querySelector('[data-ft-accept]').onclick = async () => { box.remove(); await acceptRequest(r.key, r.name); };
  box.querySelector('[data-ft-later]').onclick = () => { dismissed.add(r.key); box.remove(); showRequestToast(); };
}
export const syncRequestToast = showRequestToast;

export async function acceptRequest(fromKey, fromName) {
  const me = safeKey(session.uid);
  // Both sides of the friendship are written together so a half-accepted
  // state can't survive a dropped connection.
  await update(ref(db), {
    [`friends/${me}/${fromKey}`]: { name: fromName, since: Date.now() },
    [`friends/${fromKey}/${me}`]: { name: session.name, since: Date.now() },
    [`friendRequests/${me}/${fromKey}`]: null,
  });
  dismissed.delete(fromKey);
  setSocialNotice('You and ' + fromName + ' are now friends.');
  showRequestToast();
}

export async function declineRequest(fromKey) {
  const me = safeKey(session.uid);
  await remove(ref(db, `friendRequests/${me}/${fromKey}`));
}

export async function removeFriend(key) {
  const me = safeKey(session.uid);
  await update(ref(db), {
    [`friends/${me}/${key}`]: null,
    [`friends/${key}/${me}`]: null,
  });
}

export function openDm(friendKey, name) {
  dmWith = { key: friendKey, name };
  dmMessages = [];
  session.screen = 'dm';
  const t = threadId(safeKey(session.uid), friendKey);
  if (dmUnsub) dmUnsub();
  dmUnsub = onValue(ref(db, 'dms/' + t), (snap) => {
    const val = snap.val() || {};
    dmMessages = Object.entries(val)
      .map(([id, m]) => ({ id, ...m }))
      .sort((a, b) => (a.at || 0) - (b.at || 0));
    refresh();
  });
  markRead(friendKey);
  refresh();
}

export function closeDm() {
  if (dmUnsub) { dmUnsub(); dmUnsub = null; }
  dmWith = null;
  dmMessages = [];
  session.screen = 'friends';
  refresh();
}

async function markRead(friendKey) {
  const me = safeKey(session.uid);
  await remove(ref(db, `dmInbox/${me}/${friendKey}`)).catch(() => {});
}

export async function sendDm(text) {
  const body = (text || '').trim().slice(0, 500);
  if (!body || !dmWith) return;
  const me = safeKey(session.uid);
  const t = threadId(me, dmWith.key);
  await push(ref(db, 'dms/' + t), { from: me, name: session.name, text: body, at: Date.now() });
  // The unread marker is what lights up the other player's Friends button
  // next time they open the app.
  await set(ref(db, `dmInbox/${dmWith.key}/${me}`), {
    name: session.name, preview: body.slice(0, 60), at: Date.now(),
  });
}

export function unreadCount() { return Object.keys(inbox || {}).length; }
export function badgeCount() { return unreadCount() + requests.length; }

export function lastSeenLabel(f) {
  if (f.online) return 'Online';
  if (!f.lastSeen) return 'Offline';
  const mins = Math.floor((Date.now() - f.lastSeen) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return mins + 'm ago';
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + 'h ago';
  return Math.floor(hrs / 24) + 'd ago';
}
