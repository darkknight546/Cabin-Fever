#!/usr/bin/env node
// Builds the Cabin Fever Meta Quest app (a signed APK) with Meta's Bubblewrap.
//
//   node store/quest/build-apk.mjs --keystore path/to/cabin-fever-release.keystore
//
// Options:
//   --keystore <file>      the signing key (required; keep it out of this repo)
//   --password <text>      its password; if left out, it is read from KEEP-THIS-SAFE.txt next to the
//                          keystore, or from the KEYSTORE_PASSWORD environment variable
//   --version-code <n>     the app's version number; every upload to Meta needs a higher one than the
//                          last (default: appVersionCode in twa-manifest.json)
//   --out <dir>            where to build (default: store/quest/build, which git ignores)
//
// Needs Node 18+. The first run of Bubblewrap offers to download the JDK 17 and Android SDK it uses.
// The app only opens https://darkknight546.github.io/Cabin-Fever/, so game updates never need a new
// APK: rebuild only to change the app's name, icon, web address or permissions.
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];

if (!args.keystore) {
  console.error('Usage: node store/quest/build-apk.mjs --keystore path/to/cabin-fever-release.keystore');
  process.exit(1);
}
const keystore = resolve(args.keystore);
if (!existsSync(keystore)) throw new Error(`No keystore at ${keystore}`);

let password = args.password ?? process.env.KEYSTORE_PASSWORD;
const info = join(dirname(keystore), 'KEEP-THIS-SAFE.txt');
if (!password && existsSync(info)) {
  password = (await readFile(info, 'utf8')).match(/Store password:\s*(\S+)/)?.[1];
}
if (!password) throw new Error('Give the keystore password with --password or KEYSTORE_PASSWORD');

const out = resolve(args.out ?? join(here, 'build'));
await mkdir(out, { recursive: true });

// The build folder gets its own twa-manifest.json pointing at the keystore.
const manifest = JSON.parse(await readFile(join(here, 'twa-manifest.json'), 'utf8'));
await copyFile(keystore, join(out, basename(keystore)));
manifest.signingKey.path = `./${basename(keystore)}`;
if (args['version-code']) {
  manifest.appVersionCode = Number(args['version-code']);
  if (!Number.isInteger(manifest.appVersionCode) || manifest.appVersionCode < 1) throw new Error('--version-code must be a whole number');
}
await writeFile(join(out, 'twa-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const isWindows = process.platform === 'win32';
function run(cmd, cmdArgs, env = {}) {
  console.log(`\n> ${cmd} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { cwd: out, stdio: 'inherit', shell: isWindows, env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${cmd} failed (exit ${r.status ?? r.signal})`);
}

const hasBubblewrap = spawnSync('bubblewrap', ['--version'], { shell: isWindows, encoding: 'utf8' });
if (hasBubblewrap.status !== 0) run('npm', ['install', '--global', '@meta-quest/bubblewrap-cli@1.24.1']);

run('bubblewrap', ['update', '--skipVersionUpgrade', '--manifest=twa-manifest.json']);
run('node', [join(here, 'patch-android.mjs'), out]);
run('bubblewrap', ['build', '--manifest=twa-manifest.json'], {
  BUBBLEWRAP_KEYSTORE_PASSWORD: password,
  BUBBLEWRAP_KEY_PASSWORD: password,
});

const apk = join(out, `cabin-fever-quest-v${manifest.appVersionCode}.apk`);
await copyFile(join(out, 'app-release-signed.apk'), apk);
console.log(`\nDone: ${apk}`);
console.log('Upload it in the Meta Horizon Developer Dashboard (your app > Builds or a release channel > Upload).');
