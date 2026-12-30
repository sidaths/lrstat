import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Compression, Table, WriterPropertiesBuilder, writeParquet } from 'parquet-wasm/node';
import {
  bucketAperture,
  bucketFocalLength,
  bucketIso,
  bucketShutter,
  formatShutterLabel,
} from '../src/lib/exifFormat';
import { openAnalyticsCatalog, openSnapshot } from '../src/lib/nodeAnalytics';
import { SAVED_DEVELOP_COLUMNS, SAVED_DEVELOP_TOOLS } from '../src/lib/savedDevelopTools';
import { SAVED_MASK_TYPES } from '../src/lib/savedMaskTypes';
import { formatBytes } from '../src/lib/snapshotMeta';
import { SHOWCASE_CLUSTERS, SHOWCASE_DEVELOP, SHOWCASE_QUERIES, showcaseExplorerConfig } from '../src/lib/showcaseQueries';
import { createPhotoArrowAccumulator } from '../src/workers/photoArrow';
import { emptyDevelopHistory } from '../src/workers/developHistory';
import { generateSampleWorkflows, SAMPLE_SCAN_TIME } from './sample-workflows.mjs';
import { emptyXmp } from '../src/workers/photoSchema';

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

function pickWeighted(rand, items) {
  const total = items.reduce((acc, item) => acc + item.weight, 0);
  let r = rand() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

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

const EXPOSURE_PROGRAMS = [
  { code: 3, weight: 60 }, // Aperture priority
  { code: 1, weight: 20 }, // Manual
  { code: 2, weight: 12 }, // Normal program
  { code: 4, weight: 8 },  // Shutter priority
];

const METERING_MODES = [
  { code: 5, weight: 68 }, // Pattern
  { code: 2, weight: 20 }, // Center-weighted average
  { code: 3, weight: 9 },  // Spot
  { code: 6, weight: 3 },  // Partial
];

function generateCaptureSettings(row, rand) {
  if (row.is_video || rand() < 0.12) return emptyXmp;

  // Gradually shift the sample's bias toward underexposure across the years.
  const yearOffset = row.year - YEAR_COUNTS[0].year;
  const negativeShare = 0.14 + yearOffset * 0.025;
  const positiveShare = 0.23 - yearOffset * 0.012;
  const roll = rand();
  const magnitude = (1 + Math.floor(rand() * 3)) / 3;
  let bias = 0;
  if (roll < negativeShare) bias = -magnitude;
  else if (roll < negativeShare + positiveShare) bias = magnitude;

  return {
    ...emptyXmp,
    xmp_status: 'complete',
    xmp_exposure_bias_ev: rand() < 0.03 ? null : bias,
    xmp_exposure_program: rand() < 0.03 ? null : pickWeighted(rand, EXPOSURE_PROGRAMS).code,
    xmp_metering_mode: rand() < 0.03 ? null : pickWeighted(rand, METERING_MODES).code,
  };
}

const savedToolById = new Map(SAVED_DEVELOP_TOOLS.map(tool => [tool.id, tool]));
const manualMaskTypes = SAVED_MASK_TYPES.filter(type => !type.ai);
const aiMaskTypes = SAVED_MASK_TYPES.filter(type => type.ai);

function generateSavedInventory(row, rand) {
  const saved = Object.fromEntries(SAVED_DEVELOP_COLUMNS.map(column => [column, row.is_video ? null : 0]));
  saved.mask_type_bits = row.is_video ? null : 0;
  if (!row.is_edited) return saved;

  function addTool(id, chance) {
    if (rand() < chance) {
      const { column, bit } = savedToolById.get(id);
      saved[column] |= bit;
    }
  }

  // The history includes basic tone controls for edited photos. The saved
  // state also shows controls retained after presets and later adjustments.
  addTool('global_exposure', 0.83);
  addTool('global_contrast', 0.68);
  addTool('global_highlights', 0.48);
  addTool('global_shadows', 0.52);
  addTool('global_clarity', 0.30);
  addTool('global_texture', 0.34);
  addTool('global_dehaze', 0.20);
  addTool('global_sharpening', 0.24);
  addTool('global_point_curve', 0.14);
  addTool('global_color_grading', 0.11);
  if (row.white_balance === 'Custom') addTool('global_white_balance', 1);
  if (row.iso >= 1600) addTool('global_luminance_noise', 0.29);
  if (row.is_bw) {
    addTool('global_bw_mix', 0.35);
  } else {
    addTool('global_hue_orange', 0.11);
    addTool('global_saturation_blue', 0.18);
    addTool('global_luminance_green', 0.13);
    if (row.has_point_color) addTool('global_point_color', 0.84);
  }

  if (row.has_masks) {
    // Preserve the broad mask flags, including masked photos whose type
    // status was unavailable. Some AI selections also use a manual mask.
    const aiTypesInYear = aiMaskTypes.filter(({ key }) =>
      (key !== 'mask_landscape' || row.year >= 2025) && (key !== 'mask_objects' || row.year >= 2023));
    const choose = types => types[Math.floor(rand() * types.length)].bit;
    if (rand() < 0.06) {
      saved.mask_type_bits = null;
    } else {
      saved.mask_type_bits = row.has_ai_masks ? choose(aiTypesInYear) : choose(manualMaskTypes);
      if (rand() < 0.21) saved.mask_type_bits |= choose(manualMaskTypes);
    }
    addTool('local_exposure', 0.86);
    addTool('local_texture', 0.45);
    addTool('local_clarity', 0.20);
    addTool('local_dehaze', 0.16);
    addTool('local_temperature', 0.12);
    if (row.has_point_color && row.year >= 2024) addTool('local_point_color', 0.15);
  }
  return saved;
}

const ENHANCEABLE_RAW_FORMATS = new Set(['ARW', 'CR2', 'NEF', 'RAF', 'DNG']);

function populateSavedFeatures(row, rand) {
  if (!row.is_edited) return;
  // Some adjustments survive as saved settings after the history was removed
  // or came from a preset. Keep these separate from dated tool actions.
  row.has_clone = rand() < (row.year < 2023 ? 0.055 : 0.030);
  row.has_content_aware_remove = row.year >= 2023 && rand() < 0.075;
  row.has_retouch ||= row.has_clone || row.has_content_aware_remove;

  if (row.is_ai_denoise || row.is_hdr_merge || row.is_pano || !ENHANCEABLE_RAW_FORMATS.has(row.file_format)) return;
  const enhance = rand();
  row.is_raw_details = row.year >= 2021 && row.iso <= 1600 && enhance < 0.06;
  row.is_super_res = row.year >= 2022 && !row.is_raw_details
    && (row.is_cropped || row.pick === 1) && enhance < 0.13;
}

async function main() {
  // Keep the published sample intact when only the welcome questions change.
  const check = process.argv.includes('--check-showcase');
  if (check || process.argv.includes('--showcase-only')) {
    const tsContent = await generateShowcaseModule(await openSnapshot(OUTPUT_LRSTAT));
    if (check) {
      if (fs.readFileSync(OUTPUT_SHOWCASE_TS, 'utf8') !== tsContent) {
        throw new Error('Welcome data is stale. Run npm run generate:sample -- --showcase-only');
      }
      console.log('Welcome charts match the bundled sample.');
      return;
    }
    fs.writeFileSync(OUTPUT_SHOWCASE_TS, tsContent, 'utf8');
    console.log(`Generated ${OUTPUT_SHOWCASE_TS} from ${OUTPUT_LRSTAT}`);
    return;
  }

  const rand = mulberry32(20261213);
  // Keep file metadata draws independent of capture and workflow generation.
  const fileRandom = mulberry32(20261222);
  const lastOriginal = new Map();
  const rows = [];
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

      const id = nextId++;
      const original = isVirtualCopy ? lastOriginal.get(cam.camera_raw) : undefined;
      const bytesPerPixel = cam.fileFormat === 'HEIC' ? 0.3 : 1.1;
      const sizeEstimate = isVideo ? 250_000_000 : w * h * bytesPerPixel;
      const fileSize = fileRandom() < 0.08 ? null : BigInt(Math.round(sizeEstimate * (0.8 + 0.4 * fileRandom())));
      const row = {
        id,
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
        file_extension: isVideo ? 'MP4' : cam.fileFormat,
        source_file_id: original ? original.source_file_id : BigInt(id),
        file_size_bytes: original ? original.file_size_bytes : fileSize,
        last_export_time: null,
        is_virtual_copy: original !== undefined,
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
      if (!isVideo && !original) lastOriginal.set(cam.camera_raw, row);
      rows.push(row);
    }
  }

  const encoder = createPhotoArrowAccumulator();
  const history = generateSampleWorkflows(rows, mulberry32(20261230), mulberry32(20261228));
  const captureRandom = mulberry32(20261223);
  const inventoryRandom = mulberry32(20261224);
  const savedFeaturesRandom = mulberry32(20261231);
  const captureBySource = new Map();
  for (const row of rows) {
    const fields = row.is_video ? emptyDevelopHistory : history.forPhoto(row.id);
    // Virtual copies reuse the source file's recorded capture settings.
    let capture = captureBySource.get(row.source_file_id);
    if (!capture) {
      capture = generateCaptureSettings(row, captureRandom);
      captureBySource.set(row.source_file_id, capture);
    }
    populateSavedFeatures(row, savedFeaturesRandom);
    encoder.append({ ...row, ...fields, ...capture, ...generateSavedInventory(row, inventoryRandom) });
  }
  const ipcBytes = encoder.finish();
  const withGpsCount = rows.filter((r) => r.has_gps).length;
  const withoutGpsCount = rows.length - withGpsCount;
  const lightroomLocationCount = rows.filter((r) => r.location_source === 'lightroom').length;
  const offlineGpsFilled = rows.filter((r) => r.location_source === 'offline_gps').length;

  const embeddedMeta = {
    schemaVersion: 2,
    sourceFileName: 'LRStat-Sample-Catalog.lrcat',
    sourceFileSizeBytes: 248_500_000,
    ingestedAt: SAMPLE_SCAN_TIME,
    scanDurationMs: 1420,
    bytesReadFromDisk: 18_400_000,
    withGpsCount,
    withoutGpsCount,
    lightroomLocationCount,
    offlineGpsFilled,
    catalogDbVersion: '1400',
  };

  // Write the same ZSTD snapshot and metadata locally. Node's DuckDB
  // bundle would otherwise fetch a Parquet extension during generation.
  const properties = new WriterPropertiesBuilder()
    .setCompression(Compression.ZSTD)
    .setKeyValueMetadata(new Map([['lrstat_meta', JSON.stringify(embeddedMeta)]]))
    .build();
  const pqBytes = writeParquet(Table.fromIPCStream(ipcBytes), properties);

  const tsContent = await generateShowcaseModule(await openAnalyticsCatalog(ipcBytes));
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_LRSTAT, pqBytes);
  fs.writeFileSync(OUTPUT_SHOWCASE_TS, tsContent, 'utf8');
  console.log(
    `Generated ${OUTPUT_LRSTAT} (${formatBytes(pqBytes.byteLength)}, ${rows.length} rows) and ${OUTPUT_SHOWCASE_TS}`
  );
}

function showcaseSection(name, type, rows) {
  const entries = rows.map(row => `  ${JSON.stringify(row)},`);
  return [`export const ${name}: ${type}[] = [`, ...entries, '];'].join('\n');
}

async function generateShowcaseModule({ engine, close }) {
  const datasets = {
    SAMPLE_HOUR_ROWS: 'hour',
    SAMPLE_ISO_BY_HOUR_CELLS: 'isoByHour',
    SAMPLE_OVERVIEW_CAMERA_ROWS: 'yearCamera',
    SAMPLE_COUNTRY_ROWS: 'countries',
    SAMPLE_PICK_ROWS: 'picks',
    SAMPLE_DENOISE_ROWS: 'denoise',
    SAMPLE_FOCAL_BY_CAMERA_ROWS: 'focal',
    SAMPLE_CAMERA_EXPORT_ROWS: 'exports',
    SAMPLE_KEYWORD_PICK_ROWS: 'keywords',
    SAMPLE_LENS_USE_ROWS: 'lenses',
    SAMPLE_EDIT_YEAR_ROWS: 'edits',
    SAMPLE_FIRST_EXPORT_ROWS: 'first',
  };
  const header = `// Generated by scripts/generate-sample-catalog.mjs — do not edit manually.
import type { DevelopTimelineRow, ExplorerRow, GpsPointRow, HeatmapResult } from './duckdbEngine';
import type { ShowcaseBatchRow } from './showcaseQueries';`;
  const sections = [header];
  try {
    for (const [name, key] of Object.entries(datasets)) {
      const { config, filters } = SHOWCASE_QUERIES[key];
      const heatmap = config.chartType === 'heatmap';
      const type = heatmap ? 'HeatmapResult' : 'ExplorerRow';
      const rows = heatmap
        ? await engine.queryHeatmap(config.xDim, config.yDim, config.metric, filters, config.hideUnknown)
        : await engine.queryExplorer(config, filters);
      sections.push(showcaseSection(name, type, rows));
    }
    const rates = await engine.queryExplorer(showcaseExplorerConfig('exports', 'rate'), SHOWCASE_QUERIES.exports.filters);
    sections.push(showcaseSection('SAMPLE_CAMERA_EXPORT_RATE_ROWS', 'ExplorerRow', rates));
    const activityFilters = SHOWCASE_QUERIES.edits.filters;
    const captures = await engine.queryExplorer(showcaseExplorerConfig('edits', 'photos'), activityFilters);
    sections.push(showcaseSection('SAMPLE_CAPTURE_YEAR_ROWS', 'ExplorerRow', captures));
    const annualExports = await engine.queryExplorer(showcaseExplorerConfig('edits', 'exports'), activityFilters);
    sections.push(showcaseSection('SAMPLE_EXPORT_YEAR_ROWS', 'ExplorerRow', annualExports));
    const { config: batchConfig, filters: batchFilters } = SHOWCASE_QUERIES.batch;
    const tools = await engine.queryDevelopToolUse(batchFilters, batchConfig.xDim, batchConfig.hideUnknown);
    if (!tools?.groups.length) throw new Error('Sample lacks recorded Develop tool use by capture year');
    const sharpening = new Map(tools.tools.filter(row => row.tool === 'sharpening').map(row => [row.group, row]));
    const batchRows = tools.groups.map(({ group, matching, covered }) => ({
      year: group, matching, covered,
      outsideBatches: sharpening.get(group)?.outsideBatches ?? 0,
      includingBatches: sharpening.get(group)?.includingBatches ?? 0,
    }));
    sections.push(showcaseSection('SAMPLE_BATCH_ROWS', 'ShowcaseBatchRow', batchRows));
    const timeline = await engine.queryDevelopTimeline(SHOWCASE_DEVELOP.filters);
    sections.push(showcaseSection('SAMPLE_DEVELOP_TIMELINE', 'DevelopTimelineRow', timeline));
    const { filters, gridStepDeg } = SHOWCASE_CLUSTERS;
    const { points } = await engine.queryGpsPoints(filters, { gridStepDeg });
    // Round the averaged coordinates to keep floating-point noise out of the generated source.
    const clusters = points.map(point => ({
      ...point,
      lat: Number(point.lat.toFixed(4)),
      lon: Number(point.lon.toFixed(4)),
    })).sort((a, b) => b.cnt - a.cnt || a.lat - b.lat || a.lon - b.lon);
    sections.push(showcaseSection('SAMPLE_GPS_POINTS', 'GpsPointRow', clusters));
  } finally {
    close();
  }
  return sections.join('\n\n') + '\n';
}

await main();
