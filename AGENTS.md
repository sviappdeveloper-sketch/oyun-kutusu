# AGENTS.md — Oyun Kutusu

You are the **implementer** for this repository (Gemini in Google Antigravity, Gemini CLI or Jules). The **architect** is Claude; the owner reviews and merges.
- The plan and design decisions live in `docs/ARCHITECTURE.md`. Read it and this file before every task.
- `CLAUDE.md` is the architect's handoff log (in Turkish). Read it for background; do not edit it.
- Tasks come as GitHub issues labelled `gemini-task`. Each issue has Goal, Context, Steps, Acceptance criteria and a "Do not" list. Follow them exactly.
- The owner does not write code. Your PR is reviewed by Claude before it is merged.

## What this app is
A family-friendly party game box: 40 pass-and-play games on one phone, Turkish UI, vintage card-paper design. One web page wrapped in Android and iOS WebViews.

## Stack and layout
- `public/index.html` — the whole game (single HTML/JS file, ~125 KB). Edit surgically.
- `android/` — Java WebView wrapper, package `com.sviapp.oyunkutusu`.
- `ios/` — Swift WebView wrapper (XcodeGen), bundle id `com.sviapp.oyunkutusu`.
- Reference implementation for wrappers: `sviappdeveloper-sketch/top-potada` (`android/`, `ios/`). Read it, never modify it.

## How to verify your change
- Open `public/index.html` in a browser: main menu, Oyunlar, a few games and the back button must work with no console errors.
- Android: `cd android && ./gradlew assembleDebug` must succeed; install the APK and check the menu, a game, the back button.

## Branch names that trigger CI (never use these)
- `main`.

## Hard rules (apply to every task)
- Do exactly what the GitHub issue asks. No unrelated refactors, renames, reformatting or "improvements".
- Never delete, hide or disable an existing feature or game unless the issue explicitly says so.
- Work on a new branch whose name starts with `gemini/`. Never push to `main`.
- One issue = one branch = one pull request. Keep the diff small.
- `public/index.html` is large: edit only the lines you need. Never regenerate or rewrite it.
- Never touch these unless the issue explicitly asks: signing keys and keystores (`*.keystore`, `*.p12`, `*.jks`, `*.enc`), `google-services.json`, `GoogleService-Info.plist`, Firebase rules, `.github/workflows/**`, `codemagic.yaml`, store metadata (`play-store/`, `app-store/`), version numbers / versionCode / build numbers, package name / bundle id.
- Never commit secrets, passwords, tokens or API keys. Use Google's official AdMob **test** IDs until the issue gives real ones.
- Each app is separate. Never change another app's repository, Firebase project, package name or store settings.
- Developer name is always exactly "Svi App Developer". Website sviapp.com, contact iletisim@sviapp.com.
- User-facing text is Turkish. Content must stay family-friendly.
- If the task is unclear, impossible, or conflicts with `docs/ARCHITECTURE.md`, do not guess: open the PR as a draft and write your question at the top of the PR description.
- Do not edit `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` or `docs/ARCHITECTURE.md`.

## Pull request format
- Title: `#<issue number>: <short summary>`
- Body: `Closes #<issue number>`, then what changed, which files, how you tested (with output), and anything left undone or risky.
