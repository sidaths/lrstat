// Usage: npm run update:lens-db [-- /path/to/lensfun.tar.gz]
// Keep lens references separate from the camera DB and the application's
// license. Only the lens review UI needs these names, never the calibrations.
import fs from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { parseLensSpecsFromName, readTeleconverter } from '../src/lib/lensSpecsParser';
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
  ['Meke', 'Meike'],
]);
const mountFixes = new Map([['Pentak K', 'Pentax K']]);
const nonRectilinearTypes = new Set([
  'fisheye', 'panoramic', 'equirectangular', 'orthographic',
  'stereographic', 'equisolid', 'fisheye_thoby',
]);
const MAX_FOCAL_MM = 2000;
const MAX_APERTURE_F = 32;
function isValidAperture(value) {
  return Number.isFinite(value) && value > 0 && value <= MAX_APERTURE_F;
}

function normalizeFocalPair(minRaw, maxRaw) {
  const min = Number(minRaw);
  const max = Number(maxRaw);
  return Number.isFinite(min) && Number.isFinite(max) &&
    min > 0 && min <= max && max <= MAX_FOCAL_MM ? [min, max] : undefined;
}

function getAttr(attrs, name) {
  const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'));
  return m?.[1];
}

function parseXmlFocal(block) {
  const m = block.match(/<focal\b([^>]*?)(?:\/>|>([\s\S]*?)<\/focal>)/i);
  if (!m) return undefined;
  const attrs = m[1] ?? '';
  const inner = (m[2] ?? '').trim();
  const minAttr = getAttr(attrs, 'min');
  const maxAttr = getAttr(attrs, 'max');
  const valueAttr = getAttr(attrs, 'value');
  if (minAttr !== undefined || maxAttr !== undefined) {
    return normalizeFocalPair(minAttr ?? maxAttr, maxAttr ?? minAttr);
  }
  const raw = valueAttr ?? inner;
  return raw ? normalizeFocalPair(raw, raw) : undefined;
}

function parseXmlApertureMin(block) {
  const m = block.match(/<aperture\b([^>]*?)(?:\/>|>([\s\S]*?)<\/aperture>)/i);
  if (!m) return undefined;
  const minAttr = getAttr(m[1] ?? '', 'min');
  if (minAttr === undefined) return undefined;
  const v = Number(minAttr);
  return isValidAperture(v) ? v : undefined;
}

const rows = new Map();
const focalFromXml = new Set();
const maxApFromName = new Set();
for (const file of extractTarFiles(tar, name => /\/data\/db\/[^/]+\.xml$/.test(name))) {
  const category = file.name.split('/').pop().split('-')[0];
  const xml = file.content.replace(/<!--[\s\S]*?-->/g, '');
  for (const [, rawBlock] of xml.matchAll(/<lens\b[^>]*>([\s\S]*?)<\/lens>/gi)) {
    const block = rawBlock.replace(/<calibration\b[^>]*>[\s\S]*?<\/calibration>/gi, '');
    const maker = parseTagValues(block, 'maker').all[0];
    const brand = makers.get(maker) ?? maker;
    const { all: [model], en: [english] } = parseTagValues(block, 'model');
    if (!brand || !model || brand === 'Generic') continue;
    const mounts = parseTagValues(block, 'mount').all
      .map(m => cleanMount(m, category))
      .map(m => mountFixes.get(m) ?? m)
      .filter(m => m && m !== 'Fixed Lens');
    if (!mounts.length) continue;

    const rawType = parseTagValues(block, 'type').all[0]?.toLowerCase();
    const type = rawType && rawType !== 'rectilinear' && nonRectilinearTypes.has(rawType) ? rawType : undefined;

    const cropRaw = Number(parseTagValues(block, 'cropfactor').all[0]);
    const crop = Number.isFinite(cropRaw) && cropRaw > 0 ? Math.round(cropRaw * 100) / 100 : undefined;

    const xmlFocal = parseXmlFocal(block);
    const xmlApMin = parseXmlApertureMin(block);

    const primaryParsed = parseLensSpecsFromName(english || model);
    const modelParsed = english && english !== model ? parseLensSpecsFromName(model) : undefined;
    const parsedFocal = primaryParsed.focal ?? modelParsed?.focal;
    const parsedAp = primaryParsed.maxAp ?? modelParsed?.maxAp;
    const parsedTraits = [...new Set([...primaryParsed.traits, ...(modelParsed?.traits ?? [])])];

    // Some files repeat a lens for different calibration cameras.
    const key = JSON.stringify([brand, model]);
    const row = rows.get(key) ?? { brand, model, mounts: [] };
    row.mounts = [...new Set([...row.mounts, ...mounts])].sort();
    if (english && english !== model) row.english = english;
    if (type && !row.type) row.type = type;
    if (crop !== undefined && (row.crop === undefined || crop < row.crop)) row.crop = crop;

    if (xmlFocal) {
      if (!focalFromXml.has(key)) {
        row.focal = xmlFocal;
        focalFromXml.add(key);
      }
    } else if (!row.focal && parsedFocal) {
      row.focal = parsedFocal;
    }

    if (parsedAp) {
      if (!maxApFromName.has(key)) {
        row.maxAp = parsedAp;
        maxApFromName.add(key);
      }
    } else if (!row.maxAp && xmlApMin !== undefined) {
      row.maxAp = [xmlApMin, xmlApMin];
    }

    if (parsedTraits.length) {
      row.traits = [...new Set([...(row.traits ?? []), ...parsedTraits])];
    }
    rows.set(key, row);
  }
}
function modelKey(model, brand) {
  const name = model.toLowerCase();
  const maker = brand.toLowerCase() + ' ';
  return (name.startsWith(maker) ? name.slice(maker.length) : name)
    .replace(/[\s/-]+/g, '').replace(/(\d)\.0+(?=\D|$)/g, '$1');
}

function effectiveFNumber(wide, multiplier) {
  const value = wide * multiplier;
  // Nominal f-numbers are rounded. Keep the conventional marked stop where
  // the one-stop loss of a 1.4× converter lands close to that stop.
  const nominal = [2, 2.8, 4, 5.6, 6.3, 7.1, 8, 9, 11, 13, 16, 22, 32];
  return (multiplier === 1.4 && nominal.find(stop => Math.abs(stop - value) / value < 0.025))
    || Number(value.toFixed(2));
}

const bareByName = new Map();
for (const row of rows.values()) {
  if (row.traits?.some(trait => trait === 'tc' || trait === 'converter')) continue;
  for (const label of new Set([row.model, row.english].filter(Boolean))) {
    const key = modelKey(label, row.brand);
    const matches = bareByName.get(key) ?? new Set();
    matches.add(row);
    bareByName.set(key, matches);
  }
}

for (const [key, row] of rows) {
  if (!row.traits?.some(trait => trait === 'tc' || trait === 'converter')) continue;
  const xmlFocal = focalFromXml.has(key) ? row.focal : undefined;
  delete row.focal;
  delete row.maxAp;
  // The name parser can identify a documented combined system independent
  // of the database (Sony FE 21mm). Its figures supersede Lensfun's base lens.
  const parsed = parseLensSpecsFromName(row.model);
  if (parsed.focal) row.focal = parsed.focal;
  if (parsed.maxAp) row.maxAp = parsed.maxAp;
  const adapters = [row.model, row.english].filter(Boolean).map(readTeleconverter).filter(Boolean);
  if (!adapters.length) continue;
  const [first] = adapters;
  if (adapters.some(adapter => adapter.multiplier !== first.multiplier)) continue;
  const bases = new Set();
  for (const { base } of adapters) {
    for (const match of bareByName.get(modelKey(base, row.brand)) ?? []) {
      if (match.brand === row.brand && match.mounts.some(mount => row.mounts.includes(mount))) bases.add(match);
    }
  }
  if (bases.size !== 1) continue;
  const [base] = bases;
  if (base.focal) {
    const effective = base.focal.map(value => Number((value * first.multiplier).toFixed(2)));
    // Lensfun sometimes records adjusted (occasionally rounded) focal
    // endpoints in XML. Compare with the independently matched bare lens.
    const agrees = pair => xmlFocal.every((value, i) => Math.abs(value - pair[i]) / pair[i] <= 0.05);
    const measured = !xmlFocal || agrees(base.focal) ? effective
      : agrees(effective) ? xmlFocal : undefined;
    if (measured) row.focal = normalizeFocalPair(...measured);
  }
  if (base.maxAp) {
    const effective = base.maxAp.map(value => effectiveFNumber(value, first.multiplier));
    if (effective.every(isValidAperture)) row.maxAp = effective;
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
  version: 1,
  attribution: 'Lensfun database by the Lensfun contributors',
  source: 'https://github.com/lensfun/lensfun/tree/' + revision + '/data/db',
  license: 'https://creativecommons.org/licenses/by-sa/3.0/',
  changes: 'Selected interchangeable lens names and metadata (type, min crop factor, focal range, wide-open aperture, and optical traits), used supported effective values for converters, normalized makers and mounts, combined duplicate records, omitted calibrations.',
  marketedSource: 'Canon Camera Museum · https://global.canon/en/c-museum/lens.html',
  lenses: [...rows.keys()].sort().map(key => rows.get(key)),
};
const json = JSON.stringify(data) + '\n';
fs.writeFileSync(new URL('../public/lensfun.json', import.meta.url), json);
console.log(rows.size, 'lenses from', revision, '·', gzipSync(json).length, 'bytes gzipped');
