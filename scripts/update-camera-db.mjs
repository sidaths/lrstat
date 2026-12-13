#!/usr/bin/env node
/**
 * Fetches upstream open-source camera sensor databases (Lensfun, LeaveStyleCode
 * CameraDatabase, AliceVision SensorDB), extracts crop factors in priority order,
 * and writes a compact pruned lookup JSON to public/camera-sensors.json (and dist/
 * if present or --sync-dist is set).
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

export function normalizeCameraKey(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function unescapeXml(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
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
    // Two zero blocks signal end of archive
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
    headers: { 'User-Agent': 'ShotStats-CameraDB-Updater/1.0' },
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

function addCameraKey(cameras, rawName, cropFactor, counter) {
  const key = normalizeCameraKey(rawName);
  if (!key || key.length < 4) return;
  if (!Number.isFinite(cropFactor) || cropFactor <= 0.1 || cropFactor > 30) return;
  if (Object.hasOwn(cameras, key)) return;
  cameras[key] = Math.round(cropFactor * 1000) / 1000;
  counter.count += 1;
}

function addModelWithBrand(cameras, brand, model, cropFactor, counter) {
  const cleanBrand = String(brand ?? '').trim();
  const cleanModel = String(model ?? '').trim();
  if (!cleanModel) return;

  addCameraKey(cameras, cleanModel, cropFactor, counter);

  if (cleanBrand) {
    const normBrand = normalizeCameraKey(cleanBrand);
    const normModel = normalizeCameraKey(cleanModel);
    if (normBrand && !normModel.startsWith(normBrand)) {
      addCameraKey(cameras, `${cleanBrand} ${cleanModel}`, cropFactor, counter);
    } else if (cleanModel.toLowerCase().startsWith(`${cleanBrand.toLowerCase()} `)) {
      const stripped = cleanModel.slice(cleanBrand.length + 1).trim();
      if (stripped) {
        addCameraKey(cameras, stripped, cropFactor, counter);
      }
    }
  }
}

function parseLensfun(tarGzBuf, cameras) {
  const tarBuf = zlib.gunzipSync(tarGzBuf);
  const xmlFiles = extractTarFiles(
    tarBuf,
    (name) => /(?:^|\/)data\/db\/[^/]+\.xml$/i.test(name)
  );
  if (xmlFiles.length === 0) {
    throw new Error('No data/db/*.xml files found in Lensfun archive');
  }

  const counter = { count: 0 };
  let cameraElements = 0;

  const cameraRe = /<camera\b[^>]*>([\s\S]*?)<\/camera>/gi;
  const tagText = (block, tag) => {
    const results = [];
    const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
    let m;
    while ((m = re.exec(block)) !== null) {
      const text = unescapeXml(m[1].trim());
      if (text) results.push(text);
    }
    return results;
  };

  for (const file of xmlFiles) {
    let m;
    cameraRe.lastIndex = 0;
    while ((m = cameraRe.exec(file.content)) !== null) {
      const block = m[1];
      const cfTexts = tagText(block, 'cropfactor');
      if (cfTexts.length === 0) continue;
      const cf = Number.parseFloat(cfTexts[0]);
      if (!Number.isFinite(cf) || cf <= 0.1 || cf > 30) continue;

      const makers = tagText(block, 'maker');
      const models = tagText(block, 'model');
      if (models.length === 0) continue;

      cameraElements += 1;
      for (const mod of models) {
        addCameraKey(cameras, mod, cf, counter);

        // Extract DJI-style EXIF tokens such as "Mavic Pro FC220" -> "FC220"
        const fcMatch = /\b(FC\d{3,4}[A-Z]?)\b/.exec(mod);
        if (fcMatch) {
          addCameraKey(cameras, fcMatch[1], cf, counter);
        }

        for (const mk of makers) {
          addModelWithBrand(cameras, mk, mod, cf, counter);
        }
      }
    }
  }

  if (cameraElements < 500) {
    throw new Error(
      `Expected >500 Lensfun <camera> entries, parsed only ${cameraElements} across ${xmlFiles.length} XML files`
    );
  }

  return { xmlFiles: xmlFiles.length, cameraElements, addedKeys: counter.count };
}

function parseLeaveStyleCode(jsonBuf, cameras) {
  const data = JSON.parse(jsonBuf.toString('utf8'));
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Unexpected LeaveStyleCode CameraDatabase payload');
  }

  const counter = { count: 0 };
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const cfRaw = item['Crop factor'];
    if (cfRaw === null || cfRaw === undefined || cfRaw === '') continue;
    const cf = Number.parseFloat(String(cfRaw).trim());
    if (!Number.isFinite(cf) || cf <= 0.1 || cf > 30) continue;

    const brand = String(item.Brand ?? '').trim();
    const model = String(item.Model ?? '').trim();
    const akaRaw = String(item['Also known as'] ?? '').trim();

    const names = [];
    if (model) names.push(model);
    if (akaRaw && akaRaw.toLowerCase() !== 'none') {
      for (const part of akaRaw.split(/[,;/]/)) {
        const cleaned = part.replace(/\([^)]*\)/g, '').trim();
        if (cleaned) names.push(cleaned);
      }
    }

    for (const name of names) {
      addModelWithBrand(cameras, brand, name, cf, counter);
    }
  }

  return { totalRows: data.length, addedKeys: counter.count };
}

function parseAliceVision(dbBuf, cameras) {
  const text = dbBuf.toString('utf8');
  const lines = text.split(/\r?\n/);
  const counter = { count: 0 };
  let parsedRows = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(';');
    if (parts.length < 3) continue;

    const brand = parts[0].trim();
    const model = parts[1].trim();
    const w = Number.parseFloat(parts[2].trim());
    if (!Number.isFinite(w) || w <= 0.5 || w > 120) continue;

    parsedRows += 1;
    // Convert sensor width (mm) -> diagonal crop factor:
    // 3:2 sensors (FF ~36mm, APS-C 20.5-28.7mm, 1" 12.8-13.6mm) => 36 / w
    // 4:3 sensors (Medium Format >37.5mm, M4/3, small compacts/drones/phones <12.8mm) => 34.613 / w
    const is3to2 = (w >= 20.5 && w <= 37.5) || (w >= 12.8 && w <= 13.6);
    const cf = is3to2 ? 36.0 / w : 34.613 / w;
    addModelWithBrand(cameras, brand, model, cf, counter);
  }

  if (parsedRows < 1000) {
    throw new Error(`Expected >1000 AliceVision entries, parsed only ${parsedRows}`);
  }

  return { parsedRows, addedKeys: counter.count };
}

async function main() {
  const syncDist = !process.argv.includes('--no-sync-dist');

  console.log('Fetching upstream camera sensor databases...');
  const [lensfunBuf, lscBuf, aliceBuf] = await Promise.all([
    fetchBuffer(LENSFUN_TAR_URL, 'lensfun'),
    fetchBuffer(LSC_JSON_URL, 'leavestylecode/CameraDatabase'),
    fetchBuffer(ALICEVISION_DB_URL, 'alicevision/sensordb'),
  ]);

  const cameras = Object.create(null);

  const lfStats = parseLensfun(lensfunBuf, cameras);
  console.log(
    `Lensfun: ${lfStats.xmlFiles} XML files, ${lfStats.cameraElements} camera defs -> +${lfStats.addedKeys} keys`
  );

  const lscStats = parseLeaveStyleCode(lscBuf, cameras);
  console.log(
    `LeaveStyleCode: ${lscStats.totalRows} rows -> +${lscStats.addedKeys} keys`
  );

  const avStats = parseAliceVision(aliceBuf, cameras);
  console.log(
    `AliceVision: ${avStats.parsedRows} rows -> +${avStats.addedKeys} keys`
  );

  const sortedCameras = {};
  for (const k of Object.keys(cameras).sort()) {
    sortedCameras[k] = cameras[k];
  }

  const totalKeys = Object.keys(sortedCameras).length;
  const payload = {
    version: 1,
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
    `Total keys: ${totalKeys} (${(Buffer.byteLength(jsonStr, 'utf8') / 1024).toFixed(1)} KB raw, ${(gzBytes / 1024).toFixed(1)} KB gzip)`
  );
  for (const out of written) {
    console.log(`Wrote ${out}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
