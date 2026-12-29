// Writes the sound credits on the page from the list of licences, so that nobody is left out.
// After any change to assets/audio/LICENSES.md: node scripts/sound-credits.mjs   (test/sounds.test.js looks whether that was done)
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const LIST = new URL('../assets/audio/LICENSES.md', import.meta.url), PAGE = new URL('../index.html', import.meta.url);
const plain = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One line for each recording: what it's called, where it is, and whose it is. */
export function credits(list = fs.readFileSync(LIST, 'utf8')) {
  const rows = [...list.matchAll(/^\| `[^|]+ \| (\[.+\)) \| ([^|]+) \| CC0 \|$/gm)].map(([, from, by]) => {
    const links = [...from.matchAll(/\[(.+?)\]\((https:\/\/[^)]+)\)/g)].map(([, title, url]) => `<a href="${plain(url)}">${plain(title)}</a>`);
    return `<li>${links.join(' and ')} by ${plain(by)}</li>`;
  });
  return [...new Set(rows)];
}

const START = /(<summary>Sound credits<\/summary>[\s\S]*?<ul class="credits">)[\s\S]*?(\s*<\/ul>)/;
/** The page as it is, and as it should be. */
export function page(html = fs.readFileSync(PAGE, 'utf8')) {
  if (!START.test(html)) throw new Error('there is no place for the sound credits on the page');
  return { is: html, should: html.replace(START, (_, before) => `${before}\n${credits().join('\n')}\n      </ul>`) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { is, should } = page();
  if (is !== should) fs.writeFileSync(PAGE, should);
  console.log(`${credits().length} recordings, ${is === should ? 'all there already' : 'written to index.html'}`);
}
