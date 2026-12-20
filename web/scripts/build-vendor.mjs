// Rebuilds web/vendor/trystero.js, the one third-party networking file the game loads.
// Run from web/: npm run vendor
//
// Trystero (MIT, https://github.com/dmotz/trystero) connects players directly over WebRTC.
// The bundle holds two of its signaling strategies:
//  - joinNostr: free public Nostr relays (what real players use, no accounts)
//  - joinWsRelay: a self-hosted WebSocket relay, used by the local multiplayer tests
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const version = JSON.parse(readFileSync('node_modules/trystero/package.json', 'utf8')).version;
const license = readFileSync('node_modules/trystero/LICENSE', 'utf8').trim();

await build({
  stdin: {
    contents: `
      export { joinRoom as joinNostr, getRelaySockets, defaultRelayUrls } from '@trystero-p2p/nostr';
      export { joinRoom as joinWsRelay } from '@trystero-p2p/ws-relay';
    `,
    resolveDir: process.cwd(),
    sourcefile: 'trystero-entry.js',
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  banner: { js: `/* Trystero ${version} (bundled for Cabin Fever by scripts/build-vendor.mjs)\n${license}\n*/` },
  outfile: 'vendor/trystero.js',
  metafile: true,
}).then((r) => {
  const out = Object.values(r.metafile.outputs)[0];
  console.log(`vendor/trystero.js ${(out.bytes / 1024).toFixed(0)} KB (Trystero ${version})`);
});
