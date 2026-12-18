// Deleting an account, from inside the app (Settings → Delete account), as
// Google Play and the App Store require of any app where accounts can be
// made. The player confirms who they are once more (Google, or their
// password), then everything kept under their account is removed from the
// database (chips, level, profile, friends, requests, messages, their place
// on the leaderboard) and the sign-in itself is deleted. A guest's account
// has no sign-in to confirm, so it is simply removed.

import {
  GoogleAuthProvider, EmailAuthProvider, reauthenticateWithCredential,
  reauthenticateWithPopup, deleteUser, signOut,
} from 'firebase/auth';
import { ref, get, remove } from 'firebase/database';
import { auth, db } from '../firebase/config.js';
import { IN_APP } from '../platform.js';
import { safeKey } from './roomLogic.js';
import { stopSocial, threadId } from './social.js';

// 'google', 'password' or 'guest': how this account signs in.
export function signInKind() {
  const u = auth.currentUser;
  if (!u || u.isAnonymous) return 'guest';
  const ids = (u.providerData || []).map((p) => p.providerId);
  if (ids.includes('password')) return 'password';
  return 'google';
}

async function confirmIdentity(user, password) {
  const kind = signInKind();
  if (kind === 'guest') return;
  if (kind === 'password') {
    if (!password) throw Object.assign(new Error('Enter your password.'), { friendly: true });
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    return;
  }
  if (IN_APP) {
    const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
    const result = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true });
    const idToken = result && result.credential && result.credential.idToken;
    if (!idToken) throw new Error('No Google token');
    await reauthenticateWithCredential(user, GoogleAuthProvider.credential(idToken));
  } else {
    await reauthenticateWithPopup(user, new GoogleAuthProvider());
  }
}

function friendlyError(e) {
  if (e && e.friendly) return e.message;
  const code = String((e && (e.code || e.message)) || '');
  if (/wrong-password|invalid-credential|invalid-login/.test(code)) return 'That password is not right. Please try again.';
  if (/user-mismatch/.test(code)) return 'Please confirm with the same Google account you play with.';
  if (/cancel|closed|abort/i.test(code)) return 'Deletion was cancelled. Your account has not been changed.';
  if (/network/.test(code)) return 'No connection. Please try again when you are online.';
  return 'Your account could not be deleted. Please try again, or write to feedback@nvgrcasino.com.';
}

// Resolves when the account is gone; throws an Error whose message can be
// shown to the player when it could not be deleted.
export async function deleteMyAccount(password) {
  const user = auth.currentUser;
  if (!user) throw new Error('You are not signed in.');
  try {
    await confirmIdentity(user, password);
  } catch (e) {
    throw new Error(friendlyError(e));
  }

  const me = safeKey(user.uid);
  stopSocial();
  // Friends first, while the list can still be read: their side of the
  // friendship and the conversations with them.
  const friendKeys = await get(ref(db, 'friends/' + me)).then((s) => Object.keys(s.val() || {})).catch(() => []);
  const paths = [
    ...friendKeys.map((k) => `friends/${k}/${me}`),
    ...friendKeys.map((k) => `dms/${threadId(me, k)}`),
    `friends/${me}`, `friendRequests/${me}`, `dmInbox/${me}`,
    `rooms/LEADERBOARD/${me}`, `profiles/${me}`, `users/${me}`, `accounts/${me}`,
  ];
  await Promise.allSettled(paths.map((p) => remove(ref(db, p))));

  try {
    await deleteUser(user);
  } catch (e) {
    // The data is already gone; a guest sign-in that will not delete is
    // left empty and signed out.
    if (signInKind() !== 'guest') throw new Error(friendlyError(e));
    await signOut(auth).catch(() => {});
  }
  try {
    Object.keys(localStorage).filter((k) => k.startsWith('nvgr-') && k.includes(me)).forEach((k) => localStorage.removeItem(k));
  } catch { /* private storage */ }
  if (IN_APP) import('@capacitor-firebase/authentication').then(({ FirebaseAuthentication }) => FirebaseAuthentication.signOut()).catch(() => {});
}
