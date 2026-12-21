# darkknight546.github.io

Files for the `darkknight546.github.io` repository (the root of `https://darkknight546.github.io/`).

The Cabin Fever Quest app only starts if Meta's headset can confirm that the app and the website
belong together. It checks `https://darkknight546.github.io/.well-known/assetlinks.json` (the
website's root, not `/Cabin-Fever/`), and only the `darkknight546.github.io` repository can put a
file there.

- `.well-known/assetlinks.json` names the app (`io.github.darkknight546.cabinfever`) and the SHA-256
  fingerprint of its signing key. If the signing key ever changes, this fingerprint must change too.
- `.nojekyll` makes GitHub Pages publish the `.well-known` folder (Jekyll would skip it).
- `index.html` sends visitors of the bare address to the game.

Publish from the repository's Settings > Pages: "Deploy from a branch", branch `main`, folder `/ (root)`.
