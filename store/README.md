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

## Rules for game code (so the store app keeps working)

- Keep asset paths relative (`assets/...`), since the site lives under `/Cabin-Fever/`.
- Keep `#enter-vr` (or `window.cabinFever.enterVR()`) working: the store app uses it to enter VR on launch.
- Everything needed to play must be reachable from inside VR; the store app never shows the 2D menu.
- Ask for the microphone from inside VR as well as from the menu.
