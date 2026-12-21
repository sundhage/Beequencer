// Lists the demo patterns in web/demos/ for the app's Demo popup.
// A static host can't list a folder, so this writes web/demos/index.json:
//   [{ "file": "acid-loop.json", "title": "Acid loop", "description": "…" }]
// The title is the pattern's "title" field if it has one, otherwise the file
// name ("02-acid-loop.json" -> "Acid loop"; a leading number only sorts).
// Files are listed in file-name order.
//
// Usage: node scripts/demos-index.mjs [folder]   (default: web/demos)
// The GitHub workflow runs it before publishing; serve.mjs builds the same list
// on the fly.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function titleFromFile(file) {
  const base = file.replace(/\.json$/i, '').replace(/^\d+[-_ .]*/, '').replace(/[-_]+/g, ' ').trim();
  return base ? base[0].toUpperCase() + base.slice(1) : file;
}

export async function buildDemoIndex(dir) {
  let files = [];
  try { files = await readdir(dir); } catch { return []; }
  const out = [];
  for (const file of files.filter(f => /\.json$/i.test(f) && f !== 'index.json').sort()) {
    let data = null;
    try { data = JSON.parse(await readFile(join(dir, file), 'utf8')); } catch { continue; } // skip broken files
    if (!data || !Array.isArray(data.cells)) continue;                                      // not a pattern
    const entry = { file, title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : titleFromFile(file) };
    if (typeof data.description === 'string' && data.description.trim()) entry.description = data.description.trim();
    out.push(entry);
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'demos');
  const list = await buildDemoIndex(dir);
  await writeFile(join(dir, 'index.json'), JSON.stringify(list, null, 2) + '\n');
  console.log(`demos/index.json: ${list.length} demo${list.length === 1 ? '' : 's'}`);
}
