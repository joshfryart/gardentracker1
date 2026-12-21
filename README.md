# Garden Journal

An offline garden journal for Android: plants by bed, watering and feeding reminders, bloom records with
predicted bloom dates, and photo "prints" to pick for printing. The look is "Potting Bench": kraft paper,
pasted labels and a date stamp.

The app is a small Kotlin WebView shell (`android/app/src/main/java`) around a plain web app
(`android/app/src/main/assets/www`, ES modules, no build step). Everything stays on the phone: data in
IndexedDB, backups in Downloads › Garden Journal › Backups.

## Install

1. Open the newest release (or the build's artifacts) and download `garden-journal.apk`.
2. If the phone saves it as `.bin`, rename it to `.apk`.
3. Open it and allow "install unknown apps" for your browser or Files when asked.

Later updates are offered inside the app when it opens. If the repo is private, add a GitHub token
(read access to this repo's contents) under Settings › Updates.

## Build

Every push builds on GitHub Actions (`.github/workflows/build.yml`): an offline check (no remote URLs in
`www`), a Playwright smoke test that opens each screen and saves phone-size screenshots, then
`./gradlew assembleRelease`. Each build is kept as a draft release; on `main`, signed with the fixed key,
it is published as the latest release with `garden-journal.apk` and `version.json`.

Signing: repo secrets `GJ_KEYSTORE_B64` (base64 of the keystore, alias `gardenjournal`) and
`GJ_KEYSTORE_PASS`. Without them the build is debug-signed and cannot update a fixed-key install.

Locally (needs JDK 17 and the Android SDK):

```
cd android
./gradlew assembleRelease
```

Try the web app in a browser: serve `android/app/src/main/assets/www` over http (for example
`npx serve android/app/src/main/assets/www`) and open it at phone width. Smoke test:
`node tools/smoke.mjs android/app/src/main/assets/www shots` (needs `npm i playwright@1.49.1`).
