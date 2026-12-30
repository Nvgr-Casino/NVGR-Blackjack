// Ported from index4.html (the live app) — session state, auth, and room
// lifecycle. Firebase calls are unchanged from the reference; the only
// structural difference is that instead of a single global render() this
// calls whatever render callback main.js registers via setOnChange(), so
// this module doesn't need to know about the DOM or the 3D scene.
import { closeRules } from './rulesGuide.js';
import {
  GoogleAuthProvider, signInWithPopup, signInWithCredential,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  updateProfile, onAuthStateChanged, signOut, signInAnonymously,
} from 'firebase/auth';
import { ref, get, set, update, onValue, runTransaction } from 'firebase/database';
import { auth, db } from '../firebase/config.js';
import { IN_APP } from '../platform.js';
import { FELT_THEME_KEYS } from '../scene/table.js';
import { DEALER_KEYS } from '../scene/dealer.js';
import { defaultCharacterFor } from '../scene/character.js';
// Circular by design: social.js reads session state and calls refresh().
// Both sides only touch each other inside functions, never at module load,
// so the cycle resolves fine.
import { initSocial, stopSocial, goOffline } from './social.js';
import * as Progress from './progress.js';
// Circular too, and the same way: pokerSession.js runs Hold'em tables and
// reads the session; this module hands it poker rooms.
import * as Poker from './pokerSession.js';
import * as Offline from './offlinePoker.js';
import * as Leaderboard from './leaderboard.js';
import * as OfflineBJ from './offlineBlackjack.js';
import * as BJT from './bjTournamentSession.js';
// Roulette tables, the same way as poker's.
import * as Roulette from './rouletteSession.js';
import * as Baccarat from './baccaratSession.js';
import * as Slots from './slotsSession.js';
import * as Crash from './crashSession.js';
import * as TeenPatti from './teenPattiSession.js';
import * as Rummy from './rummySession.js';
import * as Craps from './crapsSession.js';
import { isBjTournament, registering as bjRegistering, registrationLabel } from '../blackjack/tournament.js';
import {
  STARTING_CHIPS, RESTAKE_BELOW, BETTING_SECONDS, TURN_SECONDS, MAX_PUBLIC_SEATS, MIN_PUBLIC_TABLES,
  safeKey, genCode, shuffleShoe, addPlayerToRoom, startRoundLogic, dealRoundCards,
  checkAutoDeal, processBettingTimeoutLogic, processTurnTimeoutLogic, resolveDealerAndPayouts,
  chipLadderForTable, stakesFor, TABLE_STAKES,
  processInsuranceTimeout, moveToSeat, countdownLabel, resultsPauseFor,
  applyBet, applyInsurance, applyHit, applyStand, applyDouble, applySplit, applySurrender,
  restoreLists, forgetChatIfEmpty,
} from './roomLogic.js';

export let session = { screen: 'loading', uid: null, name: null, photo: null, chips: 0, character: null, code: null, isAdmin: false, room: null };
export let roomUnsub = null;
let tickTimer = null;
export let formError = '';
export let formNotice = '';
export let authBusy = false;
export let authMode = 'signin';
export let connLost = false;
export let lobbyTables = null;
export let lobbyLoading = false;
// Which page of the lobby is open: 'home' (the choice of game), a game's
// own page — 'blackjack', 'holdem', 'tournaments' — or 'leaderboard'. A
// visit starts at home; leaving a table returns to the page you came from.
export let lobbyGame = 'home';
export let pokerTables = null;
// Blackjack tournaments' tables, for the tournaments page.
export let bjTournaments = null;
// Roulette's tables, for its page.
export let rouletteTables = null;
// Craps's, for its page.
export let crapsTables = null;
// Baccarat's, for its page.
export let baccaratTables = null;
export function setLobbyGame(game) {
  lobbyGame = game;
  formError = '';
  render();
  loadLobby();
}
export let chatOpen = false;
export let hostOpen = false;
export let pendingBet = 0;
let pendingBetRound = null;

let onChange = () => {};
export function setOnChange(fn) { onChange = fn; }
function render() { onChange(); }
// Lets sibling modules (social.js) redraw after their own live data lands,
// without each of them owning a copy of the render wiring.
export function refresh() { onChange(); }

export function setAuthMode(mode) { authMode = mode; formError = ''; render(); }
export function setChatOpen(open) { chatOpen = open; render(); }
export function setHostOpen(open) { hostOpen = open; render(); }
export function clearFormNotice() { formNotice = ''; }
export function goToScreen(screen) { session.screen = screen; formError = ''; render(); }
export function setFormError(message) { formError = message; render(); }

// ---------- Account helpers ----------
async function loadAccount(uid) {
  const snap = await get(ref(db, 'accounts/' + safeKey(uid)));
  return snap.exists() ? snap.val() : null;
}
// Play money: nobody is ever left unable to sit down. A public table
// already re-stakes a broke player when a round starts — but only one who
// is still sitting at it, and running out of chips is exactly what gets you
// removed. A balance under the table minimum means you cannot place a bet,
// three missed betting windows in a row removes you, and from that moment
// the room's top-up can never reach you: you are out of playerOrder, your
// zero has already been written to your account, and every later load reads
// it straight back. That is how a balance reached nought and stayed there.
// So the re-stake lives on the account too, which is the one place a player
// always passes through. And not only at nothing: a balance of 50 is no more
// use than none — under RESTAKE_BELOW, it is topped back up.
function stakedBalance(chips) {
  return typeof chips === 'number' && chips >= RESTAKE_BELOW ? chips : STARTING_CHIPS;
}
const RESTAKED = `You were down to under ${RESTAKE_BELOW} chips, so the house has topped you back up to ${STARTING_CHIPS.toLocaleString()}.`;

export async function ensureAccount(uid, name) {
  const existing = await loadAccount(uid);
  if (existing) {
    const chips = stakedBalance(existing.chips);
    if (chips !== existing.chips) await saveAccountChips(uid, name, chips);
    return { chips, character: existing.character || defaultCharacterFor(safeKey(uid)) };
  }
  const character = defaultCharacterFor(safeKey(uid));
  await set(ref(db, 'accounts/' + safeKey(uid)), { name, chips: STARTING_CHIPS, character, updatedAt: Date.now() });
  return { chips: STARTING_CHIPS, character };
}

// Take a different chair at the table. moveToSeat refuses if the seat is
// occupied or the player is holding cards, so a losing race just leaves
// everyone where they were.
export async function changeSeat(seatIndex) {
  if (!session.code) return;
  await mutateRoom(session.code, (r) => { moveToSeat(r, session.uid, seatIndex); });
}

// The chosen figure lives on the account so it follows the player between
// tables, and is copied onto their seat so everyone else can render it.
export async function chooseCharacter(id) {
  session.character = id;
  render();
  await set(ref(db, 'accounts/' + safeKey(session.uid) + '/character'), id).catch(() => {});
  if (session.code) {
    await mutateRoom(session.code, (r) => {
      const p = r.players && r.players[safeKey(session.uid)];
      if (p) p.character = id;
    });
  }
}
// update(), not set(): a full write here would drop the sibling fields on
// the account — the chosen character and currentRoom — every time a hand
// settled.
// `play`: the change came from play (a bet or a payout), for the player's
// experience and stats (progress.js); bonuses, gifts and re-stakes are not.
export async function saveAccountChips(uid, name, chips, play = null) {
  Progress.noteBalance(chips, play ? { play: true, ...play } : {});
  await update(ref(db, 'accounts/' + safeKey(uid)), { name, chips, updatedAt: Date.now() });
  Leaderboard.noteBalance(uid, name, chips, session.character);
}
export async function setCurrentRoom(uid, code) {
  await set(ref(db, 'accounts/' + safeKey(uid) + '/currentRoom'), code || null);
}

// ---------- Auth ----------
// The Connection lost banner follows the database's own connected flag,
// and only after a few seconds without it: a moment's drop (a phone
// switching networks, waking up) isn't worth alarming anyone over.
let connTimer = null;
let connWatched = false;
function watchConnection() {
  if (connWatched) return;
  connWatched = true;
  let seenOnline = false;
  onValue(ref(db, '.info/connected'), (snap) => {
    const online = snap.val() === true;
    clearTimeout(connTimer);
    if (online) {
      seenOnline = true;
      if (connLost) { connLost = false; render(); }
      return;
    }
    // Before the first connection, it's just starting up.
    if (!seenOnline) return;
    connTimer = setTimeout(() => { connLost = true; render(); }, 4000);
  });
}

export function initAuth() {
  watchConnection();
  onAuthStateChanged(auth, async (user) => {
    if (user) {
      session.uid = user.uid;
      // A guest has no name of their own: "Guest" and the end of their
      // account's id, the same on this device every time.
      session.name = user.isAnonymous ? guestName(user.uid)
        : user.displayName || (user.email ? user.email.split('@')[0] : 'Player');
      session.guest = !!user.isAnonymous;
      session.photo = user.photoURL || null;
      const account = await ensureAccount(user.uid, session.name);
      session.chips = account.chips;
      session.character = account.character;
      Leaderboard.noteBalance(user.uid, session.name, session.chips, session.character);
      initSocial();
      Progress.loadProgress(user.uid, session.name).then(() => { Progress.noteBalance(session.chips); render(); }).catch(() => {});
      const acctSnap = await get(ref(db, 'accounts/' + safeKey(user.uid) + '/currentRoom'));
      const lastRoom = acctSnap.exists() ? acctSnap.val() : null;
      if (lastRoom) {
        const roomSnap = await get(ref(db, 'rooms/' + lastRoom));
        const room = roomSnap.val();
        if (room && room.players && room.players[safeKey(user.uid)]) {
          enterTable(lastRoom);
          return;
        }
        // Stood up from a poker table while away: the stack is waiting —
        // or a tournament prize won while gone.
        if (room && room.game === 'holdem' && room.cashout && room.cashout[safeKey(user.uid)]) {
          await Poker.collectCashout(lastRoom);
        }
        if (room && room.prizes && room.prizes[safeKey(user.uid)]) {
          if (room.game === 'holdem') await Poker.collectPrize(lastRoom);
          else await BJT.collectBjPrize(lastRoom);
        }
        await setCurrentRoom(user.uid, null);
      }
      session.screen = 'home';
      render();
      loadLobby();
    } else {
      stopSocial();
      Progress.resetProgress();
      session = { screen: 'auth', uid: null, name: null, photo: null, chips: 0, character: null, code: null, isAdmin: false, room: null };
      render();
    }
  });
}

// In a browser, Google's sign-in window. In the Android app, where that
// window can't open, the phone's own Google account picker (the
// @capacitor-firebase/authentication plugin, Credential Manager), whose
// token then signs in to Firebase here just as the window would: the same
// account as on the website.
const guestName = (uid) => 'Guest ' + uid.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase();

// Play as a guest: an anonymous account, no email or password. Its chips
// and progress stay with this device's sign-in.
export async function signInGuest() {
  formError = ''; authBusy = true; render();
  try {
    await signInAnonymously(auth);
  } catch (e) {
    const code = String((e && e.code) || '');
    formError = code.includes('operation-not-allowed') || code.includes('admin-restricted')
      ? 'Guest play is not available yet. Please sign in with Google or email.'
      : 'Guest play could not start. Please try again.';
  }
  authBusy = false; render();
}

export async function signInGoogle() {
  formError = ''; authBusy = true; render();
  try {
    if (IN_APP) {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
      const result = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true });
      const idToken = result && result.credential && result.credential.idToken;
      if (!idToken) throw new Error('No Google token');
      await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
    } else {
      await signInWithPopup(auth, new GoogleAuthProvider());
    }
  } catch (e) {
    // Closing the picker isn't a failure worth a message.
    const msg = String((e && (e.message || e.code)) || '');
    // Keep the underlying code visible (e.g. "10" = the app's signing key is
    // not registered with Firebase) so a failure can be diagnosed.
    const code = String((e && (e.code || e.message)) || '').slice(0, 60);
    formError = /cancel|closed|abort/i.test(msg) ? ''
      : 'Google sign-in failed. Please try again.' + (code ? ' (' + code + ')' : '');
  }
  authBusy = false; render();
}
export async function signUpEmail(email, password, displayName) {
  formError = '';
  if (!displayName || !displayName.trim()) { formError = 'Enter a display name.'; render(); return; }
  if (!email || !password) { formError = 'Enter an email and password.'; render(); return; }
  authBusy = true; render();
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: displayName.trim() });
    session.name = displayName.trim();
  }
  catch (e) { formError = friendlyAuthError(e); }
  authBusy = false; render();
}
export async function signInEmail(email, password) {
  formError = '';
  if (!email || !password) { formError = 'Enter an email and password.'; render(); return; }
  authBusy = true; render();
  try { await signInWithEmailAndPassword(auth, email, password); }
  catch (e) { formError = friendlyAuthError(e); }
  authBusy = false; render();
}
function friendlyAuthError(e) {
  const code = (e && e.code) || '';
  if (code.includes('email-already-in-use')) return 'That email already has an account — try signing in instead.';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) return 'Incorrect email or password.';
  if (code.includes('weak-password')) return 'Password should be at least 6 characters.';
  if (code.includes('invalid-email')) return 'Enter a valid email address.';
  return 'Something went wrong. Please try again.';
}
export async function doSignOut() {
  if (roomUnsub) { roomUnsub(); roomUnsub = null; }
  clearTick();
  await goOffline();
  await signOut(auth);
  // The app also lets go of the Google account it picked, so the next
  // sign-in offers the choice again.
  if (IN_APP) import('@capacitor-firebase/authentication').then(({ FirebaseAuthentication }) => FirebaseAuthentication.signOut()).catch(() => {});
}

// ---------- Room lifecycle ----------
export function enterTable(code) {
  session.code = code;
  session.screen = 'table';
  formNotice = '';
  chatOpen = false;
  hostOpen = false;
  lastSavedChips = null;
  if (roomUnsub) { roomUnsub(); roomUnsub = null; }
  const myKey = safeKey(session.uid);
  const roomRef = ref(db, 'rooms/' + code);
  let sawSelfSeated = false;
  roomUnsub = onValue(roomRef, (snap) => {
    const newRoom = snap.val();
    const nowSeated = !!(newRoom && newRoom.players && newRoom.players[myKey]);
    if (nowSeated) sawSelfSeated = true;
    if (newRoom && newRoom.game === 'holdem') {
      // A poker table can be watched without a seat, and a seat given up
      // without leaving: the poker module keeps track of its own.
      session.room = newRoom;
      session.isAdmin = newRoom.adminId === myKey;
      if (sawSelfSeated && !nowSeated) { sawSelfSeated = false; Poker.onStoodUp(newRoom); }
      Poker.onRoom(newRoom);
      render();
      return;
    }
    // At a tournament a seat given up — knocked out, or over — is no reason
    // to leave: the result is on the table. A prize is collected at once.
    if (isBjTournament(newRoom)) {
      session.room = newRoom;
      session.isAdmin = false;
      if (newRoom.prizes && newRoom.prizes[myKey]) BJT.collectBjPrize(code);
      render();
      return;
    }
    if (sawSelfSeated && !nowSeated) {
      handleRemovedFromTable();
      return;
    }
    session.room = newRoom;
    session.isAdmin = !!(newRoom && newRoom.adminId === myKey);
    persistMyChips(newRoom);
    render();
  });
  startTick();
  updateHash();
  render();
}

// Re-stakes a busted player the moment they land back in the lobby, rather
// than leaving them looking at a zero until their next sign-in.
function restakeIfBroke() {
  const chips = stakedBalance(session.chips);
  if (chips === session.chips) return false;
  session.chips = chips;
  lastSavedChips = chips;
  saveAccountChips(session.uid, session.name, chips).catch(() => {});
  return true;
}

function handleRemovedFromTable() {
  if (roomUnsub) { roomUnsub(); roomUnsub = null; }
  clearTick();
  setCurrentRoom(session.uid, null).catch(() => {});
  session.code = null; session.room = null; session.screen = 'home';
  formNotice = restakeIfBroke()
    ? 'You were removed from the table after missing too many bets in a row. ' + RESTAKED
    : 'You were removed from the table after missing too many bets in a row.';
  updateHash(); render();
  loadLobby();
}

export function updateHash() {
  if (session.code) location.hash = 'room=' + session.code;
  else history.replaceState(null, '', location.pathname);
}

function startTick() {
  if (tickTimer) return;
  tickTimer = setInterval(() => {
    const r = session.room;
    if (r && r.game === 'holdem') {
      Poker.tick(r);
    } else if (r && r.game === 'roulette') {
      Roulette.tick(r);
    } else if (r && r.game === 'craps') {
      Craps.tick(r);
    } else if (r && r.game === 'slots') {
      // The salon keeps its own time.
    } else if (r && r.game === 'baccarat') {
      Baccarat.tick(r);
    } else if (r && isBjTournament(r) && BJT.tick(r)) {
      // The tournament's own steps: its start, the minimum bet for the
      // absent, and what follows each hand.
    } else if (r) {
      if (r.phase === 'betting' && r.bettingDeadline && Date.now() >= r.bettingDeadline) {
        mutateRoom(session.code, (rr) => processBettingTimeoutLogic(rr));
      } else if (r.phase === 'insurance' && (!r.insuranceDeadline || Date.now() >= r.insuranceDeadline)) {
        mutateRoom(session.code, (rr) => processInsuranceTimeout(rr));
      } else if (r.phase === 'playing' && (!r.turnDeadline || Date.now() >= r.turnDeadline)) {
        mutateRoom(session.code, (rr) => processTurnTimeoutLogic(rr));
      } else if (r.isPublic && r.phase === 'results' && r.resultsAt && (Date.now() - r.resultsAt) >= resultsPauseFor(r)) {
        mutateRoom(session.code, (rr) => { if (rr.phase === 'results') startRoundLogic(rr); });
      }
    }
    tickCountdownOnly();
  }, 1000);
}
function clearTick() { if (tickTimer) { clearInterval(tickTimer); tickTimer = null; } }
function tickCountdownOnly() {
  const el = document.getElementById('countdownText');
  if (!el || !session.room) return;
  if (session.room.game === 'holdem') {
    const text = Poker.countdownText(session.room, safeKey(session.uid));
    if (text) el.textContent = text;
    return;
  }
  if (session.room.game === 'craps') {
    const text = Craps.countdownText(session.room);
    if (text) el.textContent = text;
    return;
  }
  if (session.room.game === 'roulette') {
    const text = Roulette.countdownText(session.room);
    if (text) el.textContent = text;
    return;
  }
  if (session.room.game === 'baccarat') {
    const text = Baccarat.countdownText(session.room);
    if (text) el.textContent = text;
    return;
  }
  if (bjRegistering(session.room)) { el.textContent = registrationLabel(session.room); return; }
  // The pill only exists during your own turn once play starts, so it is
  // always your turn whenever there is one to update.
  const label = countdownLabel(session.room, true);
  if (label) el.textContent = label;
}

// A player's chips can change because of someone else's action (a dealer
// payout settled by whoever acted last), so this is called from the room
// listener too — not just after this client's own mutations.
let lastSavedChips = null;
function persistMyChips(room) {
  // A tournament's chips are its own, never the account's.
  if (!room || !session.uid || room.tournament || room.offline) return;
  const me = room.players && room.players[safeKey(session.uid)];
  if (!me || typeof me.chips !== 'number') return;
  if (me.chips === lastSavedChips) return;
  lastSavedChips = me.chips;
  session.chips = me.chips;
  saveAccountChips(session.uid, me.name || session.name, me.chips, { game: room.game || 'blackjack', round: room.round ?? null }).catch(() => {});
}

function dropUndefined(o) {
  if (!o || typeof o !== 'object') return;
  if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) { if (o[i] === undefined) o[i] = null; else dropUndefined(o[i]); } return; }
  for (const k of Object.keys(o)) { if (o[k] === undefined) delete o[k]; else dropUndefined(o[k]); }
}

export async function mutateRoom(code, fn) {
  // A blackjack table against bots lives in this browser.
  if (OfflineBJ.isOfflineBlackjack(session.room) && OfflineBJ.active()) { OfflineBJ.mutate(fn); return; }
  // And so does a poker table against bots.
  if (session.room && session.room.offline && session.room.game === 'holdem') { Offline.mutate(fn); return; }
  // And a practice roulette table.
  if (Roulette.isPracticeRoulette(session.room)) { Roulette.practiceMutate(fn); return; }
  if (Craps.isPracticeCraps(session.room)) { Craps.practiceMutate(fn); return; }
  if (Baccarat.isPracticeBaccarat(session.room)) { Baccarat.practiceMutate(fn); return; }
  try {
    const result = await runTransaction(ref(db, 'rooms/' + code), (current) => {
      if (current === null || current === undefined) return current;
      // A blackjack room's empty lists come back missing (roomLogic.js).
      if (!current.game) restoreLists(current);
      fn(current);
      // Nobody left at the table: its chat goes with them.
      forgetChatIfEmpty(current);
      // The database refuses a write with an undefined anywhere in it (it
      // stores null by dropping it, so a missing field read back and copied
      // somewhere comes out undefined); such fields are simply left out.
      dropUndefined(current);
      return current;
    });
    if (result.committed && result.snapshot.exists()) {
      // Only ever persist your own balance. This used to write an account
      // row for every seated player, which meant the database had to let
      // any signed-in client overwrite anyone's chips. Everyone's own
      // client mirrors their balance instead (see persistMyChips), so the
      // data still keeps up without that hole.
      persistMyChips(result.snapshot.val());
    }
  } catch (e) {
    // A transaction can fail with the connection perfectly good — several
    // players acting at once and the server asking one to retry — so this
    // is not what the Connection lost banner goes by (see watchConnection).
    console.error('mutateRoom failed', e);
  }
}

export async function sendChatMessage(text) {
  text = (text || '').trim().slice(0, 200);
  if (!text || !session.code) return;
  const name = session.name;
  await runTransaction(ref(db, 'rooms/' + session.code), (current) => {
    if (!current) return current;
    current.chat = (current.chat || []).concat({ from: safeKey(session.uid), name, text, ts: Date.now() }).slice(-50);
    return current;
  });
}

export async function createRoom() {
  const chips = (await ensureAccount(session.uid, session.name)).chips;
  const code = genCode();
  const room = {
    code, adminId: safeKey(session.uid), isPublic: false,
    minBet: TABLE_STAKES[1].min, maxBet: TABLE_STAKES[1].max,
    felt: randomFelt(),
    dealerType: DEALER_KEYS[Math.floor(Math.random() * DEALER_KEYS.length)],
    players: {}, playerOrder: [],
    dealer: { hand: [], hiddenRevealed: false },
    deck: [], phase: 'lobby', turnOrder: [], currentTurnIndex: 0, dealtIn: [], round: 0, bettingDeadline: null,
    turnDeadline: null, chat: [], log: ['Table opened.'],
  };
  shuffleShoe(room);
  addPlayerToRoom(room, session.uid, session.name, chips, session.character);
  await set(ref(db, 'rooms/' + code), room);
  await setCurrentRoom(session.uid, code);
  enterTable(code);
}

export async function joinRoom(code) {
  formError = '';
  code = (code || '').trim().toUpperCase();
  if (!code) { formError = 'Enter a table code.'; render(); return; }
  const snap = await get(ref(db, 'rooms/' + code));
  if (!snap.exists()) { formError = 'No table found with that code.'; render(); return; }
  // A poker table opens to watch; a seat is taken from there.
  if (snap.val().game === 'holdem') { await Poker.openPokerTable(code); return; }
  if (snap.val().game === 'roulette') { await Roulette.joinRouletteTable(code); return; }
  if (snap.val().game === 'craps') { await Craps.joinCrapsTable(code); return; }
  if (snap.val().game === 'baccarat') { await Baccarat.joinBaccaratTable(code); return; }
  // A tournament is watched; registering is from its table.
  if (isBjTournament(snap.val())) { await BJT.watchBj(code); return; }
  const chips = (await ensureAccount(session.uid, session.name)).chips;
  const key = safeKey(session.uid);
  if (!snap.val().players || !snap.val().players[key]) {
    await runTransaction(ref(db, 'rooms/' + code), (current) => {
      if (!current) return current;
      addPlayerToRoom(current, session.uid, session.name, chips, session.character);
      return current;
    });
  }
  await setCurrentRoom(session.uid, code);
  enterTable(code);
}

// Seats the player and, if the table is idling in the betting phase with no
// live clock (an untouched table, or one whose window lapsed while it sat
// empty), opens a fresh betting window so the round can actually come round.
function seatPlayerIn(current, chips) {
  addPlayerToRoom(current, session.uid, session.name, chips, session.character);
  // Someone who sat out a window and has now chosen this table again is
  // asking to play: addPlayerToRoom leaves an already-seated player alone,
  // so without this they would stay stuck as a spectator with no way back
  // in — and on a table with no other bettors, no new round ever starts.
  const p = current.players[safeKey(session.uid)];
  if (current.phase === 'betting' && p && p.status === 'sitout' && p.chips > 0) {
    p.status = 'betting';
  }
  if (current.phase === 'betting' && (!current.bettingDeadline || current.bettingDeadline < Date.now())) {
    current.bettingDeadline = Date.now() + BETTING_SECONDS * 1000;
  }
}

export async function playNow() {
  formError = '';
  const chips = (await ensureAccount(session.uid, session.name)).chips;
  const key = safeKey(session.uid);
  const idxSnap = await get(ref(db, 'publicIndex/tables'));
  const codes = idxSnap.exists() ? Object.keys(idxSnap.val()) : [];
  for (const code of codes) {
    const result = await runTransaction(ref(db, 'rooms/' + code), (current) => {
      if (!current) return current;
      // The index lists poker and roulette tables too.
      if (current.game || current.tournament) return;
      const count = Object.keys(current.players || {}).length;
      // Already seated is not a no-op: seatPlayerIn is what brings someone
      // back in who sat a window out, so it still has to run. Only a full
      // table blocks a genuinely new seat.
      if (!(current.players && current.players[key]) && count >= MAX_PUBLIC_SEATS) return;
      seatPlayerIn(current, chips);
      return current;
    });
    if (result.committed && result.snapshot.exists()) {
      await setCurrentRoom(session.uid, code);
      enterTable(code);
      return;
    }
  }
  await createPublicTable(chips, key);
}

async function createPublicTable(chips, key) {
  const code = genCode();
  const room = {
    code, adminId: key, isPublic: true,
    minBet: TABLE_STAKES[1].min, maxBet: TABLE_STAKES[1].max,
    dealerType: DEALER_KEYS[Math.floor(Math.random() * DEALER_KEYS.length)],
    players: {}, playerOrder: [],
    dealer: { hand: [], hiddenRevealed: false }, deck: [],
    phase: 'betting', turnOrder: [], currentTurnIndex: 0, dealtIn: [], round: 1,
    bettingDeadline: Date.now() + BETTING_SECONDS * 1000, turnDeadline: null,
    chat: [], log: ['Table opened. Place your bet to jump in.'],
  };
  shuffleShoe(room);
  addPlayerToRoom(room, session.uid, session.name, chips, session.character);
  await set(ref(db, 'rooms/' + code), room);
  await set(ref(db, 'publicIndex/tables/' + code), true);
  await setCurrentRoom(session.uid, code);
  enterTable(code);
}

// A new public blackjack table at the given stakes (an index into
// TABLE_STAKES), and a seat at it: the table picker's empty tables.
export async function newPublicBlackjackTable(tierIndex, seat = null) {
  const stakes = TABLE_STAKES[Math.max(0, Math.min(TABLE_STAKES.length - 1, tierIndex))];
  const room = emptyPublicRoom(stakes, randomFelt());
  await set(ref(db, 'rooms/' + room.code), room);
  await set(ref(db, 'publicIndex/tables/' + room.code), true);
  await joinSpecificPublicTable(room.code, seat);
}
// `seat`: the chair chosen in the table picker, taken if it is still free.
export async function joinSpecificPublicTable(code, seat = null) {
  formError = '';
  const chips = (await ensureAccount(session.uid, session.name)).chips;
  const key = safeKey(session.uid);
  const result = await runTransaction(ref(db, 'rooms/' + code), (current) => {
    if (!current) return current;
    const count = Object.keys(current.players || {}).length;
    if (!(current.players && current.players[key]) && count >= MAX_PUBLIC_SEATS) return;
    seatPlayerIn(current, chips);
    if (seat !== null) moveToSeat(current, session.uid, seat);
    return current;
  });
  if (result.committed && result.snapshot.exists()) {
    await setCurrentRoom(session.uid, code);
    enterTable(code);
  } else {
    formError = 'That table just filled up — pick another.';
    render();
    loadLobby();
  }
}

export async function leaveTable() {
  closeRules();
  const code = session.code;
  const key = safeKey(session.uid);
  const wasPublic = session.room && session.room.isPublic;
  if (session.room && session.room.offline) {
    if (OfflineBJ.isOfflineBlackjack(session.room)) OfflineBJ.leave();
    else if (Roulette.isPracticeRoulette(session.room)) Roulette.stopPractice();
    else if (Craps.isPracticeCraps(session.room)) Craps.stopPractice();
    else if (Baccarat.isPracticeBaccarat(session.room)) Baccarat.stopPractice();
    else if (Slots.isSlots(session.room)) Slots.leave();
    else if (Crash.isCrash(session.room)) Crash.leave();
    else if (TeenPatti.isTeenPatti(session.room)) TeenPatti.leave();
    else if (Rummy.isRummy(session.room)) Rummy.leave();
    else Offline.leavePractice();
    const playedReal = Slots.isSlots(session.room) || Crash.isCrash(session.room) || TeenPatti.isTeenPatti(session.room) || Rummy.isRummy(session.room);
    session.code = null; session.room = null; session.screen = 'home';
    // The salon plays on your real chips: broke, and the house tops you up.
    if (playedReal && restakeIfBroke()) formNotice = RESTAKED;
    updateHash(); render();
    loadLobby();
    return;
  }
  if (isBjTournament(session.room)) {
    await BJT.leaveBj(code);
    await setCurrentRoom(session.uid, null);
    if (roomUnsub) { roomUnsub(); roomUnsub = null; }
    clearTick();
    session.code = null; session.room = null; session.screen = 'home';
    updateHash(); render();
    loadLobby();
    return;
  }
  if (session.room && (session.room.game === 'roulette' || session.room.game === 'baccarat' || session.room.game === 'craps')) {
    // Stop listening first, so getting up is not taken for being removed.
    if (roomUnsub) { roomUnsub(); roomUnsub = null; }
    clearTick();
    if (session.room.game === 'baccarat') await Baccarat.leaveBaccarat(code);
    else if (session.room.game === 'craps') await Craps.leaveCraps(code);
    else await Roulette.leaveRoulette(code);
    await setCurrentRoom(session.uid, null);
    session.code = null; session.room = null; session.screen = 'home';
    if (restakeIfBroke()) formNotice = RESTAKED;
    updateHash(); render();
    loadLobby();
    return;
  }
  if (session.room && session.room.game === 'holdem') {
    await Poker.leavePoker(code);
    Poker.stopPoker();
    await setCurrentRoom(session.uid, null);
    if (roomUnsub) { roomUnsub(); roomUnsub = null; }
    clearTick();
    session.code = null; session.room = null; session.screen = 'home';
    updateHash(); render();
    loadLobby();
    return;
  }
  if (code && wasPublic) {
    runTransaction(ref(db, 'rooms/' + code), (current) => {
      if (!current) return current;
      if (current.players) delete current.players[key];
      current.playerOrder = (current.playerOrder || []).filter((k) => k !== key);
      current.turnOrder = (current.turnOrder || []).filter((e) => e.pid !== key);
      forgetChatIfEmpty(current);
      return current;
    }).catch(() => {});
  }
  await setCurrentRoom(session.uid, null);
  if (roomUnsub) { roomUnsub(); roomUnsub = null; }
  clearTick();
  session.code = null; session.room = null; session.screen = 'home';
  // Walking away from a table broke is the other way to end up stranded at
  // zero, since the room's own top-up only reaches players still sitting.
  if (restakeIfBroke()) formNotice = RESTAKED;
  updateHash(); render();
  loadLobby();
}

export async function giveChips(pidKey, amount) {
  amount = Math.floor(Number(amount));
  if (!amount || amount <= 0) return;
  await mutateRoom(session.code, (r) => {
    r.players[pidKey].chips += amount;
    r.log = (r.log || []).concat(r.players[pidKey].name + ' received ' + amount + ' chips.').slice(-8);
  });
}

// ---------- Lobby ----------
// An empty table waiting for its first player: dealt from its own shoe,
// open at the betting phase, with no betting clock running until someone
// actually sits down (see seatPlayerIn).
// Every table's felt is a random pick of the five.
export const randomFelt = () => FELT_THEME_KEYS[Math.floor(Math.random() * FELT_THEME_KEYS.length)];

function emptyPublicRoom(stakes, felt) {
  const tier = stakes || TABLE_STAKES[Math.floor(Math.random() * TABLE_STAKES.length)];
  const room = {
    code: genCode(), isPublic: true,
    minBet: tier.min, maxBet: tier.max,
    felt: felt || randomFelt(),
    dealerType: DEALER_KEYS[Math.floor(Math.random() * DEALER_KEYS.length)],
    players: {}, playerOrder: [],
    dealer: { hand: [], hiddenRevealed: false }, deck: [],
    phase: 'betting', turnOrder: [], currentTurnIndex: 0, dealtIn: [], round: 1,
    bettingDeadline: null, turnDeadline: null,
    chat: [], log: ['Table open — take a seat.'],
  };
  shuffleShoe(room);
  return room;
}

// Seeded tables walk the stakes ladder rather than picking at random, so a
// fresh lobby always offers a spread of limits instead of, say, five
// high-roller tables.
async function ensureOpenTables(tables) {
  const taken = new Set(tables.map((t) => t.minBet));
  const spread = TABLE_STAKES.filter((s) => !taken.has(s.min));
  // At least one table at every stakes — so a room added at the top (the
  // Royal Flush) has a table the first time the lobby is opened, even when
  // the lobby already has its minimum — and enough in all.
  const missing = Math.max(MIN_PUBLIC_TABLES - tables.length, spread.length);
  if (missing <= 0) return tables;
  const created = [];
  for (let i = 0; i < missing; i++) {
    const room = emptyPublicRoom(
      spread[i % spread.length] || TABLE_STAKES[i % TABLE_STAKES.length],
      randomFelt()
    );
    await set(ref(db, 'rooms/' + room.code), room);
    await set(ref(db, 'publicIndex/tables/' + room.code), true);
    created.push({ code: room.code, count: 0, seats: [], phase: room.phase, minBet: room.minBet, maxBet: room.maxBet, felt: room.felt });
  }
  return tables.concat(created);
}

export async function loadLobby() {
  // Back in the lobby from anywhere — a poker table, a tournament, the bar —
  // with too little to play: topped up first.
  if (session.uid && restakeIfBroke()) formNotice = RESTAKED;
  lobbyLoading = true; render();
  Leaderboard.loadLeaderboard().then(render, () => {});
  if (lobbyGame === 'home' || lobbyGame === 'leaderboard' || lobbyGame === 'slots') {
    lobbyLoading = false;
    render();
    return;
  }
  if (lobbyGame === 'craps') {
    crapsTables = await Craps.loadCrapsTables().catch(() => []);
    lobbyLoading = false;
    render();
    return;
  }
  if (lobbyGame === 'roulette') {
    rouletteTables = await Roulette.loadRouletteTables().catch(() => []);
    lobbyLoading = false;
    render();
    return;
  }
  if (lobbyGame === 'baccarat') {
    baccaratTables = await Baccarat.loadBaccaratTables().catch(() => []);
    lobbyLoading = false;
    render();
    return;
  }
  if (lobbyGame === 'holdem' || lobbyGame === 'tournaments') {
    const [poker, bj] = await Promise.all([
      Poker.loadPokerTables().catch(() => ({ tables: [], tournaments: [] })),
      lobbyGame === 'tournaments' ? BJT.loadBjTournaments().catch(() => []) : Promise.resolve(bjTournaments),
    ]);
    pokerTables = poker;
    bjTournaments = bj;
    lobbyLoading = false;
    render();
    return;
  }
  await loadBlackjackTables();
  lobbyLoading = false;
  render();
}

// The public blackjack tables, with at least one open at every stakes.
export async function loadBlackjackTables() {
  try {
    const idxSnap = await get(ref(db, 'publicIndex/tables'));
    const codes = idxSnap.exists() ? Object.keys(idxSnap.val()) : [];
    const tables = [];
    for (const code of codes) {
      const snap = await get(ref(db, 'rooms/' + code));
      const r = snap.val();
      if (!r || !r.isPublic || r.game || r.tournament) continue;
      const seats = Object.values(r.players || {}).map((p) => ({ name: p.name, chips: p.chips || 0, character: p.character || null, seat: p.seat }));
      // Tables opened before stakes existed would all read as the lowest
      // tier, leaving a lobby of identical rooms — give each one a tier the
      // first time it is seen so the spread is real.
      if (!r.minBet) {
        const tier = TABLE_STAKES[tables.length % TABLE_STAKES.length];
        await set(ref(db, 'rooms/' + code + '/minBet'), tier.min);
        await set(ref(db, 'rooms/' + code + '/maxBet'), tier.max);
        r.minBet = tier.min; r.maxBet = tier.max;
      }
      if (!r.felt) {
        r.felt = randomFelt();
        await set(ref(db, 'rooms/' + code + '/felt'), r.felt);
      }
      if (!r.dealerType) {
        r.dealerType = DEALER_KEYS[tables.length % DEALER_KEYS.length];
        await set(ref(db, 'rooms/' + code + '/dealerType'), r.dealerType);
      }
      const { min, max } = stakesFor(r);
      tables.push({ code, count: seats.length, seats, phase: r.phase, minBet: min, maxBet: max, felt: r.felt });
    }
    tables.sort((a, b) => b.count - a.count);
    lobbyTables = await ensureOpenTables(tables);
    return lobbyTables;
  } catch (e) { lobbyTables = []; return lobbyTables; }
}

// ---------- Round flow ----------
export async function startRound() { await mutateRoom(session.code, (r) => startRoundLogic(r)); }
export async function dealCards() { await mutateRoom(session.code, (r) => dealRoundCards(r)); }

export async function placeBet(amount) {
  await mutateRoom(session.code, (r) => { applyBet(r, safeKey(session.uid), amount); });
  pendingBet = 0;
}
export async function takeInsurance(yes) {
  await mutateRoom(session.code, (r) => { applyInsurance(r, safeKey(session.uid), yes); });
}
export async function surrender() {
  await mutateRoom(session.code, (r) => { applySurrender(r, safeKey(session.uid)); });
}

export async function sitOutRound() {
  await mutateRoom(session.code, (r) => {
    const key = safeKey(session.uid);
    const p = r.players[key];
    if (!p || p.status !== 'betting') return;
    p.status = 'sitout';
    r.log = (r.log || []).concat(p.name + ' sits this round out.').slice(-8);
    checkAutoDeal(r);
  });
}

// ---------- Chip selector ----------
export function addChipToBet(value) {
  const key = safeKey(session.uid);
  const me = session.room && session.room.players[key];
  if (!me) return;
  if (pendingBet + value > me.chips) return;
  pendingBet += value;
  render();
}
export function clearPendingBet() { pendingBet = 0; render(); }
export function repeatPendingBet() {
  const key = safeKey(session.uid);
  const me = session.room && session.room.players[key];
  if (!me || !me.lastBet) return;
  pendingBet = Math.min(me.lastBet, me.chips);
  render();
}
export async function confirmPendingBet() {
  if (pendingBet <= 0) return;
  await placeBet(pendingBet);
}
export function syncPendingBetRound(round) {
  if (pendingBetRound !== round) { pendingBet = 0; pendingBetRound = round; }
}
export function setPendingBetClamped(max) {
  if (pendingBet > max) pendingBet = max;
}

export { chipLadderForTable, stakesFor };

export async function hit() { await mutateRoom(session.code, (r) => { applyHit(r, safeKey(session.uid)); }); }
export async function stand() { await mutateRoom(session.code, (r) => { applyStand(r, safeKey(session.uid)); }); }
export async function doubleDown() { await mutateRoom(session.code, (r) => { applyDouble(r, safeKey(session.uid)); }); }
export async function splitHand() { await mutateRoom(session.code, (r) => { applySplit(r, safeKey(session.uid)); }); }
