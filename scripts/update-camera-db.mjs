#!/usr/bin/env node
/**
 * Fetches upstream open-source camera sensor databases (Lensfun, LeaveStyleCode
 * CameraDatabase, AliceVision SensorDB), extracts crop factors, canonical brand
 * and model display names, lens mounts, and camera types in priority order, and
 * writes a compact interned v2 lookup JSON to public/camera-sensors.json (and
 * dist/ if present or --sync-dist is set).
 *
 * Usage:
 *   node scripts/update-camera-db.mjs [--no-sync-dist]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_OUT = path.join(ROOT_DIR, 'public', 'camera-sensors.json');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DIST_OUT = path.join(DIST_DIR, 'camera-sensors.json');

const LENSFUN_TAR_URL =
  'https://codeload.github.com/lensfun/lensfun/tar.gz/refs/heads/master';
const LSC_JSON_URL =
  'https://raw.githubusercontent.com/leavestylecode/CameraDatabase/main/data/camera_data.json';
const ALICEVISION_DB_URL =
  'https://raw.githubusercontent.com/alicevision/sensordb/develop/cameraSensors.db';

const MOUNT_NORMALIZE = {
  'Micro 4/3 System': 'Micro 4/3',
  '4/3 System': 'Four Thirds',
  'Nikon F AF': 'Nikon F',
  'Nikon F AI': 'Nikon F',
  'Nikon F AI-S': 'Nikon F',
  'Pentax KAF2': 'Pentax K',
  'Pentax KAF3': 'Pentax K',
  'Pentax KAF4': 'Pentax K',
  'Pentax KAF': 'Pentax K',
  'Pentax KA': 'Pentax K',
  'Sony Alpha': 'Sony A',
  'Minolta AF': 'Sony A / Minolta AF',
};

const CAT_TO_TYPE = {
  slr: 'DSLR',
  mil: 'Mirrorless',
  om: 'Mirrorless',
  rf: 'Rangefinder',
  compact: 'Compact',
  actioncams: 'Drone / Action',
  '6x6': 'Medium Format',
};

const KNOWN_BRAND_CASE = {
  canon: 'Canon',
  nikon: 'Nikon',
  sony: 'Sony',
  leica: 'Leica',
  fujifilm: 'Fujifilm',
  fuji: 'Fujifilm',
  dji: 'DJI',
  hasselblad: 'Hasselblad',
  olympus: 'Olympus',
  'om digital solutions': 'OM System',
  'om system': 'OM System',
  panasonic: 'Panasonic',
  pentax: 'Pentax',
  ricoh: 'Ricoh',
  sigma: 'Sigma',
  samsung: 'Samsung',
  gopro: 'GoPro',
  apple: 'Apple',
  kodak: 'Kodak',
  casio: 'Casio',
  minolta: 'Minolta',
  'konica minolta': 'Konica Minolta',
  'phase one': 'Phase One',
  mamiya: 'Mamiya',
  epson: 'Epson',
  hp: 'HP',
  sanyo: 'Sanyo',
  toshiba: 'Toshiba',
  lg: 'LG',
  htc: 'HTC',
  huawei: 'Huawei',
  xiaomi: 'Xiaomi',
  google: 'Google',
  motorola: 'Motorola',
  nokia: 'Nokia',
  oneplus: 'OnePlus',
  asus: 'Asus',
  acer: 'Acer',
  benq: 'BenQ',
  polaroid: 'Polaroid',
  rollei: 'Rollei',
  yashica: 'Yashica',
  zeiss: 'Zeiss',
  insta360: 'Insta360',
  parrot: 'Parrot',
  autel: 'Autel',
  skydio: 'Skydio',
};

export function normalizeCameraKey(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

const XML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

function unescapeXml(str) {
  return str.replace(/&(?:amp|lt|gt|quot|apos);/g, entity => XML_ENTITIES[entity]);
}

function readTarString(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const zeroIdx = slice.indexOf(0);
  const end = zeroIdx === -1 ? len : zeroIdx;
  return slice.subarray(0, end).toString('utf8');
}

function readTarOctal(buf, start, len) {
  const raw = readTarString(buf, start, len).trim();
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 8);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Parses a POSIX/USTAR tar buffer (including GNU 'L' long-name headers)
 * and yields { name, content } for regular files matching predicate.
 */
function extractTarFiles(tarBuf, namePredicate) {
  const files = [];
  let offset = 0;
  let pendingLongName = null;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = readTarString(header, 0, 100);
    const size = readTarOctal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 0);
    const prefix = readTarString(header, 345, 155);
    const fullName = pendingLongName ?? (prefix ? `${prefix}/${rawName}` : rawName);
    pendingLongName = null;

    offset += 512;
    const dataEnd = offset + size;
    const paddedSize = Math.ceil(size / 512) * 512;

    if (typeFlag === 'L') {
      pendingLongName = tarBuf
        .subarray(offset, dataEnd)
        .toString('utf8')
        .replace(/\0+$/, '');
    } else if (typeFlag === '0' || typeFlag === '\0') {
      if (namePredicate(fullName)) {
        files.push({
          name: fullName,
          content: tarBuf.subarray(offset, dataEnd).toString('utf8'),
        });
      }
    }

    offset += paddedSize;
  }

  return files;
}

async function fetchBuffer(url, label) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'ShotStats-CameraDB-Updater/2.0' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${label} (${url}): HTTP ${res.status} ${res.statusText}`);
  }
  const ab = await res.arrayBuffer();
  if (ab.byteLength === 0) {
    throw new Error(`Empty response from ${label} (${url})`);
  }
  return Buffer.from(ab);
}

function cleanBrand(rawBrand) {
  const stripped = String(rawBrand ?? '')
    .trim()
    .replace(
      /\s+(corporation|corp\.?|inc\.?|co\.?,?\s*ltd\.?|imaging|optical|camera|ag|gmbh)$/i,
      ''
    )
    .trim();
  if (!stripped) return null;
  const lo = stripped.toLowerCase();
  if (Object.hasOwn(KNOWN_BRAND_CASE, lo)) return KNOWN_BRAND_CASE[lo];
  if (lo.includes('nikon')) return 'Nikon';
  if (lo.includes('canon')) return 'Canon';
  if (lo.includes('sony')) return 'Sony';
  if (lo.includes('fuji')) return 'Fujifilm';
  if (lo.includes('olympus')) return 'Olympus';
  if (lo.includes('panasonic')) return 'Panasonic';
  if (lo.includes('ricoh')) return 'Ricoh';
  if (lo.includes('pentax')) return 'Pentax';
  if (lo.includes('leica')) return 'Leica';
  if (lo.includes('hasselblad')) return 'Hasselblad';
  if (lo.includes('dji')) return 'DJI';
  if (lo.includes('gopro')) return 'GoPro';
  if (lo.includes('samsung')) return 'Samsung';
  if (lo.includes('kodak')) return 'Kodak';
  return stripped;
}

function cleanMount(rawMount, cat) {
  if (cat === 'compact' || cat === 'actioncams') return 'Fixed Lens';
  const trimmed = String(rawMount ?? '').trim();
  if (!trimmed || trimmed === 'Generic') return null;
  if (Object.hasOwn(MOUNT_NORMALIZE, trimmed)) return MOUNT_NORMALIZE[trimmed];
  // Lensfun internal fixed-lens mount identifiers start with a lowercase letter
  if (/^[a-z]/.test(trimmed)) return 'Fixed Lens';
  return trimmed;
}

function buildDisplayName(brand, model) {
  const m = String(model ?? '').trim();
  if (!m) return null;
  if (!brand) return m;
  const lowerM = m.toLowerCase();
  const lowerB = brand.toLowerCase();
  if (lowerM.startsWith(`${lowerB} `)) {
    return `${brand}${m.slice(brand.length)}`;
  }
  if (normalizeCameraKey(m).startsWith(normalizeCameraKey(brand))) {
    return m;
  }
  return `${brand} ${m}`;
}

function createInternTable() {
  const list = [];
  const idxMap = new Map();
  return {
    list,
    intern(val) {
      if (!val) return null;
      const existing = idxMap.get(val);
      if (existing !== undefined) return existing;
      const idx = list.length;
      list.push(val);
      idxMap.set(val, idx);
      return idx;
    },
  };
}

function addKeysForRecord(cameras, keys, recordIdx) {
  let added = 0;
  for (const rawKey of keys) {
    const key = normalizeCameraKey(rawKey);
    if (!key || key.length < 4) continue;
    if (Object.hasOwn(cameras, key)) continue;
    cameras[key] = recordIdx;
    added += 1;
  }
  return added;
}

function parseTagValues(block, tag) {
  const all = [];
  const en = [];
  const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  let m;
  while ((m = re.exec(block)) !== null) {
    const attrs = m[1] ?? '';
    const text = unescapeXml(m[2].trim());
    if (!text) continue;
    all.push(text);
    if (/\blang\s*=\s*["']en["']/i.test(attrs)) {
      en.push(text);
    }
  }
  return { all, en };
}

function parseLensfun(tarGzBuf, store) {
  const tarBuf = zlib.gunzipSync(tarGzBuf);
  const xmlFiles = extractTarFiles(
    tarBuf,
    (name) => /(?:^|\/)data\/db\/[^/]+\.xml$/i.test(name)
  );
  if (xmlFiles.length === 0) {
    throw new Error('No data/db/*.xml files found in Lensfun archive');
  }

  let addedKeys = 0;
  let cameraElements = 0;
  const cameraRe = /<camera\b[^>]*>([\s\S]*?)<\/camera>/gi;

  for (const file of xmlFiles) {
    const baseName = file.name.split('/').pop() ?? '';
    const cat = baseName.split('-')[0].replace(/\.xml$/i, '').toLowerCase();

    let m;
    cameraRe.lastIndex = 0;
    while ((m = cameraRe.exec(file.content)) !== null) {
      const block = m[1];
      const cfInfo = parseTagValues(block, 'cropfactor');
      if (cfInfo.all.length === 0) continue;
      const cf = Number.parseFloat(cfInfo.all[0]);
      if (!Number.isFinite(cf) || cf <= 0.1 || cf > 30) continue;

      const makers = parseTagValues(block, 'maker');
      const models = parseTagValues(block, 'model');
      if (models.all.length === 0) continue;

      const mountInfo = parseTagValues(block, 'mount');
      const rawMount = mountInfo.all[0] ?? '';

      cameraElements += 1;
      const primaryMaker = makers.en[0] ?? makers.all[0] ?? '';
      const primaryModel = models.en[0] ?? models.all[0] ?? '';
      const brand = cleanBrand(primaryMaker);
      const displayName = buildDisplayName(brand, primaryModel);
      const camType = CAT_TO_TYPE[cat] ?? null;
      const mount = cleanMount(rawMount, cat);

      const keys = [];
      for (const mod of models.all) {
        keys.push(mod);
        const fcMatch = /\b(FC\d{3,4}[A-Z]?)\b/.exec(mod);
        if (fcMatch) {
          keys.push(fcMatch[1]);
        }
        for (const mk of makers.all) {
          const normMk = normalizeCameraKey(mk);
          const normMod = normalizeCameraKey(mod);
          if (normMk && !normMod.startsWith(normMk)) {
            keys.push(`${mk} ${mod}`);
          } else if (mod.toLowerCase().startsWith(`${mk.toLowerCase()} `)) {
            const stripped = mod.slice(mk.length + 1).trim();
            if (stripped) keys.push(stripped);
          }
        }
      }

      addedKeys += store.addRecord(
        {
          cropFactor: Math.round(cf * 1000) / 1000,
          brand,
          mount,
          type: camType,
          displayName,
        },
        keys
      );
    }
  }

  if (cameraElements < 500) {
    throw new Error(
      `Expected >500 Lensfun <camera> entries, parsed only ${cameraElements} across ${xmlFiles.length} XML files`
    );
  }

  return { xmlFiles: xmlFiles.length, cameraElements, addedKeys };
}

function parseLeaveStyleCode(jsonBuf, store) {
  const data = JSON.parse(jsonBuf.toString('utf8'));
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Unexpected LeaveStyleCode CameraDatabase payload');
  }

  let addedKeys = 0;
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const cfRaw = item['Crop factor'];
    if (cfRaw === null || cfRaw === undefined || cfRaw === '') continue;
    const cf = Number.parseFloat(String(cfRaw).trim());
    if (!Number.isFinite(cf) || cf <= 0.1 || cf > 30) continue;

    const brand = cleanBrand(item.Brand);
    const model = String(item.Model ?? '').trim();
    if (!model) continue;

    const hasFixedOptics = Boolean(item['Optical zoom']) || Boolean(item['Focal length (35mm equiv.)']);
    const camType = hasFixedOptics ? 'Compact' : null;
    const mount = hasFixedOptics ? 'Fixed Lens' : null;
    const displayName = buildDisplayName(brand, model);

    const akaRaw = String(item['Also known as'] ?? '').trim();
    const names = [model];
    if (akaRaw && akaRaw.toLowerCase() !== 'none') {
      for (const part of akaRaw.split(/[,;/]/)) {
        const cleaned = part.replace(/\([^)]*\)/g, '').trim();
        if (cleaned) names.push(cleaned);
      }
    }

    const keys = [];
    for (const n of names) {
      keys.push(n);
      if (brand && !normalizeCameraKey(n).startsWith(normalizeCameraKey(brand))) {
        keys.push(`${brand} ${n}`);
      }
    }

    addedKeys += store.addRecord(
      {
        cropFactor: Math.round(cf * 1000) / 1000,
        brand,
        mount,
        type: camType,
        displayName,
      },
      keys
    );
  }

  return { totalRows: data.length, addedKeys };
}

function parseAliceVision(dbBuf, store) {
  const text = dbBuf.toString('utf8');
  const lines = text.split(/\r?\n/);
  let addedKeys = 0;
  let parsedRows = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(';');
    if (parts.length < 3) continue;

    const rawBrand = parts[0].trim();
    const model = parts[1].trim();
    const w = Number.parseFloat(parts[2].trim());
    if (!Number.isFinite(w) || w <= 0.5 || w > 120 || !model) continue;

    parsedRows += 1;
    const is3to2 = (w >= 20.5 && w <= 37.5) || (w >= 12.8 && w <= 13.6);
    const cf = is3to2 ? 36.0 / w : 34.613 / w;
    const brand = cleanBrand(rawBrand);
    const isDjiFc = brand === 'DJI' && /^FC\d/i.test(model);

    const keys = [model];
    if (brand && !normalizeCameraKey(model).startsWith(normalizeCameraKey(brand))) {
      keys.push(`${brand} ${model}`);
    }

    addedKeys += store.addRecord(
      {
        cropFactor: Math.round(cf * 1000) / 1000,
        brand,
        mount: isDjiFc ? 'Fixed Lens' : null,
        type: isDjiFc ? 'Drone / Action' : null,
        displayName: null,
      },
      keys
    );
  }

  if (parsedRows < 1000) {
    throw new Error(`Expected >1000 AliceVision entries, parsed only ${parsedRows}`);
  }

  return { parsedRows, addedKeys };
}

async function main() {
  const syncDist = !process.argv.includes('--no-sync-dist');

  console.log('Fetching upstream camera sensor databases...');
  const [lensfunBuf, lscBuf, aliceBuf] = await Promise.all([
    fetchBuffer(LENSFUN_TAR_URL, 'lensfun'),
    fetchBuffer(LSC_JSON_URL, 'leavestylecode/CameraDatabase'),
    fetchBuffer(ALICEVISION_DB_URL, 'alicevision/sensordb'),
  ]);

  const brandsTbl = createInternTable();
  const mountsTbl = createInternTable();
  const typesTbl = createInternTable();
  const records = [];
  const cameras = Object.create(null);

  const store = {
    addRecord(meta, keys) {
      const recordIdx = records.length;
      const added = addKeysForRecord(cameras, keys, recordIdx);
      if (added > 0) {
        records.push([
          meta.cropFactor,
          brandsTbl.intern(meta.brand),
          mountsTbl.intern(meta.mount),
          typesTbl.intern(meta.type),
          meta.displayName ?? null,
        ]);
      }
      return added;
    },
  };

  const lfStats = parseLensfun(lensfunBuf, store);
  console.log(
    `Lensfun: ${lfStats.xmlFiles} XML files, ${lfStats.cameraElements} camera defs -> +${lfStats.addedKeys} keys`
  );

  const lscStats = parseLeaveStyleCode(lscBuf, store);
  console.log(
    `LeaveStyleCode: ${lscStats.totalRows} rows -> +${lscStats.addedKeys} keys`
  );

  const avStats = parseAliceVision(aliceBuf, store);
  console.log(
    `AliceVision: ${avStats.parsedRows} rows -> +${avStats.addedKeys} keys`
  );

  const sortedCameras = {};
  for (const k of Object.keys(cameras).sort()) {
    sortedCameras[k] = cameras[k];
  }

  const totalKeys = Object.keys(sortedCameras).length;
  const payload = {
    version: 2,
    generatedAt: new Date().toISOString(),
    sources: [
      {
        name: 'lensfun',
        url: 'https://github.com/lensfun/lensfun',
        license: 'CC-BY-SA-3.0',
        entries: lfStats.addedKeys,
      },
      {
        name: 'leavestylecode/CameraDatabase',
        url: 'https://github.com/leavestylecode/CameraDatabase',
        license: 'MIT',
        entries: lscStats.addedKeys,
      },
      {
        name: 'alicevision/sensordb',
        url: 'https://github.com/alicevision/sensordb',
        license: 'MPL-2.0',
        entries: avStats.addedKeys,
      },
    ],
    brands: brandsTbl.list,
    mounts: mountsTbl.list,
    types: typesTbl.list,
    records,
    cameras: sortedCameras,
  };

  const jsonStr = JSON.stringify(payload);
  const gzBytes = zlib.gzipSync(jsonStr, { level: 9 }).byteLength;

  fs.mkdirSync(path.dirname(PUBLIC_OUT), { recursive: true });
  fs.writeFileSync(PUBLIC_OUT, jsonStr, 'utf8');
  const written = [PUBLIC_OUT];

  if (syncDist && fs.existsSync(DIST_DIR)) {
    fs.writeFileSync(DIST_OUT, jsonStr, 'utf8');
    written.push(DIST_OUT);
  }

  console.log(
    `Total: ${records.length} records, ${totalKeys} keys, ${brandsTbl.list.length} brands, ${mountsTbl.list.length} mounts, ${typesTbl.list.length} types (${(Buffer.byteLength(jsonStr, 'utf8') / 1024).toFixed(1)} KB raw, ${(gzBytes / 1024).toFixed(1)} KB gzip)`
  );
  for (const out of written) {
    console.log(`Wrote ${out}`);
  }
}

// The optional lens reference updater reads the same archive and needs
// exactly the same mount names as the camera records.
export { LENSFUN_TAR_URL, cleanMount, extractTarFiles, fetchBuffer, parseTagValues };

if (process.argv[1] === __filename) main().catch((err) => {
  console.error(err);
  process.exit(1);
});
