# Cabin Fever website and Meta Quest store app

The game is published at **https://darkknight546.github.io/Cabin-Fever/**. The Meta Quest store
version is a small Android app that opens that same website, so **every change merged into `main`
reaches players** (in the browser and in the store app) without a new store submission.

## How the website is built

`.github/workflows/pages.yml` runs on every push to `main`:

1. runs the game's tests (`web/`, `npm test`); a failing test stops the deploy and the site keeps
   the previous version,
2. runs `node store/build-site.mjs web _site`, which copies `web/` as it is and adds the files in
   `store/site/`,
3. publishes `_site` to GitHub Pages. It is live a minute or two after the push.

Files added from `store/site/` (the game in `web/` never has to know about them):

| File | What it does |
| --- | --- |
| `manifest.webmanifest` | Web app manifest: name, icons, start URL (`./?source=pwa`), colours. Meta's packaging tool reads it. |
| `icons/` | App icons (192, 512 and a maskable 512). Drawn by `store/tools/make-icons.py`. |
| `pwa.js` | Registers the service worker. In the installed Quest app it starts VR straight away, because Meta wants WebXR store apps to open in VR with no 2D page. It uses `window.cabinFever.enterVR()` if the game provides it, otherwise it presses `#enter-vr`. |
| `sw.js` | Service worker. Network first for everything, so players always get the newest version when online and everyone in a room runs the same build; its cache is only a backup for opening the game offline. |
| `offline.html` | Shown when there's no connection and nothing cached. |
| `privacy.html` | Privacy policy. The store listing needs its URL: https://darkknight546.github.io/Cabin-Fever/privacy.html |

`build-site.mjs` also adds four tags to the head of `index.html` (manifest, theme colour, icon,
`pwa.js`) and writes `version.json` with the commit that was deployed, which is handy for checking
what is live.

Build and look at the site locally:

```sh
node store/build-site.mjs web _site
npx serve _site      # then open the printed address
```

## The Meta Quest store app

The store app is an Android APK made with Meta's fork of Bubblewrap (`@meta-quest/bubblewrap-cli`).
It opens `https://darkknight546.github.io/Cabin-Fever/?source=pwa` in immersive mode, so it starts
straight in VR. It only has to be rebuilt to change the app's name, icon, web address, permissions
or version number.

| File | What it does |
| --- | --- |
| `quest/twa-manifest.json` | The app's settings: package `io.github.darkknight546.cabinfever`, name, icon, start URL, immersive mode, version code and name, and the SHA-256 fingerprint of the signing key. |
| `quest/patch-android.mjs` | Edits the Android project Bubblewrap generates so it passes Meta's checks: target SDK 34, minimum 32, 64-bit ARM code only, Quest 2, Pro, 3 and 3S listed, head tracking required, no notification permission, no hand tracking (the game needs controllers), installs anywhere, launcher hidden from recents. |
| `../.github/workflows/quest-apk.yml` | "Build Quest app (unsigned)". Runs on pushes that touch `store/quest/`, or by hand from the Actions tab. Builds the APK with the icons in `site/icons/` at that commit, checks what it declares against Meta's rules, and attaches it unsigned to the draft release `quest-apk-draft`. |
| `quest/sign-apk.sh` | Signs that APK with the release key (v1, v2 and v3 signatures) and checks that the certificate matches `twa-manifest.json`. |
| `quest/build-apk.mjs` | Builds and signs in one step on a computer, with Bubblewrap's own JDK and Android SDK. |

To release a new version of the app:

1. Raise `appVersionCode` (every upload to Meta needs a higher one) and `appVersion` in
   `quest/twa-manifest.json`, and push.
2. Download `cabin-fever-quest-v<N>-unsigned.apk` from the draft release `quest-apk-draft`.
3. Sign it (on Ubuntu, `apt-get install apksigner zipalign` first):
   `store/quest/sign-apk.sh cabin-fever-quest-v<N>-unsigned.apk cabin-fever-quest-v<N>.apk path/to/cabin-fever-release.keystore`
4. Upload the signed APK to a release channel in the Meta Horizon developer dashboard.

**Never commit the keystore or its password.** The package name and the signing key can never
change: the store would treat the app as a different one, and the ownership proof below would stop
matching.

## Ownership proof

Meta's headset only opens the app in VR when `https://darkknight546.github.io/.well-known/assetlinks.json`
names the app and its signing key. That address is the root of the `darkknight546.github.io`
repository, so `user-site/` holds a copy of that repository's files (see `user-site/README.md`).
Change both together if the key ever changes.

## Store art

- The icon shows the Stilt peeking out from behind a tree, its long fingers around the bark.
  `node store/tools/keyart/render.mjs --icon` renders that picture from the game's model
  (`tools/keyart/icon.js`) into `tools/icon/`, which is only needed when the Stilt changes.
  `python3 store/tools/make-icons.py` then makes the website and app icons in `site/icons/`, and
  the store icon and the two layers of the spatialized icon in `listing/art/`. Needs Pillow. The
  next Quest app build picks up the new icon.
- `tools/keyart/` renders the cover images from the game's own models and textures: a Hollow behind
  a tree, caught in a flashlight, with the lit cabin behind it. Needs `npm ci` in `web/`, Playwright
  with Chromium, and Pillow.

  ```sh
  node store/tools/keyart/render.mjs        # the five scenes, without the title
  python3 -I store/tools/keyart/finish.py   # adds the title, writes the store PNGs and the logo
  ```

  Both print where their files went. `render.mjs --kit <folder>` renders another copy of the art,
  such as the PS1 style kit, to try models before they are in the game. The title font is Special
  Elite (Apache 2.0, in `tools/fonts/`). Meta's rules: each branded image shows the app's exact
  title, away from the corners, with no other text; `finish.py` refuses a title that reaches a
  corner. Render the covers again whenever the monsters or the cabin change, so the store matches
  the game.

## Rules for game code (so the store app keeps working)

- Keep asset paths relative (`assets/...`), since the site lives under `/Cabin-Fever/`.
- Keep `#enter-vr` (or `window.cabinFever.enterVR()`) working: the store app uses it to enter VR on launch.
- Everything needed to play must be reachable from inside VR; the store app never shows the 2D menu.
- Ask for the microphone from inside VR as well as from the menu.
