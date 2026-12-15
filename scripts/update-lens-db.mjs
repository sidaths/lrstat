// Usage: npm run update:lens-db [-- /path/to/lensfun.tar.gz]
// Keep lens references separate from the camera DB and the application's
// license. Only the lens review UI needs these names, never the calibrations.
import fs from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import {
  LENSFUN_TAR_URL, cleanMount, extractTarFiles, fetchBuffer, parseTagValues,
} from './update-camera-db.mjs';

const archive = process.argv[2]
  ? fs.readFileSync(process.argv[2]) : await fetchBuffer(LENSFUN_TAR_URL, 'lensfun');
const tar = gunzipSync(archive);
// Git archives carry the exact source revision in the global pax header.
const revision = tar.toString('ascii', 512, 1024).match(/comment=([a-f0-9]{40})\b/)?.[1];
if (!revision) throw new Error('Expected a Lensfun git archive with a source revision.');

// Camera maker substring rules would turn Fujian into Fujifilm.
const makers = new Map([
  ['Leica Camera AG', 'Leica'], ['Nikon Corporation', 'Nikon'],
  ['OM Digital Solutions', 'OM System'], ['Ricoh Imaging Company', 'Ricoh'],
]);
const rows = new Map();
for (const file of extractTarFiles(tar, name => /\/data\/db\/[^/]+\.xml$/.test(name))) {
  const category = file.name.split('/').pop().split('-')[0];
  const xml = file.content.replace(/<!--[\s\S]*?-->/g, '');
  for (const [, block] of xml.matchAll(/<lens\b[^>]*>([\s\S]*?)<\/lens>/gi)) {
    const maker = parseTagValues(block, 'maker').all[0];
    const brand = makers.get(maker) ?? maker;
    const { all: [model], en: [english] } = parseTagValues(block, 'model');
    if (!brand || !model || brand === 'Generic') continue;
    const mounts = parseTagValues(block, 'mount').all.map(m => cleanMount(m, category))
      .filter(m => m && m !== 'Fixed Lens');
    if (!mounts.length) continue;
    // Some files repeat a lens for different calibration cameras.
    const key = JSON.stringify([brand, model]);
    const row = rows.get(key) ?? { brand, model, mounts: [] };
    row.mounts = [...new Set([...row.mounts, ...mounts])].sort();
    if (english && english !== model) row.english = english;
    rows.set(key, row);
  }
}
if (rows.size < 1000) throw new Error('Unexpectedly few interchangeable lenses: ' + rows.size);

// Canon Camera Museum's "Marketed" month is specific to a generation
// and mount. Never carry it across a renamed model or a converter kit.
const releases = JSON.parse(fs.readFileSync(new URL('canon-marketed.json', import.meta.url), 'utf8'));
for (const { model, mount, month } of releases) {
  const row = rows.get(JSON.stringify(['Canon', model]));
  if (row?.mounts.length === 1 && row.mounts[0] === mount) row.marketed = month;
}

const data = {
  attribution: 'Lensfun database by the Lensfun contributors',
  source: 'https://github.com/lensfun/lensfun/tree/' + revision + '/data/db',
  license: 'https://creativecommons.org/licenses/by-sa/3.0/',
  changes: 'Selected interchangeable lens names, normalized makers and mounts, combined duplicate records, omitted calibrations.',
  marketedSource: 'Canon Camera Museum · https://global.canon/en/c-museum/lens.html',
  lenses: [...rows.keys()].sort().map(key => rows.get(key)),
};
const json = JSON.stringify(data) + '\n';
fs.writeFileSync(new URL('../public/lensfun.json', import.meta.url), json);
console.log(rows.size, 'lenses from', revision, '·', gzipSync(json).length, 'bytes gzipped');
