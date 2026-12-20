#!/usr/bin/env node
// Builds the website that GitHub Pages serves (and that the Meta Quest store app opens).
//
//   node store/build-site.mjs [gameDir=web] [outDir=_site]
//
// It copies the game from web/ as it is, adds the web-app files from store/site/ (manifest,
// icons, service worker, pwa.js, privacy policy, offline page) and adds four tags to the head of
// index.html. The game's own files are never changed in the repository, so the game can keep being
// developed (and published elsewhere) without knowing about the store.
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const gameDir = resolve(process.argv[2] ?? 'web');
const outDir = resolve(process.argv[3] ?? '_site');
const storeSiteDir = join(here, 'site');

// Development-only files that players never need.
const SKIP = new Set(['node_modules', 'test', 'package.json', 'package-lock.json']);

function keep(src) {
  const rel = relative(gameDir, src);
  if (rel === '') return true;
  return !rel.split(sep).some((part) => SKIP.has(part) || part.startsWith('.'));
}

async function filesUnder(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await filesUnder(full));
    else out.push(full);
  }
  return out;
}

if (!existsSync(join(gameDir, 'index.html'))) {
  throw new Error(`No index.html in ${gameDir}`);
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
await cp(gameDir, outDir, { recursive: true, filter: keep });

// Add the web-app files. If the game ever ships a file with the same name, the game's wins.
for (const src of await filesUnder(storeSiteDir)) {
  const rel = relative(storeSiteDir, src);
  const dest = join(outDir, rel);
  if (existsSync(dest)) {
    console.warn(`warning: web/${rel.split(sep).join('/')} already exists, keeping the game's copy`);
    continue;
  }
  await mkdir(join(dest, '..'), { recursive: true });
  await cp(src, dest);
}

// Stamp the service worker with this build, so every deploy installs a fresh one.
const buildId = (process.env.GITHUB_SHA ?? '').slice(0, 12) || Date.now().toString(36);
const swPath = join(outDir, 'sw.js');
await writeFile(swPath, (await readFile(swPath, 'utf8')).replaceAll('__BUILD_ID__', buildId));

// Check the manifest and the icons it names.
const manifest = JSON.parse(await readFile(join(outDir, 'manifest.webmanifest'), 'utf8'));
for (const icon of manifest.icons ?? []) {
  if (!existsSync(join(outDir, icon.src))) throw new Error(`manifest icon missing: ${icon.src}`);
}

// Add the web-app tags to the page head, skipping any the game already has.
const indexPath = join(outDir, 'index.html');
let html = await readFile(indexPath, 'utf8');
if (!html.includes('</head>')) throw new Error('index.html has no </head> to add the web-app tags to');
const tags = [];
if (!/rel=["']?manifest/i.test(html)) tags.push('<link rel="manifest" href="manifest.webmanifest">');
if (!/name=["']?theme-color/i.test(html)) tags.push(`<meta name="theme-color" content="${manifest.theme_color ?? '#000000'}">`);
if (!/rel=["']?icon/i.test(html)) tags.push('<link rel="icon" href="icons/icon-192.png">');
if (!html.includes('src="pwa.js"')) tags.push('<script type="module" src="pwa.js"></script>');
html = html.replace('</head>', `<!-- added by store/build-site.mjs -->\n${tags.join('\n')}\n</head>`);
await writeFile(indexPath, html);

await writeFile(join(outDir, 'version.json'), JSON.stringify({
  build: buildId,
  commit: process.env.GITHUB_SHA ?? null,
  built: new Date().toISOString(),
}, null, 2) + '\n');

let bytes = 0;
const files = await filesUnder(outDir);
for (const f of files) bytes += (await stat(f)).size;
console.log(`Built ${relative(process.cwd(), outDir) || '.'}: ${files.length} files, ${(bytes / 1048576).toFixed(1)} MB, build ${buildId}`);
