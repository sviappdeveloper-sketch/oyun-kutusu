# Architecture — Oyun Kutusu

> Owned by the architect (Claude). Implementers (Gemini) read this, but do not edit it.
> Detailed history and current state: `CLAUDE.md` (Turkish).

## Purpose
Family-friendly party game box: 40 pass-and-play games on one phone (hidden roles, party cards, family questions, Islamic quiz, game-night classics). Clean content, suitable for families.

## Platforms and technology
- One web game (`public/index.html`, vanilla HTML/CSS/JS, no build step) shared by web, Android and iOS.
- Android: Java WebView wrapper, package `com.sviapp.oyunkutusu`, app name "Oyun Kutusu". Same pattern as `sviappdeveloper-sketch/top-potada/android` (reference only, do not modify that repo).
- iOS: Swift WebView wrapper (XcodeGen), bundle id `com.sviapp.oyunkutusu`. Same pattern as top-potada `ios/`.
- Firebase (new project, to be created by the owner): Authentication only for now.
- AdMob for ads. Until the owner supplies real IDs, use Google's official test ad unit IDs.

## Repository layout
- `public/index.html` — the whole game. Edit surgically, never regenerate.
- `android/` — Android wrapper (loads `public/` from bundled assets).
- `ios/` — iOS wrapper.
- `.github/workflows/` — build workflows (added by tasks that explicitly ask for it).
- `play-store/`, `app-store/` — store material (later).

## Native ↔ web bridge
The page talks to the native wrapper only through `window.OyunKutusuNative` (injected by the wrapper) and receives callbacks through `window.okNative(event, dataJson)`.
- The page must keep working in a normal browser when the bridge is missing (feature-detect).
- Android back button: the wrapper calls `history.back()` in the WebView when `canGoBack()`; the page already uses `location.hash` screens (`#ana`, `#oyunlar`, `#daha`, `#oyun`). On `#ana` the page shows "Çıkmak için tekrar geri bas" and a second back within 2.2 s exits. When the page asks to exit (history reaches the start), the wrapper finishes the activity.

## Sign-in (planned)
- Options: Google, e-mail/password, Apple, guest. Guest is the default; all games work without an account.
- Google sign-in must be native (Google blocks OAuth inside WebViews), then passed to Firebase Auth. Apple sign-in native on iOS.
- Account data for now: display name, favourites, player list (synced when signed in, localStorage when guest).

## Ads (reusable module, planned)
- No banner ads (owner's decision 2026-12-08). The banner code stays in AdManager but is off by default.
- Interstitial at most once every 3 finished games and never more than once per 3 minutes.
- Rewarded ads: "3 reklam izle, 30 dakika reklamsız oyna". The user watches 3 rewarded ads in a row; after the third completed reward, all ads are off for 30 minutes (timestamp stored natively, survives restarts). Progress (0/3, 1/3, 2/3) is shown on the page.
- The ad logic lives in a self-contained native class (`AdManager` on Android, `AdManager.swift` on iOS) plus a small JS helper, so it can be copied to other Svi App Developer apps.

## Online rooms (multi-phone play)
Players can also play with each phone as its own controller: one phone hosts, the others join, everyone acts on their own phone.
- Backend: Firebase **Realtime Database** (low latency, presence via `onDisconnect`) in the Oyun Kutusu Firebase project. Firebase **Anonymous Auth** gives every guest a uid; signed-in users (issue #4) reuse their uid.
- The host phone is the authority: it deals roles, advances phases and computes results. No Cloud Functions.
- Room visibility types (chosen on creation):
  - **Özel** (default): unlisted, join by 5-character code only.
  - **Açık**: listed publicly in the main-menu **"Oyun Odaları"** screen (`/lobbies/{code}`); anyone can join.
  - **Şifreli**: listed in **"Oyun Odaları"** with a lock icon (🔒); requires a 4-digit password chosen by the host.
- Flow: "Telefonlarla Oyna" → host creates a room (Özel / Açık / Şifreli, 5-character code + share link `sviapp.com/oyun-kutusu/oda/<code>`) or others browse **"Oyun Odaları"** / enter the code → lobby shows names and online dots → host picks an online-capable game and starts → late joiners wait read-only until the game ends → at the end everyone returns to the lobby.
- Limits: 2–12 players per room (Kızma Birader 2–4). Rooms and `/lobbies` entries are deleted 3 hours after the last activity (`tool/oda_temizlik.py`).
- Public lobby index (`/lobbies/{code}`, Açık & Şifreli rooms only; Özel never written here):
  - `{title, type ("acik"|"sifreli"), game, players, max, inGame, createdAt, updatedAt}`
  - Readable by signed-in users (including Anonymous Auth); writable only by the room host, validated in `database.rules.json`, and removed when the room closes or expires.
- Data (`/rooms/{code}`):
  - `meta`: `{host, game, phase, round, visibility, createdAt, updatedAt, lastRanking, wins}`
  - `lock`: `{hash}` — SHA-256 hex of `code + password` for Şifreli rooms. **`.read: false`** so no client can read the hash; host writes once on creation. Joining clients first write the matching hash to `joinkeys/{uid}` (`.read: false`, write allowed only if it equals `lock/hash`); the `players/{uid}` create rule then requires `joinkeys/{auth.uid} === lock/hash`. The hash is never stored in the readable `players` node.
  - `kicked/{uid}`: written by host on kick; `database.rules.json` blocks kicked UIDs from rejoining `players/{uid}`.
  - `players/{uid}`: `{name, color, joinedAt, online, waiting}` — player names limited to 16 chars and passed through a Turkish/English bad-word filter; public rooms include a `"Bildir"` (`mailto:iletisim@sviapp.com`) report action.
  - `secret/{uid}`: that player's role / word / number — readable only by that uid (and writable by the host).
  - `state`: public game state (timer end time, board, revealed results).
  - `input/{uid}`: each player's vote / answer / move for the current round (player writes own, host reads all).
- Presence: `players/{uid}/online` with `onDisconnect`; if the host disconnects for 20 s, the earliest-joined online player becomes host.
- Security rules must enforce the read/write limits above; rules changes are deployed only after the architect's review and the owner's approval.
- Online-capable games:
  - Hidden roles: Sahtekar, Zaman Sahtekarı, Casus, Taklitçi, Uydurma Hikâye, 1’den 10’a, Kurt ve Çoban (phone is the narrator), Göz Kırpan Hırsız.
  - Votes and answers: Kim Daha Olası?, Hangisini Seçerdin?, Doğru mu Uydurma mı?, İslami Bilgi Yarışması, Kaç Tahmin?, Komedi Ustası, Kelime Büyücüsü.
  - Turn-based board: Kızma Birader (each player moves only their own colour).
  - All other games stay single-phone (pass-and-play).
- The single-phone versions must keep working offline and without an account.

## Build and release
- Android: GitHub Actions builds a debug APK as an artifact on pushes to `main` that touch `android/**` or `public/**`. Signed release builds and Play upload come later and are done deliberately by the architect with the owner's approval.
- iOS: via Codemagic / TestFlight later.
- Version numbers are changed only by the architect.

## Product requirements (must not regress)
- 40 games, all playable offline, Turkish UI, vintage card-paper design (Caveat Brush + Patrick Hand fonts).
- Main menu: Oyunlar, Rastgele Oyna, Arkadaşınla Oyna, Daha Fazla.
- Games screen: card carousel with side peeks, list view, search, favourites.
- Swipe cards left/right in games; tap to flip hidden cards.
- "Alnındaki Ne?": landscape layout, tilt up = correct, tilt down = pass, tap halves as fallback.
- No content about music, dating, fortune-telling or alcohol.

## Decisions
- Wrap the existing page instead of rewriting in Flutter (owner's choice, 2026-12-08).
- Package / bundle id `com.sviapp.oyunkutusu` (owner's choice, 2026-12-08).
- Stores: Google Play and App Store.
