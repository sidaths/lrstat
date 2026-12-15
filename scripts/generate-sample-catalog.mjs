import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { Bool, Field, Float64, Int32, List, makeBuilder, Table, tableToIPC, Utf8 } from 'apache-arrow';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const OUTPUT_LRSTAT = path.join(PUBLIC_DIR, 'sample.lrstat');
const OUTPUT_SHOWCASE_TS = path.join(ROOT, 'src', 'lib', 'sampleShowcaseData.ts');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeCameraKey(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function lookupSensorDb(db, cameraRaw) {
  const key = normalizeCameraKey(cameraRaw);
  const idx = db.cameras[key];
  if (typeof idx !== 'number') return null;
  const rec = db.records[idx];
  if (!rec) return null;
  return {
    cropFactor: rec[0],
    brand: rec[1] !== null ? db.brands[rec[1]] : null,
    mount: rec[2] !== null ? db.mounts[rec[2]] : null,
    type: rec[3] !== null ? db.types[rec[3]] : null,
    displayName: rec[4] || cameraRaw,
  };
}

function canonicalCameraName(db, cameraRaw) {
  if (cameraRaw === 'iPhone11,2') return 'iPhone XS';
  const meta = lookupSensorDb(db, cameraRaw);
  const base = meta?.displayName ?? cameraRaw;
  return base.replace(/^Sony Alpha\s+/, 'Sony α');
}

function bucketFocalLength(mm) {
  if (mm === null || mm === undefined || !Number.isFinite(mm) || mm <= 0) return 'Unknown';
  const rounded = Math.round(mm);
  if (rounded <= 14) return '0–14 mm';
  if (rounded <= 24) return '15–24 mm';
  if (rounded <= 34) return '25–34 mm';
  if (rounded <= 49) return '35–49 mm';
  if (rounded <= 69) return '50–69 mm';
  if (rounded <= 99) return '70–99 mm';
  if (rounded <= 150) return '100–150 mm';
  if (rounded <= 200) return '151–200 mm';
  if (rounded <= 300) return '201–300 mm';
  if (rounded <= 400) return '301–400 mm';
  return '400+ mm';
}

function bucketAperture(fStop) {
  if (fStop === null || !Number.isFinite(fStop) || fStop <= 0) return 'Unknown';
  if (fStop <= 1.55) return '<=f/1.4';
  if (fStop <= 2.1) return 'f/1.8–2.0';
  if (fStop <= 3.0) return 'f/2.2–2.8';
  if (fStop <= 4.2) return 'f/3.2–4.0';
  if (fStop <= 5.9) return 'f/4.5–5.6';
  if (fStop <= 8.5) return 'f/6.3–8.0';
  if (fStop <= 12.0) return 'f/9–11';
  if (fStop <= 17.0) return 'f/13–16';
  return 'f/18+';
}

function formatShutterLabel(seconds) {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return 'Unknown';
  if (seconds >= 0.95) {
    if (seconds >= 10) return `${Math.round(seconds)}s`;
    const rounded = Math.round(seconds * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}s`;
  }
  if (seconds >= 0.28) {
    return `${(Math.round(seconds * 10) / 10).toFixed(1)}s`;
  }
  const denom = Math.max(1, Math.round(1 / seconds));
  return `1/${denom}s`;
}

function bucketShutter(seconds) {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return 'Unknown';
  if (seconds <= 1 / 2000) return '<=1/2000s';
  if (seconds <= 1 / 500) return '>1/2000–1/500s';
  if (seconds <= 1 / 125) return '>1/500–1/125s';
  if (seconds <= 1 / 30) return '>1/125–1/30s';
  if (seconds <= 1 / 4) return '>1/30–1/4s';
  if (seconds <= 1) return '>1/4–1s';
  if (seconds <= 10) return '>1–10s';
  return '>10s';
}

function bucketIso(iso) {
  if (iso === null || !Number.isFinite(iso) || iso <= 0) return 'Unknown';
  if (iso <= 100) return '<=100';
  if (iso <= 200) return '125–200';
  if (iso <= 400) return '250–400';
  if (iso <= 800) return '500–800';
  if (iso <= 1600) return '1000–1600';
  if (iso <= 3200) return '2000–3200';
  if (iso <= 6400) return '4000–6400';
  return '8000+';
}

function pickWeighted(rand, items) {
  const total = items.reduce((acc, item) => acc + item.weight, 0);
  let r = rand() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

function classifySensorFormat(cropFactor) {
  if (cropFactor === null || cropFactor === undefined || !Number.isFinite(cropFactor) || cropFactor <= 0) {
    return 'Unknown';
  }
  if (cropFactor < 0.9) return 'Medium Format';
  if (cropFactor <= 1.15) return 'Full Frame';
  if (cropFactor <= 1.4) return 'APS-H';
  if (cropFactor <= 1.75) return 'APS-C';
  if (cropFactor <= 2.2) return 'Micro Four Thirds';
  if (cropFactor <= 3.1) return '1-inch';
  return 'Compact / Small';
}

function resolveLensBrand(lensName) {
  if (/^FE\b|^E\s+(PZ\s+)?\d|^Sony\b/i.test(lensName)) return 'Sony';
  if (/^EF(-S|-M)?\s*\d|^RF(-S)?\s*\d|^Canon\b/i.test(lensName)) return 'Canon';
  if (/^(APO[- ])?SUMMICRON|^SUMMILUX|^NOCTILUX|^ELMAR|^Leica\b/i.test(lensName)) return 'Leica';
  if (/^Sigma\b|\bDG\s+(DN|HSM)\b|\bEX\s+(DG|HSM)\b/i.test(lensName)) return 'Sigma';
  if (/^Tamron\b|\bDi\s+(II|III|VC)\b/i.test(lensName)) return 'Tamron';
  if (/^Nikkor\b|^Nikon\b/i.test(lensName)) return 'Nikon';
  if (/^DJI\b/i.test(lensName)) return 'DJI';
  if (/^iPhone|^iPad|^Apple\b/i.test(lensName)) return 'Apple';
  return 'Unknown';
}

const FOCAL_LENGTH_BUCKET_ORDER = [
  '0–14 mm',
  '15–24 mm',
  '25–34 mm',
  '35–49 mm',
  '50–69 mm',
  '70–99 mm',
  '100–150 mm',
  '151–200 mm',
  '201–300 mm',
  '301–400 mm',
  '400+ mm',
];

const CAMERAS = [
  {
    camera_raw: 'ILCE-7RM3',
    serial: '3370192',
    yearWeights: { 2019: 0.1, 2020: 0.2, 2021: 0.4, 2022: 0.9, 2023: 1.5, 2024: 1.8, 2025: 1.7, 2026: 1.4 },
    cropFactor: 1,
    width: 7952,
    height: 5304,
    fileFormat: 'ARW',
    lenses: [
      { name: 'FE 24-70mm F2.8 GM', weight: 30, focals: [24, 28, 35, 50, 70], apertures: [2.8, 4, 5.6, 8, 11], highRatingProb: 0.31 },
      { name: 'FE 35mm F1.4 ZA', weight: 20, focals: [35], apertures: [1.4, 1.8, 2.0, 2.8, 4, 5.6], highRatingProb: 0.44 },
      { name: 'FE 70-200mm F2.8 GM OSS', weight: 16, focals: [70, 85, 105, 135, 165, 200], apertures: [2.8, 4, 5.6, 8], highRatingProb: 0.36 },
      { name: 'FE 16-35mm F2.8 GM', weight: 10, focals: [16, 20, 24, 28, 35], apertures: [2.8, 4, 5.6, 8, 11], highRatingProb: 0.29 },
      { name: 'Sigma 85mm F1.4 DG HSM Art', weight: 14, focals: [85], apertures: [1.4, 1.8, 2.0, 2.8, 4], highRatingProb: 0.48 },
      { name: 'Tamron 28-75mm F2.8 Di III RXD', weight: 10, focals: [28, 35, 50, 75], apertures: [2.8, 4, 5.6, 8], highRatingProb: 0.27 },
    ],
  },
  {
    camera_raw: 'Canon EOS 5D Mark IV',
    serial: '042021008812',
    yearWeights: { 2019: 1.4, 2020: 1.8, 2021: 1.7, 2022: 1.2, 2023: 0.7, 2024: 0.5, 2025: 0.4, 2026: 0.2 },
    cropFactor: 1,
    width: 6720,
    height: 4480,
    fileFormat: 'CR2',
    lenses: [
      { name: 'EF 24-70mm f/2.8L II USM', weight: 32, focals: [24, 28, 35, 50, 70], apertures: [2.8, 4, 5.6, 8], highRatingProb: 0.27 },
      { name: 'EF 50mm f/1.2L USM', weight: 26, focals: [50], apertures: [1.2, 1.4, 2.0, 2.8, 4], highRatingProb: 0.47 },
      { name: 'EF 70-200mm f/2.8L IS II USM', weight: 20, focals: [70, 100, 135, 180, 200], apertures: [2.8, 4, 5.6, 8], highRatingProb: 0.34 },
      { name: 'EF 16-35mm f/2.8L III USM', weight: 12, focals: [16, 20, 24, 35], apertures: [2.8, 4, 8, 11], highRatingProb: 0.28 },
      { name: 'Tamron SP 15-30mm F2.8 Di VC USD', weight: 10, focals: [15, 20, 24, 30], apertures: [2.8, 4, 5.6, 8], highRatingProb: 0.3 },
    ],
  },
  {
    camera_raw: 'NIKON Z 7',
    serial: '6018492',
    yearWeights: { 2019: 0.0, 2020: 0.0, 2021: 0.3, 2022: 0.7, 2023: 1.2, 2024: 1.3, 2025: 1.2, 2026: 1.1 },
    cropFactor: 1,
    width: 8256,
    height: 5504,
    fileFormat: 'NEF',
    lenses: [
      { name: 'Nikkor Z 24-70mm f/4 S', weight: 38, focals: [24, 35, 50, 70], apertures: [4, 5.6, 8, 11], highRatingProb: 0.26 },
      { name: 'Nikkor Z 85mm f/1.8 S', weight: 24, focals: [85], apertures: [1.8, 2.2, 2.8, 4], highRatingProb: 0.42 },
      { name: 'Nikkor Z 14-30mm f/4 S', weight: 20, focals: [14, 18, 24, 30], apertures: [4, 5.6, 8, 11], highRatingProb: 0.33 },
      { name: 'Sigma 35mm F1.4 DG HSM Art', weight: 18, focals: [35], apertures: [1.4, 2.0, 2.8, 4, 5.6], highRatingProb: 0.35 },
    ],
  },
  {
    camera_raw: 'Fujifilm X100F',
    serial: '4A005218',
    yearWeights: { 2019: 0.4, 2020: 0.5, 2021: 0.7, 2022: 0.8, 2023: 1.0, 2024: 1.3, 2025: 1.5, 2026: 1.4 },
    cropFactor: 1.528,
    width: 6000,
    height: 4000,
    fileFormat: 'RAF',
    lenses: [
      { name: 'Fujinon 23mm f/2', weight: 100, focals: [23], apertures: [2.0, 2.8, 4, 5.6, 8], highRatingProb: 0.39 },
    ],
  },
  {
    camera_raw: 'Leica Q2',
    serial: '5810293',
    yearWeights: { 2019: 0.0, 2020: 0.0, 2021: 0.0, 2022: 0.2, 2023: 0.9, 2024: 1.2, 2025: 1.3, 2026: 1.2 },
    cropFactor: 1,
    width: 8368,
    height: 5584,
    fileFormat: 'DNG',
    lenses: [
      { name: 'SUMMILUX 1:1.7/28 ASPH.', weight: 100, focals: [28], apertures: [1.7, 2.0, 2.8, 4, 5.6, 8], highRatingProb: 0.45 },
    ],
  },
  {
    camera_raw: 'L1D-20c',
    serial: '1581F5F6',
    yearWeights: { 2019: 0.2, 2020: 0.3, 2021: 0.4, 2022: 0.7, 2023: 0.8, 2024: 0.8, 2025: 0.7, 2026: 0.6 },
    cropFactor: 2.8,
    width: 5472,
    height: 3648,
    fileFormat: 'DNG',
    lenses: [
      { name: 'DJI Mavic 2 Pro (10.3mm f/2.8)', weight: 100, focals: [10.3], focal35Overrides: [28], apertures: [2.8, 4, 5.6, 8], highRatingProb: 0.25 },
    ],
  },
  {
    camera_raw: 'iPhone11,2',
    serial: '',
    yearWeights: { 2019: 0.5, 2020: 0.5, 2021: 0.6, 2022: 0.6, 2023: 0.8, 2024: 0.9, 2025: 0.9, 2026: 0.8 },
    cropFactor: 6.118,
    width: 4032,
    height: 3024,
    fileFormat: 'HEIC',
    lenses: [
      { name: 'iPhone XS back dual camera 4.25mm f/1.8', weight: 100, focals: [4.25, 6.0], focal35Overrides: [26, 52], apertures: [1.8, 2.4], highRatingProb: 0.19 },
    ],
  },
];

const DESTINATIONS = [
  { country: 'United Kingdom', iso: 'GB', state: 'England', city: 'London', lat: 51.5074, lon: -0.1278, weight: 22, source: 'lightroom' },
  { country: 'United Kingdom', iso: 'GB', state: 'Scotland', city: 'Edinburgh', lat: 55.9533, lon: -3.1883, weight: 10, source: 'lightroom' },
  { country: 'Japan', iso: 'JP', state: 'Tokyo', city: 'Tokyo', lat: 35.6762, lon: 139.6503, weight: 15, source: 'lightroom' },
  { country: 'Japan', iso: 'JP', state: 'Kyoto', city: 'Kyoto', lat: 35.0116, lon: 135.7681, weight: 10, source: 'lightroom' },
  { country: 'Italy', iso: 'IT', state: 'Veneto', city: 'Dolomites', lat: 46.5405, lon: 12.1357, weight: 10, source: 'lightroom' },
  { country: 'Italy', iso: 'IT', state: 'Tuscany', city: 'Florence', lat: 43.7696, lon: 11.2558, weight: 6, source: 'lightroom' },
  { country: 'Iceland', iso: 'IS', state: 'Southern', city: 'Vík', lat: 63.4186, lon: -19.006, weight: 10, source: 'offline_gps' },
  { country: 'United States', iso: 'US', state: 'California', city: 'Yosemite', lat: 37.8651, lon: -119.5383, weight: 10, source: 'lightroom' },
  { country: 'United States', iso: 'US', state: 'New York', city: 'New York', lat: 40.7128, lon: -74.006, weight: 7, source: 'lightroom' },
  { country: 'Norway', iso: 'NO', state: 'Nordland', city: 'Lofoten', lat: 68.2086, lon: 13.8834, weight: 8, source: 'offline_gps' },
  { country: 'Switzerland', iso: 'CH', state: 'Valais', city: 'Zermatt', lat: 46.0207, lon: 7.7491, weight: 7, source: 'lightroom' },
  { country: 'France', iso: 'FR', state: 'Île-de-France', city: 'Paris', lat: 48.8566, lon: 2.3522, weight: 7, source: 'lightroom' },
  { country: 'Spain', iso: 'ES', state: 'Canary Islands', city: 'Tenerife', lat: 28.2916, lon: -16.6291, weight: 7, source: 'offline_gps' },
  { country: 'Portugal', iso: 'PT', state: 'Lisbon', city: 'Lisbon', lat: 38.7223, lon: -9.1393, weight: 6, source: 'lightroom' },
  { country: 'Greece', iso: 'GR', state: 'South Aegean', city: 'Santorini', lat: 36.3932, lon: 25.4615, weight: 5, source: 'lightroom' },
  { country: 'Canada', iso: 'CA', state: 'Alberta', city: 'Banff', lat: 51.1784, lon: -115.5708, weight: 6, source: 'lightroom' },
  { country: 'New Zealand', iso: 'NZ', state: 'Otago', city: 'Queenstown', lat: -45.0312, lon: 168.6626, weight: 6, source: 'lightroom' },
  { country: 'Morocco', iso: 'MA', state: 'Marrakech-Safi', city: 'Marrakech', lat: 31.6295, lon: -7.9811, weight: 4, source: 'lightroom' },
  { country: 'Peru', iso: 'PE', state: 'Cusco', city: 'Cusco', lat: -13.5319, lon: -71.9675, weight: 4, source: 'offline_gps' },
  { country: 'Thailand', iso: 'TH', state: 'Chiang Mai', city: 'Chiang Mai', lat: 18.7883, lon: 98.9853, weight: 4, source: 'lightroom' },
  { country: 'Australia', iso: 'AU', state: 'New South Wales', city: 'Sydney', lat: -33.8688, lon: 151.2093, weight: 4, source: 'lightroom' },
  { country: 'Germany', iso: 'DE', state: 'Bavaria', city: 'Munich', lat: 48.1351, lon: 11.582, weight: 4, source: 'lightroom' },
  { country: 'Austria', iso: 'AT', state: 'Tyrol', city: 'Innsbruck', lat: 47.2692, lon: 11.4041, weight: 4, source: 'lightroom' },
  { country: 'South Korea', iso: 'KR', state: 'Seoul', city: 'Seoul', lat: 37.5665, lon: 126.978, weight: 4, source: 'lightroom' },
  { country: 'Mexico', iso: 'MX', state: 'CDMX', city: 'Mexico City', lat: 19.4326, lon: -99.1332, weight: 3, source: 'lightroom' },
  { country: 'India', iso: 'IN', state: 'Rajasthan', city: 'Jaipur', lat: 26.9124, lon: 75.7873, weight: 3, source: 'lightroom' },
];

const HOUR_WEIGHTS = [
  { hour: 5, weight: 3 },
  { hour: 6, weight: 8 },
  { hour: 7, weight: 10 },
  { hour: 8, weight: 8 },
  { hour: 9, weight: 6 },
  { hour: 10, weight: 5 },
  { hour: 11, weight: 4 },
  { hour: 12, weight: 4 },
  { hour: 13, weight: 4 },
  { hour: 14, weight: 5 },
  { hour: 15, weight: 6 },
  { hour: 16, weight: 9 },
  { hour: 17, weight: 13 },
  { hour: 18, weight: 15 },
  { hour: 19, weight: 12 },
  { hour: 20, weight: 7 },
  { hour: 21, weight: 4 },
  { hour: 22, weight: 2 },
  { hour: 23, weight: 1 },
];

const YEAR_COUNTS = [
  { year: 2019, count: 310 },
  { year: 2020, count: 270 },
  { year: 2021, count: 380 },
  { year: 2022, count: 470 },
  { year: 2023, count: 560 },
  { year: 2024, count: 620 },
  { year: 2025, count: 590 },
  { year: 2026, count: 400 },
];

const KEYWORD_POOL = [
  'landscape',
  'street',
  'architecture',
  'golden hour',
  'travel',
  'mountains',
  'portrait',
  'night',
  'coast',
  'autumn',
];

const COLLECTION_POOL = [
  'Portfolio Picks',
  'Print Candidates',
  '2025 Best',
  'Travel Highlights',
  'Monochrome Study',
];

const COLOR_LABELS = [
  { val: 'None', weight: 72 },
  { val: 'Green', weight: 9 },
  { val: 'Yellow', weight: 7 },
  { val: 'Red', weight: 5 },
  { val: 'Blue', weight: 4 },
  { val: 'Purple', weight: 3 },
];

function createArrowBytes(rows) {
  const intNullable = () => makeBuilder({ type: new Int32(), nullValues: [null] });
  const floatNullable = () => makeBuilder({ type: new Float64(), nullValues: [null] });
  const utf8Nullable = () => makeBuilder({ type: new Utf8(), nullValues: [null] });
  const boolBuilder = () => makeBuilder({ type: new Bool() });
  const listUtf8Builder = () =>
    makeBuilder({
      type: new List(Field.new({ name: 'item', type: new Utf8() })),
    });

  const bId = intNullable();
  const bCaptureTime = utf8Nullable();
  const bYear = intNullable();
  const bMonth = intNullable();
  const bDay = intNullable();
  const bHour = intNullable();
  const bDayOfWeek = intNullable();
  const bDateValid = boolBuilder();
  const bCameraRaw = utf8Nullable();
  const bCameraSn = utf8Nullable();
  const bLensRaw = utf8Nullable();
  const bFocalLength = floatNullable();
  const bFocalBucket = utf8Nullable();
  const bFocalLength35mmRaw = floatNullable();
  const bAperture = floatNullable();
  const bApertureBucket = utf8Nullable();
  const bShutterSeconds = floatNullable();
  const bShutterLabel = utf8Nullable();
  const bShutterBucket = utf8Nullable();
  const bIso = intNullable();
  const bIsoBucket = utf8Nullable();
  const bFlashFired = boolBuilder();
  const bHasGps = boolBuilder();
  const bLat = floatNullable();
  const bLon = floatNullable();
  const bCountryRaw = utf8Nullable();
  const bIsoCountryCode = utf8Nullable();
  const bState = utf8Nullable();
  const bCity = utf8Nullable();
  const bSubLocation = utf8Nullable();
  const bLocationSource = utf8Nullable();
  const bRating = intNullable();
  const bPick = intNullable();
  const bColorLabel = utf8Nullable();
  const bFileFormat = utf8Nullable();
  const bIsVirtualCopy = boolBuilder();
  const bIsVideo = boolBuilder();
  const bVideoDuration = floatNullable();
  const bWidth = intNullable();
  const bHeight = intNullable();
  const bMegapixels = floatNullable();
  const bAspectRatio = floatNullable();
  const bOrientation = utf8Nullable();
  const bCropRatio = floatNullable();
  const bIsEdited = boolBuilder();
  const bEditState = utf8Nullable();
  const bIsCropped = boolBuilder();
  const bIsBw = boolBuilder();
  const bIsHdr = boolBuilder();
  const bHasMasks = boolBuilder();
  const bHasAiMasks = boolBuilder();
  const bHasPointColor = boolBuilder();
  const bHasLensBlur = boolBuilder();
  const bHasProfileCorrections = boolBuilder();
  const bHasCaRemoval = boolBuilder();
  const bProcessVersion = utf8Nullable();
  const bWhiteBalance = utf8Nullable();
  const bHasRetouch = boolBuilder();
  const bHasHeal = boolBuilder();
  const bHasClone = boolBuilder();
  const bHasContentAwareRemove = boolBuilder();
  const bHasGenerativeRemove = boolBuilder();
  const bIsHdrMerge = boolBuilder();
  const bIsPano = boolBuilder();
  const bIsAiDenoise = boolBuilder();
  const bIsSuperRes = boolBuilder();
  const bIsRawDetails = boolBuilder();
  const bIsExternalEdit = boolBuilder();
  const bFaceCount = intNullable();
  const bRootFolder = utf8Nullable();
  const bFolderPath = utf8Nullable();
  const bShootName = utf8Nullable();
  const bKeywords = listUtf8Builder();
  const bCollections = listUtf8Builder();

  for (const r of rows) {
    bId.append(r.id);
    bCaptureTime.append(r.capture_time);
    bYear.append(r.year);
    bMonth.append(r.month);
    bDay.append(r.day);
    bHour.append(r.hour);
    bDayOfWeek.append(r.day_of_week);
    bDateValid.append(r.date_valid);
    bCameraRaw.append(r.camera_raw);
    bCameraSn.append(r.camera_sn);
    bLensRaw.append(r.lens_raw);
    bFocalLength.append(r.focal_length);
    bFocalBucket.append(r.focal_length_bucket);
    bFocalLength35mmRaw.append(r.focal_length_35mm_raw);
    bAperture.append(r.aperture);
    bApertureBucket.append(r.aperture_bucket);
    bShutterSeconds.append(r.shutter_seconds);
    bShutterLabel.append(r.shutter_label);
    bShutterBucket.append(r.shutter_bucket);
    bIso.append(r.iso);
    bIsoBucket.append(r.iso_bucket);
    bFlashFired.append(r.flash_fired);
    bHasGps.append(r.has_gps);
    bLat.append(r.lat);
    bLon.append(r.lon);
    bCountryRaw.append(r.country_raw);
    bIsoCountryCode.append(r.iso_country_code);
    bState.append(r.state);
    bCity.append(r.city);
    bSubLocation.append(r.sub_location);
    bLocationSource.append(r.location_source);
    bRating.append(r.rating);
    bPick.append(r.pick);
    bColorLabel.append(r.color_label);
    bFileFormat.append(r.file_format);
    bIsVirtualCopy.append(r.is_virtual_copy);
    bIsVideo.append(r.is_video);
    bVideoDuration.append(r.video_duration);
    bWidth.append(r.width);
    bHeight.append(r.height);
    bMegapixels.append(r.megapixels);
    bAspectRatio.append(r.aspect_ratio);
    bOrientation.append(r.orientation);
    bCropRatio.append(r.crop_ratio);
    bIsEdited.append(r.is_edited);
    bEditState.append(r.edit_state);
    bIsCropped.append(r.is_cropped);
    bIsBw.append(r.is_bw);
    bIsHdr.append(r.is_hdr);
    bHasMasks.append(r.has_masks);
    bHasAiMasks.append(r.has_ai_masks);
    bHasPointColor.append(r.has_point_color);
    bHasLensBlur.append(r.has_lens_blur);
    bHasProfileCorrections.append(r.has_profile_corrections);
    bHasCaRemoval.append(r.has_ca_removal);
    bProcessVersion.append(r.process_version);
    bWhiteBalance.append(r.white_balance);
    bHasRetouch.append(r.has_retouch);
    bHasHeal.append(r.has_heal);
    bHasClone.append(r.has_clone);
    bHasContentAwareRemove.append(r.has_content_aware_remove);
    bHasGenerativeRemove.append(r.has_generative_remove);
    bIsHdrMerge.append(r.is_hdr_merge);
    bIsPano.append(r.is_pano);
    bIsAiDenoise.append(r.is_ai_denoise);
    bIsSuperRes.append(r.is_super_res);
    bIsRawDetails.append(r.is_raw_details);
    bIsExternalEdit.append(r.is_external_edit);
    bFaceCount.append(r.face_count);
    bRootFolder.append(r.root_folder);
    bFolderPath.append(r.folder_path);
    bShootName.append(r.shoot_name);
    bKeywords.append(r.keywords);
    bCollections.append(r.collections);
  }

  const table = new Table({
    id: bId.finish().toVector(),
    capture_time: bCaptureTime.finish().toVector(),
    year: bYear.finish().toVector(),
    month: bMonth.finish().toVector(),
    day: bDay.finish().toVector(),
    hour: bHour.finish().toVector(),
    day_of_week: bDayOfWeek.finish().toVector(),
    date_valid: bDateValid.finish().toVector(),
    camera_raw: bCameraRaw.finish().toVector(),
    camera_sn: bCameraSn.finish().toVector(),
    lens_raw: bLensRaw.finish().toVector(),
    focal_length: bFocalLength.finish().toVector(),
    focal_length_bucket: bFocalBucket.finish().toVector(),
    focal_length_35mm_raw: bFocalLength35mmRaw.finish().toVector(),
    aperture: bAperture.finish().toVector(),
    aperture_bucket: bApertureBucket.finish().toVector(),
    shutter_seconds: bShutterSeconds.finish().toVector(),
    shutter_label: bShutterLabel.finish().toVector(),
    shutter_bucket: bShutterBucket.finish().toVector(),
    iso: bIso.finish().toVector(),
    iso_bucket: bIsoBucket.finish().toVector(),
    flash_fired: bFlashFired.finish().toVector(),
    has_gps: bHasGps.finish().toVector(),
    lat: bLat.finish().toVector(),
    lon: bLon.finish().toVector(),
    country_raw: bCountryRaw.finish().toVector(),
    iso_country_code: bIsoCountryCode.finish().toVector(),
    state: bState.finish().toVector(),
    city: bCity.finish().toVector(),
    sub_location: bSubLocation.finish().toVector(),
    location_source: bLocationSource.finish().toVector(),
    rating: bRating.finish().toVector(),
    pick: bPick.finish().toVector(),
    color_label: bColorLabel.finish().toVector(),
    file_format: bFileFormat.finish().toVector(),
    is_virtual_copy: bIsVirtualCopy.finish().toVector(),
    is_video: bIsVideo.finish().toVector(),
    video_duration: bVideoDuration.finish().toVector(),
    width: bWidth.finish().toVector(),
    height: bHeight.finish().toVector(),
    megapixels: bMegapixels.finish().toVector(),
    aspect_ratio: bAspectRatio.finish().toVector(),
    orientation: bOrientation.finish().toVector(),
    crop_ratio: bCropRatio.finish().toVector(),
    is_edited: bIsEdited.finish().toVector(),
    edit_state: bEditState.finish().toVector(),
    is_cropped: bIsCropped.finish().toVector(),
    is_bw: bIsBw.finish().toVector(),
    is_hdr: bIsHdr.finish().toVector(),
    has_masks: bHasMasks.finish().toVector(),
    has_ai_masks: bHasAiMasks.finish().toVector(),
    has_point_color: bHasPointColor.finish().toVector(),
    has_lens_blur: bHasLensBlur.finish().toVector(),
    has_profile_corrections: bHasProfileCorrections.finish().toVector(),
    has_ca_removal: bHasCaRemoval.finish().toVector(),
    process_version: bProcessVersion.finish().toVector(),
    white_balance: bWhiteBalance.finish().toVector(),
    has_retouch: bHasRetouch.finish().toVector(),
    has_heal: bHasHeal.finish().toVector(),
    has_clone: bHasClone.finish().toVector(),
    has_content_aware_remove: bHasContentAwareRemove.finish().toVector(),
    has_generative_remove: bHasGenerativeRemove.finish().toVector(),
    is_hdr_merge: bIsHdrMerge.finish().toVector(),
    is_pano: bIsPano.finish().toVector(),
    is_ai_denoise: bIsAiDenoise.finish().toVector(),
    is_super_res: bIsSuperRes.finish().toVector(),
    is_raw_details: bIsRawDetails.finish().toVector(),
    is_external_edit: bIsExternalEdit.finish().toVector(),
    face_count: bFaceCount.finish().toVector(),
    root_folder: bRootFolder.finish().toVector(),
    folder_path: bFolderPath.finish().toVector(),
    shoot_name: bShootName.finish().toVector(),
    keywords: bKeywords.finish().toVector(),
    collections: bCollections.finish().toVector(),
  });

  return tableToIPC(table, 'stream');
}

function sqlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function medianNumeric(sorted) {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Match exactMedianSql for a short interval spanning midnight.
function medianLocalSeconds(sorted) {
  const pm = sorted.findIndex(t => t >= 43200);
  if (pm <= 0 || sorted[pm] - sorted[pm - 1] <= 43200) return medianNumeric(sorted);
  const overnight = sorted.slice(pm).map(t => t - 86400).concat(sorted.slice(0, pm));
  return (medianNumeric(overnight) + 86400) % 86400;
}

async function main() {
  const sensorDb = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'camera-sensors.json'), 'utf8'));

  // Verify every camera in CAMERAS resolves as expected
  for (const cam of CAMERAS) {
    if (cam.camera_raw === 'iPhone11,2') {
      console.log(`Camera ${cam.camera_raw} -> canonical: ${canonicalCameraName(sensorDb, cam.camera_raw)} (alias)`);
      continue;
    }
    const resolved = lookupSensorDb(sensorDb, cam.camera_raw);
    if (!resolved) {
      throw new Error(`Camera ${cam.camera_raw} did not resolve in camera-sensors.json`);
    }
    console.log(
      `Camera ${cam.camera_raw} -> canonical: ${canonicalCameraName(sensorDb, cam.camera_raw)}, crop=${resolved.cropFactor}, brand=${resolved.brand}, mount=${resolved.mount}`
    );
  }

  const rand = mulberry32(20261213);
  const rows = [];
  const cleanProjection = [];
  let nextId = 1;

  for (const { year, count } of YEAR_COUNTS) {
    const weightedCams = CAMERAS.map((c) => ({ ...c, weight: c.yearWeights[year] ?? 0 })).filter(
      (c) => c.weight > 0
    );
    for (let i = 0; i < count; i++) {
      const cam = pickWeighted(rand, weightedCams);
      const lens = pickWeighted(rand, cam.lenses);
      const dest = pickWeighted(rand, DESTINATIONS);
      const month = 1 + Math.floor(rand() * 12);
      const day = 1 + Math.floor(rand() * 28);
      const hour = pickWeighted(rand, HOUR_WEIGHTS).hour;
      const minute = Math.floor(rand() * 60);
      const second = Math.floor(rand() * 60);
      const captureTime = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`;
      const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();

      const focalIdx = Math.floor(rand() * lens.focals.length);
      const focalLength = lens.focals[focalIdx];
      const focalLength35mmRaw = lens.focal35Overrides
        ? lens.focal35Overrides[focalIdx]
        : Math.round(focalLength * cam.cropFactor * 10) / 10;
      const aperture = lens.apertures[Math.floor(rand() * lens.apertures.length)];
      // Correlate shutter speed & ISO with lighting regime so Exposure Triangle heatmap has clear structure
      let shutterPool;
      let isoPool;
      if (hour >= 19 || hour <= 5) {
        // Low light / blue hour / night: slower shutters & higher ISO, plus occasional tripod long exposures
        shutterPool = [1 / 250, 1 / 125, 1 / 60, 1 / 30, 1 / 15, 1 / 4, 0.5, 2, 8];
        isoPool = [400, 800, 1600, 1600, 3200, 3200, 6400, 6400, 12800];
      } else if (hour >= 9 && hour <= 15) {
        // Bright daylight: crisp fast shutters & base ISO
        shutterPool = [1 / 4000, 1 / 2000, 1 / 1000, 1 / 1000, 1 / 500, 1 / 250, 1 / 125];
        isoPool = [100, 100, 100, 160, 200, 200, 400];
      } else {
        // Golden hour / indoor mixed light
        shutterPool = [1 / 1000, 1 / 500, 1 / 250, 1 / 250, 1 / 125, 1 / 60, 1 / 30, 1 / 15];
        isoPool = [100, 200, 200, 400, 400, 800, 1600, 3200];
      }
      const shutterSeconds = shutterPool[Math.floor(rand() * shutterPool.length)];
      const iso = isoPool[Math.floor(rand() * isoPool.length)];

      const isVideo = rand() < 0.04;
      const isVirtualCopy = !isVideo && rand() < 0.015;
      const hasGps = rand() < 0.88;
      const lat = hasGps ? Number((dest.lat + (rand() - 0.5) * 0.25).toFixed(5)) : null;
      const lon = hasGps ? Number((dest.lon + (rand() - 0.5) * 0.25).toFixed(5)) : null;
      const locSource = hasGps ? dest.source : 'none';

      // The sample simulates correlated choices. The chart reads only the pick flag.
      const highRating = rand() < lens.highRatingProb;
      const pick = highRating ? (rand() < 0.72 ? 1 : 0) : rand() < 0.08 ? -1 : 0;
      const rating = highRating
        ? pick === 1
          ? rand() < 0.45
            ? 5
            : 4
          : 3
        : rand() < 0.14
          ? 2
          : rand() < 0.08
            ? 1
            : 0;
      const colorLabel = pickWeighted(rand, COLOR_LABELS).val;

      const isPortrait = rand() < 0.28;
      const w = isPortrait ? cam.height : cam.width;
      const h = isPortrait ? cam.width : cam.height;
      const isEdited = !isVideo && rand() < 0.58;
      const isCropped = isEdited && rand() < 0.34;
      const isBw = isEdited && rand() < 0.11;
      const hasMasks = isEdited && rand() < 0.42;
      const hasAiMasks = hasMasks && year >= 2022 && rand() < 0.72;
      const hasPointColor = isEdited && year >= 2023 && rand() < 0.28;
      const hasHeal = isEdited && rand() < 0.22;
      const hasGenRemove = isEdited && year >= 2024 && rand() < 0.14;
      const isHdrMerge = !isVideo && rand() < 0.05;
      const isPano = !isVideo && rand() < 0.04;
      const isAiDenoise = isEdited && year >= 2023 && iso >= 1600 && rand() < 0.5;

      const kwCount = rand() < 0.65 ? (rand() < 0.4 ? 2 : 1) : 0;
      const keywords = [];
      for (let k = 0; k < kwCount; k++) {
        const kw = KEYWORD_POOL[Math.floor(rand() * KEYWORD_POOL.length)];
        if (!keywords.includes(kw)) keywords.push(kw);
      }
      const collections = highRating && rand() < 0.55 ? [COLLECTION_POOL[Math.floor(rand() * COLLECTION_POOL.length)]] : [];

      const row = {
        id: nextId++,
        capture_time: captureTime,
        year,
        month,
        day,
        hour,
        day_of_week: dayOfWeek,
        date_valid: true,
        camera_raw: cam.camera_raw,
        camera_sn: cam.serial,
        lens_raw: lens.name,
        focal_length: focalLength,
        focal_length_bucket: bucketFocalLength(focalLength),
        focal_length_35mm_raw: focalLength35mmRaw,
        aperture,
        aperture_bucket: bucketAperture(aperture),
        shutter_seconds: shutterSeconds,
        shutter_label: formatShutterLabel(shutterSeconds),
        shutter_bucket: bucketShutter(shutterSeconds),
        iso,
        iso_bucket: bucketIso(iso),
        flash_fired: rand() < 0.03,
        has_gps: hasGps,
        lat,
        lon,
        country_raw: hasGps ? dest.country : '',
        iso_country_code: hasGps ? dest.iso : '',
        state: hasGps ? dest.state : '',
        city: hasGps ? dest.city : '',
        sub_location: '',
        location_source: locSource,
        rating,
        pick,
        color_label: colorLabel,
        file_format: isVideo ? 'MP4' : cam.fileFormat,
        is_virtual_copy: isVirtualCopy,
        is_video: isVideo,
        video_duration: isVideo ? Number((5 + rand() * 45).toFixed(1)) : null,
        width: w,
        height: h,
        megapixels: Number(((w * h) / 1_000_000).toFixed(1)),
        aspect_ratio: Number((w / h).toFixed(3)),
        orientation: isPortrait ? 'Portrait' : 'Landscape',
        crop_ratio: isCropped ? Number((0.68 + rand() * 0.25).toFixed(3)) : null,
        is_edited: isEdited,
        edit_state: isEdited ? 'Adjusted' : 'Untouched',
        is_cropped: isCropped,
        is_bw: isBw,
        is_hdr: isEdited && rand() < 0.14,
        has_masks: hasMasks,
        has_ai_masks: hasAiMasks,
        has_point_color: hasPointColor,
        has_lens_blur: isEdited && year >= 2023 && rand() < 0.06,
        has_profile_corrections: isEdited && rand() < 0.8,
        has_ca_removal: isEdited && rand() < 0.65,
        process_version: year >= 2024 ? '15.4' : year >= 2021 ? '11.0' : '10.0',
        white_balance: rand() < 0.72 ? 'As Shot' : 'Custom',
        has_retouch: hasHeal || hasGenRemove,
        has_heal: hasHeal,
        has_clone: false,
        has_content_aware_remove: false,
        has_generative_remove: hasGenRemove,
        is_hdr_merge: isHdrMerge,
        is_pano: isPano,
        is_ai_denoise: isAiDenoise,
        is_super_res: false,
        is_raw_details: false,
        is_external_edit: isEdited && rand() < 0.05,
        face_count: rand() < 0.15 ? 1 : 0,
        root_folder: String(year),
        folder_path: `${year}.${String(month).padStart(2, '0')} ${dest.city}/`,
        shoot_name: `${year}.${String(month).padStart(2, '0')} ${dest.city}`,
        keywords,
        collections,
      };
      rows.push(row);

      if (!isVideo && !isVirtualCopy) {
        cleanProjection.push({
          year,
          hour,
          captureSeconds: hour * 3600 + minute * 60 + second,
          camera: canonicalCameraName(sensorDb, cam.camera_raw),
          sensorFormat: classifySensorFormat(cam.cropFactor),
          lens: lens.name,
          lensBrand: resolveLensBrand(lens.name),
          country: hasGps ? dest.country : 'Unknown',
          city: hasGps ? dest.city : '',
          hasGps,
          lat,
          lon,
          focal35Raw: focalLength35mmRaw,
          focal35Bucket: bucketFocalLength(focalLength35mmRaw),
          apertureBucket: bucketAperture(aperture),
          shutterBucket: bucketShutter(shutterSeconds),
          isoBucket: bucketIso(iso),
          picked: pick === 1,
          isCropped,
          hasAiMasks,
          isHdrEdit: row.is_hdr,
          hasPointColor,
          isAiDenoise,
          hasGenRemove,
          keywords,
        });
      }
    }
  }

  const ipcBytes = createArrowBytes(rows);
  const photoCount = rows.filter((r) => !r.is_video).length;
  const videoCount = rows.filter((r) => r.is_video).length;
  const withGpsCount = rows.filter((r) => r.has_gps).length;
  const withoutGpsCount = rows.length - withGpsCount;
  const lightroomLocationCount = rows.filter((r) => r.location_source === 'lightroom').length;
  const offlineGpsFilled = rows.filter((r) => r.location_source === 'offline_gps').length;

  const embeddedMeta = {
    schemaVersion: 2,
    sourceFileName: 'LRStat-Sample-Catalog.lrcat',
    sourceFileSizeBytes: 248_500_000,
    ingestedAt: '2026-12-13T12:00:00.000Z',
    scanDurationMs: 1420,
    bytesReadFromDisk: 18_400_000,
    withGpsCount,
    withoutGpsCount,
    lightroomLocationCount,
    offlineGpsFilled,
    catalogDbVersion: '1400',
  };

  const duckdb = require(path.join(ROOT, 'node_modules', '@duckdb', 'duckdb-wasm', 'dist', 'duckdb-node-blocking.cjs'));
  const bundles = {
    mvp: { mainModule: path.join(ROOT, 'node_modules', '@duckdb', 'duckdb-wasm', 'dist', 'duckdb-mvp.wasm') },
    eh: { mainModule: path.join(ROOT, 'node_modules', '@duckdb', 'duckdb-wasm', 'dist', 'duckdb-eh.wasm') },
  };
  const db = await duckdb.createDuckDB(bundles, new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), duckdb.NODE_RUNTIME);
  await db.instantiate();
  const conn = db.connect();
  const extDir = path.join(os.tmpdir(), 'lrstat-duckdb-ext');
  fs.mkdirSync(extDir, { recursive: true });
  conn.query(`SET extension_directory=${sqlQuote(extDir)}`);

  const tmpParquet = path.join(os.tmpdir(), `lrstat-sample-${process.pid}.parquet`);
  fs.rmSync(tmpParquet, { force: true });
  fs.rmSync(`${tmpParquet}.tmp`, { force: true });

  await conn.insertArrowFromIPCStream(ipcBytes, { name: 'photos_raw', create: true });
  const copySql = `COPY photos_raw TO ${sqlQuote(tmpParquet)} (FORMAT PARQUET, COMPRESSION ZSTD, KV_METADATA { lrstat_meta: ${sqlQuote(JSON.stringify(embeddedMeta))} })`;
  conn.query(copySql);
  const pqBytes = fs.readFileSync(tmpParquet);
  fs.rmSync(tmpParquet, { force: true });
  conn.close();

  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_LRSTAT, pqBytes);

  // Build pre-computed showcase chart datasets from cleanProjection (matching default GlobalFilters: media='photos', excludeVirtualCopies=true)
  const yearCamMap = new Map();
  const focalApMap = new Map();
  const countryMap = new Map();
  const hourMap = new Map();
  const captureSeconds = [];
  const lensMap = new Map();
  const lensBrandLensMap = new Map();
  const focalCamMap = new Map();
  const focalCamValuesMap = new Map();
  const developYearMap = new Map();
  const sensorYearMap = new Map();
  const shutterIsoMap = new Map();
  const keywordMap = new Map();
  const distinctCameras = new Set();
  const distinctLenses = new Set();
  const distinctCountries = new Set();

  for (const p of cleanProjection) {
    distinctCameras.add(p.camera);
    distinctLenses.add(p.lens);
    if (p.country !== 'Unknown') {
      distinctCountries.add(p.country);
      countryMap.set(p.country, (countryMap.get(p.country) ?? 0) + 1);
    }

    const ycKey = `${p.year}:::${p.camera}`;
    yearCamMap.set(ycKey, (yearCamMap.get(ycKey) ?? 0) + 1);

    if (p.focal35Bucket !== 'Unknown' && p.apertureBucket !== 'Unknown') {
      const faKey = `${p.focal35Bucket}:::${p.apertureBucket}`;
      focalApMap.set(faKey, (focalApMap.get(faKey) ?? 0) + 1);
    }

    hourMap.set(p.hour, (hourMap.get(p.hour) ?? 0) + 1);
    captureSeconds.push(p.captureSeconds);

    const ls = lensMap.get(p.lens) ?? { total: 0, picks: 0 };
    ls.total += 1;
    if (p.picked) ls.picks += 1;
    lensMap.set(p.lens, ls);

    if (p.lensBrand !== 'Unknown') {
      const lblKey = `${p.lensBrand}:::${p.lens}`;
      lensBrandLensMap.set(lblKey, (lensBrandLensMap.get(lblKey) ?? 0) + 1);
    }

    if (p.focal35Bucket !== 'Unknown') {
      const fcKey = `${p.focal35Bucket}:::${p.camera}`;
      focalCamMap.set(fcKey, (focalCamMap.get(fcKey) ?? 0) + 1);
      const arr = focalCamValuesMap.get(p.camera) ?? [];
      arr.push(p.focal35Raw);
      focalCamValuesMap.set(p.camera, arr);
    }

    const devFeatures = [
      ['Cropped', p.isCropped],
      ['AI Masks', p.hasAiMasks],
      ['HDR Edit', p.isHdrEdit],
      ['Point Color', p.hasPointColor],
      ['AI Denoise', p.isAiDenoise],
      ['Generative Remove', p.hasGenRemove],
    ];
    for (const [featName, enabled] of devFeatures) {
      if (enabled) {
        const dyKey = `${p.year}:::${featName}`;
        developYearMap.set(dyKey, (developYearMap.get(dyKey) ?? 0) + 1);
      }
    }

    const syKey = `${p.year}:::${p.sensorFormat}`;
    sensorYearMap.set(syKey, (sensorYearMap.get(syKey) ?? 0) + 1);

    if (p.shutterBucket !== 'Unknown' && p.isoBucket !== 'Unknown') {
      const siKey = `${p.shutterBucket}:::${p.isoBucket}`;
      shutterIsoMap.set(siKey, (shutterIsoMap.get(siKey) ?? 0) + 1);
    }

    for (const kw of p.keywords) {
      const label = kw.replace(/\b\w/g, (ch) => ch.toUpperCase());
      keywordMap.set(label, (keywordMap.get(label) ?? 0) + 1);
    }
  }

  captureSeconds.sort((a, b) => a - b);
  const medianSeconds = medianLocalSeconds(captureSeconds);

  // Sort cameras by total descending for consistent legend ordering
  const camTotals = new Map();
  for (const [key, cnt] of yearCamMap.entries()) {
    const [, cam] = key.split(':::');
    camTotals.set(cam, (camTotals.get(cam) ?? 0) + cnt);
  }
  const orderedCameras = Array.from(camTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => c);

  const yearCameraRows = [];
  for (const { year } of YEAR_COUNTS) {
    for (const cam of orderedCameras) {
      const cnt = yearCamMap.get(`${year}:::${cam}`) ?? 0;
      if (cnt > 0) {
        yearCameraRows.push({
          x_val: String(year),
          series_val: cam,
          metric_val: cnt,
          row_count: cnt,
        });
      }
    }
  }

  const focalApertureCells = [];
  for (const [key, cnt] of focalApMap.entries()) {
    const [x_val, y_val] = key.split(':::');
    focalApertureCells.push({ x_val, y_val, metric_val: cnt });
  }

  const countryRows = Array.from(countryMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([x_val, cnt]) => ({
      x_val,
      series_val: 'Total',
      metric_val: cnt,
      row_count: cnt,
    }));

  const hourRows = Array.from(hourMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([hr, cnt]) => ({
      x_val: `${String(hr).padStart(2, '0')}:00`,
      series_val: 'Total',
      metric_val: cnt,
      row_count: cnt,
      x_median: medianSeconds,
    }));

  const topLensesPickRows = Array.from(lensMap.entries())
    .map(([lens, stats]) => ({
      x_val: lens,
      series_val: 'Total',
      metric_val: Math.round((10000 * stats.picks) / stats.total) / 100,
      row_count: stats.total,
    }))
    .sort((a, b) => b.metric_val - a.metric_val)
    .slice(0, 10);

  // Top Lens Brands stacked by individual Lens
  const brandTotals = new Map();
  const lensTotals = new Map();
  for (const [key, cnt] of lensBrandLensMap.entries()) {
    const [brand, lens] = key.split(':::');
    brandTotals.set(brand, (brandTotals.get(brand) ?? 0) + cnt);
    lensTotals.set(lens, (lensTotals.get(lens) ?? 0) + cnt);
  }
  const orderedBrands = Array.from(brandTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([b]) => b);
  const orderedBrandLenses = Array.from(lensTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([l]) => l);
  const lensBrandByLensRows = [];
  for (const brand of orderedBrands) {
    for (const lens of orderedBrandLenses) {
      const cnt = lensBrandLensMap.get(`${brand}:::${lens}`) ?? 0;
      if (cnt > 0) {
        lensBrandByLensRows.push({
          x_val: brand,
          series_val: lens,
          metric_val: cnt,
          row_count: cnt,
        });
      }
    }
  }

  // Multi-series Focal Length (35mm) by Camera with exact per-camera median
  const focalCameras = orderedCameras.slice(0, 6);
  const camFocalMedian = new Map();
  for (const cam of focalCameras) {
    const vals = (focalCamValuesMap.get(cam) ?? []).slice().sort((a, b) => a - b);
    const med = medianNumeric(vals);
    if (med !== null) camFocalMedian.set(cam, med);
  }
  const usedFocalBuckets = FOCAL_LENGTH_BUCKET_ORDER.filter((b) =>
    focalCameras.some((cam) => (focalCamMap.get(`${b}:::${cam}`) ?? 0) > 0)
  );
  const focalByCameraRows = [];
  for (const bucket of usedFocalBuckets) {
    for (const cam of focalCameras) {
      const cnt = focalCamMap.get(`${bucket}:::${cam}`) ?? 0;
      const med = camFocalMedian.get(cam);
      focalByCameraRows.push({
        x_val: bucket,
        series_val: cam,
        metric_val: cnt,
        row_count: cnt,
        ...(med !== undefined ? { x_median: med } : {}),
      });
    }
  }

  // Develop & AI features over time
  const developSeries = ['Cropped', 'AI Masks', 'HDR Edit', 'Point Color', 'AI Denoise', 'Generative Remove'];
  const developTimelineRows = [];
  for (const { year } of YEAR_COUNTS) {
    for (const feat of developSeries) {
      const cnt = developYearMap.get(`${year}:::${feat}`) ?? 0;
      developTimelineRows.push({
        x_val: String(year),
        series_val: feat,
        metric_val: cnt,
        row_count: cnt,
      });
    }
  }

  // Sensor Format share by year
  const sensorFormats = ['Full Frame', 'APS-C', '1-inch', 'Compact / Small'];
  const sensorFormatYearRows = [];
  for (const { year } of YEAR_COUNTS) {
    for (const fmt of sensorFormats) {
      const cnt = sensorYearMap.get(`${year}:::${fmt}`) ?? 0;
      if (cnt > 0) {
        sensorFormatYearRows.push({
          x_val: String(year),
          series_val: fmt,
          metric_val: cnt,
          row_count: cnt,
        });
      }
    }
  }

  // Shutter x ISO heatmap
  const shutterIsoCells = [];
  for (const [key, cnt] of shutterIsoMap.entries()) {
    const [x_val, y_val] = key.split(':::');
    shutterIsoCells.push({ x_val, y_val, metric_val: cnt });
  }

  // Top keywords treemap
  const keywordRows = Array.from(keywordMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([x_val, cnt]) => ({
      x_val,
      series_val: 'Total',
      metric_val: cnt,
      row_count: cnt,
    }));

  // GPS cluster points (0.15° grid buckets) matching TravelDashboard GpsPointRow shape
  const GPS_GRID_STEP = 0.15;
  const gpsCellMap = new Map();
  for (const p of cleanProjection) {
    if (!p.hasGps || p.lat === null || p.lon === null) continue;
    const cellLat = Math.round(p.lat / GPS_GRID_STEP) * GPS_GRID_STEP;
    const cellLon = Math.round(p.lon / GPS_GRID_STEP) * GPS_GRID_STEP;
    const key = `${cellLat.toFixed(4)}:::${cellLon.toFixed(4)}`;
    let cell = gpsCellMap.get(key);
    if (!cell) {
      cell = {
        latSum: 0,
        lonSum: 0,
        cnt: 0,
        countryCounts: new Map(),
        cityCounts: new Map(),
      };
      gpsCellMap.set(key, cell);
    }
    cell.latSum += p.lat;
    cell.lonSum += p.lon;
    cell.cnt += 1;
    cell.countryCounts.set(p.country, (cell.countryCounts.get(p.country) ?? 0) + 1);
    if (p.city) {
      cell.cityCounts.set(p.city, (cell.cityCounts.get(p.city) ?? 0) + 1);
    }
  }
  const pickTopLabel = (countsMap, fallback) => {
    let best = fallback;
    let bestCnt = -1;
    for (const [label, cnt] of countsMap.entries()) {
      if (cnt > bestCnt) {
        best = label;
        bestCnt = cnt;
      }
    }
    return best;
  };
  const gpsPoints = Array.from(gpsCellMap.values())
    .map((cell) => ({
      lat: Number((cell.latSum / cell.cnt).toFixed(4)),
      lon: Number((cell.lonSum / cell.cnt).toFixed(4)),
      cnt: cell.cnt,
      country: pickTopLabel(cell.countryCounts, 'Unknown'),
      city: pickTopLabel(cell.cityCounts, ''),
    }))
    .sort((a, b) => b.cnt - a.cnt);

  const summary = {
    totalShots: cleanProjection.length,
    totalItems: rows.length,
    photoCount,
    videoCount,
    camerasCount: distinctCameras.size,
    lensesCount: distinctLenses.size,
    countriesCount: distinctCountries.size,
    yearSpan: `${YEAR_COUNTS[0].year}–${YEAR_COUNTS[YEAR_COUNTS.length - 1].year}`,
  };

  const tsContent = `// Generated by scripts/generate-sample-catalog.mjs — do not edit manually.
import type { ExplorerRow, GpsPointRow, HeatmapCell } from './duckdbEngine';

export const SAMPLE_SUMMARY = ${JSON.stringify(summary, null, 2)} as const;

export const SAMPLE_YEAR_CAMERA_ROWS: ExplorerRow[] = ${JSON.stringify(yearCameraRows, null, 2)};

export const SAMPLE_FOCAL_APERTURE_CELLS: HeatmapCell[] = ${JSON.stringify(focalApertureCells, null, 2)};

export const SAMPLE_COUNTRY_ROWS: ExplorerRow[] = ${JSON.stringify(countryRows, null, 2)};

export const SAMPLE_HOUR_ROWS: ExplorerRow[] = ${JSON.stringify(hourRows, null, 2)};

export const SAMPLE_TOP_LENSES_PICK_ROWS: ExplorerRow[] = ${JSON.stringify(topLensesPickRows, null, 2)};

export const SAMPLE_LENS_BRAND_BY_LENS_ROWS: ExplorerRow[] = ${JSON.stringify(lensBrandByLensRows, null, 2)};

export const SAMPLE_FOCAL_BY_CAMERA_ROWS: ExplorerRow[] = ${JSON.stringify(focalByCameraRows, null, 2)};

export const SAMPLE_DEVELOP_TIMELINE_ROWS: ExplorerRow[] = ${JSON.stringify(developTimelineRows, null, 2)};

export const SAMPLE_SENSOR_FORMAT_YEAR_ROWS: ExplorerRow[] = ${JSON.stringify(sensorFormatYearRows, null, 2)};

export const SAMPLE_SHUTTER_ISO_CELLS: HeatmapCell[] = ${JSON.stringify(shutterIsoCells, null, 2)};

export const SAMPLE_KEYWORDS_ROWS: ExplorerRow[] = ${JSON.stringify(keywordRows, null, 2)};

export const SAMPLE_GPS_POINTS: GpsPointRow[] = ${JSON.stringify(gpsPoints, null, 2)};
`;

  fs.writeFileSync(OUTPUT_SHOWCASE_TS, tsContent, 'utf8');
  console.log(
    `Generated ${OUTPUT_LRSTAT} (${(pqBytes.byteLength / 1024).toFixed(1)} KB, ${rows.length} rows) and ${OUTPUT_SHOWCASE_TS}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
