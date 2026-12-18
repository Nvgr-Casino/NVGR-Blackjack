# NVGR Casino on Google Play: submission kit

Everything Play Console asks for, ready to paste or upload, in the order the
console asks for it.

| | |
|---|---|
| App name | NVGR Casino |
| Package name | `com.nvgr.casino` (cannot change after the first upload) |
| Category | Game → Casino |
| Price | Free |
| Upload file | `NVGR-Casino-1.0.<n>.aab`: in GitHub → Actions → newest "Android APK" run → Artifacts → **NVGR-Casino-play** |
| Privacy policy | https://nvgrcasino.com/privacy.html |
| Account deletion | https://nvgrcasino.com/delete-account.html |
| Website | https://nvgrcasino.com |
| Contact email | feedback@nvgrcasino.com (make sure this mailbox really receives mail) |

---

## 1. Things only you can do

1. **Create the Google Play developer account** at https://play.google.com/console/signup
   * One-time fee: 25 USD. You also verify your identity with a government ID, a phone number and an email address.
   * **Personal account:** fastest to open. However, Google makes a new personal account run a **closed test with at least 12 testers for 14 days in a row** before it can publish to everyone (see step 4).
   * **Organisation account:** needs a registered business and a free D-U-N-S number, which can take a few weeks to obtain. It skips the 12-tester rule and shows a company name as the developer.
2. **Create the app** in Play Console: name *NVGR Casino*, Game, Free. Accept the declarations.
3. **Play App Signing:** keep the default ("Google generates and protects the app signing key"). The bundle the build makes is signed with your existing key, which becomes the *upload key*.
4. **Closed test (personal accounts):**
   * Make a Google Group (or an email list) with 12+ friends and family who use Android.
   * Upload the .aab to *Testing → Closed testing* and add the list.
   * Ask everyone to opt in through the link and keep the app installed for 14 days.
   * Then apply for production access from the Dashboard.
5. **Firebase, after the first upload (or Google sign-in will fail in the Play version):**
   * Play Console → *Test and release → App integrity → App signing*: copy the **SHA-1** and **SHA-256** of the *App signing key certificate*.
   * Firebase console → project *table-stakes-blackjack* → Project settings → Android app `com.nvgr.casino` → **Add fingerprint**, and paste both.
   * Download the new `google-services.json` and replace `android/app/google-services.json`. (Or send it to Claude to commit.)
6. **Optional: guest play.**
   * Firebase console → Authentication → Sign-in method → enable **Anonymous**.
   * Then set `GUEST_PLAY = true` in `src/app/screens/auth.js`. The "Play as guest" button is hidden until this is done, because it showed an error.

---

## 2. Main store listing

**App name** (30 max)
```
NVGR Casino
```

**Short description** (80 max)
```
A royal 3D casino: Blackjack, Teen Patti, Rummy, Poker and more. Virtual chips.
```

**Full description** (4000 max)
```
Step into NVGR Casino, a private high-rise casino rendered in full 3D, and take your seat at the table.

Real tables, real dealers, real rules. Cards slide across felt, chips stack in front of you, and the city glitters through the windows behind the dealer. Play with friends at a private table, or join a public table with players from around the world.

THE GAMES
• Blackjack: classic rules with doubling, splitting, insurance and surrender, at tables for every stake, plus tournaments.
• Teen Patti: play blind or seen, chaal, raise, side show and show, at a royal table with up to five players.
• Rummy: 13-card Indian Rummy with printed and wild jokers. Arrange pure and impure sequences and sets, then declare.
• Texas Hold'em Poker: cash tables and tournaments with full betting rounds.
• Roulette: a polished European wheel with every inside and outside bet.
• Baccarat, Craps and Slots: the full casino floor.
• Liftoff: watch the shuttle climb past the Moon, Mars, Jupiter and Saturn, and cash out before it breaks up.

PLAY TOGETHER
• Private tables with an invite code for friends and family.
• Table chat and optional voice chat with the players at your table.
• Friends, profiles, levels and a leaderboard.

EVERY DAY
• Daily bonus chips, with a bigger bonus for every day in a row.
• Level up as you play and collect a gift at every new level.

FAIR AND FREE
NVGR Casino is free to play with virtual chips. There is no real-money gambling: chips have no cash value and can never be exchanged for money or prizes. Your account and chips follow you from phone to tablet to the website at nvgrcasino.com.

NVGR Casino is intended for players aged 18 and over. Practice or success at social casino games does not imply future success at real-money gambling.
```

**Graphics** (in this folder)
* App icon: `icon-512.png` (512 × 512)
* Feature graphic: `feature-graphic-1024x500.jpg`
* Phone screenshots: everything in `screenshots/` (1920 × 1080, 8 images, in order). Use the same 8 for 7-inch and 10-inch tablets.

**Tags:** Casino, Card, Poker, Blackjack, Rummy.

---

## 3. App content (Policy → App content)

| Section | Answer |
|---|---|
| Privacy policy | `https://nvgrcasino.com/privacy.html` |
| Ads | **No**, the app does not contain ads |
| App access | **All functionality is available without special access.** Reviewers sign in with any Google account, or create an email account on the sign-in screen (if Google asks for credentials, make a test email account and enter it here) |
| Content rating | See section 4 |
| Target audience | **18 and over** only. Not appealing to children: No |
| News app | No |
| COVID-19 apps | No |
| Data safety | See section 5 |
| Government app | No |
| Financial features | None |
| Health | None |
| Account deletion | Yes, accounts can be created. Deletion link: `https://nvgrcasino.com/delete-account.html`. Deletion is also in the app: Settings → Delete account |

---

## 4. Content rating questionnaire (IARC)

* Category: **Game** (Casino / card games).
* Violence, fear, sexuality, language, drugs, alcohol and tobacco: **No** to all.
  * A waiter carries drinks in the background, but nobody uses alcohol in play, so answer No unless a question asks about its depiction specifically.
* **Simulated gambling: Yes.** The app simulates casino games with virtual chips, with no real money and no prizes.
* Real-money gambling: **No**.
* Users can interact or exchange content: **Yes** (text chat, voice chat, private messages, friend requests).
  * Moderation: players can stop voice and chat.
  * Reporting is in Settings.
* Shares user location: **No**.
* Digital purchases: **No** (there are none yet; change this if chip purchases are added).
* Unrestricted internet / browser: **No**.

Expect a mature or 18+ style rating in most regions, because of simulated gambling.

---

## 5. Data safety

* Does your app collect or share any of the required user data types? **Yes**
* Is all of the user data encrypted in transit? **Yes**
* Do you provide a way for users to request that their data is deleted? **Yes**

| Data type | Collected | Shared | Optional? | Purposes |
|---|---|---|---|---|
| Personal info → Name | Yes | No | Required | App functionality, Account management |
| Personal info → Email address | Yes | No | Required (Google/email sign-in) | Account management |
| Personal info → User IDs | Yes | No | Required | App functionality, Account management |
| Photos and videos → Photos | Yes | No | Optional (profile picture) | App functionality |
| Audio → Voice or sound recordings | Yes (sent live to the table) | No | Optional | App functionality |
| Messages → Other in-app messages | Yes | No | Optional | App functionality |
| App activity → In-app actions | Yes | No | Required | App functionality |
| App info and performance → Other (problem reports) | Yes | No | Optional | Analytics |
| Device or other IDs | No | | | |
| Location, Financial info, Contacts, Health, Web history | No | | | |

Notes for the form:
* Voice is processed ephemerally. It is streamed to other players at the table and never stored, so tick "processed ephemerally".
* Firebase (Google) processes data on our behalf as a service provider, which does not count as "sharing".

---

## 6. Release

1. *Test and release → Closed testing* (personal account) or *Production* (organisation account).
2. Create a release and upload the .aab.
3. Release name: `1.0.<n>`.
4. Release notes:
   ```
   NVGR Casino's first release on Google Play: Blackjack, Teen Patti, Rummy, Texas Hold'em, Roulette, Baccarat, Craps, Slots and Liftoff.
   ```
5. Countries: all countries. (Before selling chips, have a lawyer check social casino rules in your main markets.)
6. Send for review. The first review usually takes a few days and can take up to about a week.

---

## 7. What changed in the app for Google Play

* **Two builds from one code base.**
  * The website APK (flavor `site`) keeps its own updater.
  * The Play bundle (flavor `play`) has no self-updater and no `REQUEST_INSTALL_PACKAGES` permission, because Play forbids apps that update themselves.
  * CI builds both on every push.
* **Account deletion** in Settings → Delete account. It re-confirms with Google or the password, then removes:
  * the player's account, profile, friends, requests, messages and leaderboard entry;
  * the sign-in itself.
* **A public deletion page** at `/delete-account.html`, linked from the Privacy Policy and Terms.
* **18+ notice** on the sign-in screen: virtual chips only, no cash value.
* **Hidden "Play as guest" button**, because it failed while anonymous sign-in is off in Firebase.
* **Updated Privacy Policy and Terms** (18 December 2026).

## 8. Known risks to review before monetising

* **Chips are kept by the client.**
  * The database only checks that chips are a number of at least 0, so a technical player could give themselves chips.
  * That is fine while chips are free. Before selling chips, the balances should be enforced by a server (Firebase Cloud Functions, which needs the Blaze plan).
* **Liftoff's "playing" list shows simulated players.**
  * If Google, or players, ask, describe them as house players.
  * Or label the panel accordingly to avoid any "misleading" complaint.
