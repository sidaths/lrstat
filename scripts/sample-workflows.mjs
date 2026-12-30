import { createDevelopHistoryAccumulator } from '../src/workers/developHistory';

const SECOND = 1000;
const HOUR = 3600;
const DAY = 24 * HOUR;
const LIGHTROOM_EPOCH = Date.UTC(2001, 0, 1);
export const SAMPLE_SCAN_TIME = '2026-12-30T20:00:00.000Z';
const LAST_WORK_HOUR = (Date.parse(SAMPLE_SCAN_TIME) - LIGHTROOM_EPOCH) / SECOND - 2 * HOUR;

const PROJECTS = [
  {
    year: 2024, place: 'London', firstMonth: 10, name: '2024. London Event Delivery',
    style: 'delivery',
  },
  {
    year: 2023, place: 'Tokyo', firstMonth: 7, name: '2023. Tokyo Street Series',
    style: 'series',
  },
  {
    year: 2019, place: 'Vík', firstMonth: 1, name: '2019. Vík Coastal Prints',
    style: 'print',
  },
];

// A virtual copy can carry different Lightroom decisions on the same capture.
const SHARED_CAPTURE_FIELDS = [
  'capture_time', 'year', 'month', 'day', 'hour', 'day_of_week', 'date_valid',
  'camera_raw', 'camera_sn', 'lens_raw', 'focal_length', 'focal_length_bucket', 'focal_length_35mm_raw',
  'aperture', 'aperture_bucket', 'shutter_seconds', 'shutter_label', 'shutter_bucket', 'iso', 'iso_bucket',
  'flash_fired', 'has_gps', 'lat', 'lon', 'country_raw', 'iso_country_code', 'state', 'city', 'sub_location',
  'location_source', 'file_format', 'file_extension', 'source_file_id', 'file_size_bytes', 'width', 'height',
  'megapixels', 'aspect_ratio', 'orientation', 'is_hdr_merge', 'is_pano', 'root_folder', 'folder_path', 'shoot_name',
];

// The three November 2025 weekends form the largest archive project.
const PRINT_WORK = [2025, 10, [8, 15, 22]];
const ARCHIVE_WORK = [
  [2023, 2, [4, 11, 18]],
  [2024, 9, [5, 12, 19]],
  PRINT_WORK, PRINT_WORK, PRINT_WORK,
  [2026, 4, [9, 16, 23]],
];

const COMMON_GAPS = [9, 17, 24, 35, 48, 64, 78, 98, 118, 144, 185, 240];
const LONG_GAPS = [34, 72, 115, 175, 242, 310, 435];
const TONE_TOOLS = ['Exposure', 'Contrast', 'Highlights', 'Shadows', 'White Balance: Custom'];
const FINISH_TOOLS = ['Exposure', 'Texture', 'Clarity', 'Contrast', 'Highlights', 'Shadows', 'Sharpening Amount'];

function utcTime(year, monthIndex, day, hour = 0) {
  return (Date.UTC(year, monthIndex, day, hour) - LIGHTROOM_EPOCH) / SECOND;
}

function workSlot(earliest, daysLater, hour, minute = 0) {
  const slot = Math.floor(earliest / DAY) * DAY + daysLater * DAY + hour * HOUR + minute * 60;
  return slot < earliest ? slot + DAY : slot;
}

export function generateSampleWorkflows(rows, random, finishingRandom) {
  const events = [];
  const batchGroups = new Map();
  const originals = new Map();
  const projectBySource = new Map();
  const pick = values => values[Math.floor(random() * values.length)];
  const integer = (low, high) => low + Math.floor(random() * (high - low + 1));
  const record = (row, time, name) => {
    // Vary finishing adjustments without moving the session timestamps.
    const action = name === 'Clarity' && finishingRandom() < 0.56 ? 'Sharpening' : name;
    events.push({ image: row.id, time, name: action });
  };

  // Set the folders on physical sources first, then inherit them on copies.
  for (const row of rows) {
    if (row.is_virtual_copy) continue;
    originals.set(row.source_file_id, row);
    const project = PROJECTS.find(project =>
      project.year === row.year && row.month >= project.firstMonth
      && row.shoot_name.endsWith(` ${project.place}`));
    if (!project) continue;
    row.shoot_name = project.name;
    row.folder_path = `${project.name}/`;
    projectBySource.set(row.source_file_id, project.style);
  }

  function session(row, start, thorough) {
    const actions = [];
    const maybe = (name, chance) => {
      if (random() < chance) actions.push(name);
    };
    maybe('Exposure', 0.83);
    maybe('Contrast', 0.53);
    maybe('Highlights', 0.56);
    maybe('Shadows', 0.48);
    maybe('White Balance: Custom', 0.25);
    if (actions.length === 0) actions.push(pick(TONE_TOOLS));
    if (row.is_cropped) maybe('Crop Rectangle', 0.88);
    if (row.has_masks && random() < 0.85) {
      actions.push(row.has_ai_masks ? pick(['Create Subject', 'Add Sky']) : pick(['Adjustment Brush', 'Add Linear Gradient']));
      actions.push(pick(['Update Exposure Adjustment', 'Update Texture Adjustment', 'Update Clarity Adjustment']));
      maybe('Update Exposure Adjustment', 0.5);
    }
    if (row.has_point_color) maybe('Point Color 1: Hue Shift', 0.48);
    if (row.has_heal || row.has_generative_remove) maybe(row.has_generative_remove ? 'Generative Remove' : 'Add Heal', 0.76);
    maybe('Texture', row.year >= 2021 ? 0.4 : 0.14);
    maybe('Clarity', row.year >= 2021 ? 0.26 : 0.45);
    maybe('Sharpening Amount', 0.14);
    if (thorough) {
      for (let remaining = integer(5, 14); remaining > 0; remaining--) actions.push(pick(FINISH_TOOLS));
    } else {
      maybe('Exposure', 0.30);
    }
    let time = start;
    for (const action of actions) {
      record(row, time, action);
      time += pick(thorough && random() < 0.41 ? LONG_GAPS : COMMON_GAPS);
    }
    return time;
  }

  for (const row of rows) {
    if (row.is_video) continue;
    if (row.is_virtual_copy) {
      const original = originals.get(row.source_file_id);
      for (const field of SHARED_CAPTURE_FIELDS) row[field] = original[field];
    }
    const style = projectBySource.get(row.source_file_id);
    const captured = (Date.parse(row.capture_time + 'Z') - LIGHTROOM_EPOCH) / SECOND;
    const late = captured > LAST_WORK_HOUR - 21 * DAY;
    const retention = row.id % 31;
    const retainsEdits = retention !== 0 || style !== undefined;
    const minutes = integer(0, 59);
    const exhaustive = style === 'series' || (style !== 'delivery' && random() < 0.13);
    const editDay = style === 'delivery' ? 0 : style === 'series' ? integer(2, 9) : pick([0, 0, 0, 1, 2, 4]);
    const editSlot = workSlot(captured + 10 * 60, editDay, pick([18, 19, 19, 20, 20, 21, 22]), minutes);
    const firstEdit = late ? Math.min(editSlot, captured + 10 * HOUR) : editSlot;
    let done = captured;

    if (retainsEdits) {
      const imported = captured + integer(3, 9) * 60;
      record(row, imported, 'Import');
      if (row.is_edited) {
        if (random() < 0.18) record(row, firstEdit - 1, 'Auto Settings');
        done = session(row, firstEdit, exhaustive);
        if (exhaustive && !late && random() < 0.48) {
          done = session(row, workSlot(done, integer(1, 3), 20, integer(0, 59)), false);
        }
      }
    }

    const exportChance = row.pick === 1 ? 0.77 : row.pick === -1 ? 0.055 : row.is_edited ? 0.22 : 0.04;
    const cameraPreference = row.camera_raw === 'ILCE-7RM3' ? 0.042 : row.camera_raw === 'Canon EOS 5D Mark IV' ? 0.01 : 0;
    const chances = style === 'delivery' ? (row.is_edited ? 0.95 : 0.62)
      : style === 'series' ? (row.is_edited ? 0.9 : 0.4)
      : style === 'print' ? 0.21
      : exportChance + cameraPreference;
    function exportPhoto(time) {
      if (time > LAST_WORK_HOUR) return;
      row.last_export_time = new Date(LIGHTROOM_EPOCH + time * SECOND).toISOString();
      // Some catalogs retain only the attribute after history is removed.
      if (retention !== 1 || style !== undefined) record(row, time, 'Export');
    }
    if (random() < chances) {
      const releaseDays = style === 'delivery' ? 0 : style === 'series' ? integer(5, 18) : pick([0, 0, 1, 1, 2, 3, 6, 9]);
      const earliest = done + integer(12, 54) * 60;
      const release = workSlot(earliest, releaseDays, style === 'delivery' ? 22 : pick([11, 13, 16, 18, 20]), integer(0, 59));
      const firstExport = late ? Math.min(release, earliest + 16 * HOUR) : release;
      exportPhoto(firstExport);
      const repeatChance = row.camera_raw === 'Canon EOS 5D Mark IV' ? 0.53
        : row.camera_raw === 'ILCE-7RM3' ? 0.24 : 0.33;
      if (random() < repeatChance) {
        const repeat = firstExport + pick([1, 2, 5, 17, 25, 38, 60, 110, 190]) * HOUR + integer(3, 51) * 60;
        exportPhoto(repeat);
        if (random() < 0.19) exportPhoto(repeat + pick([5, 14, 28]) * DAY + integer(1, 6) * HOUR);
      }
    }

    if (!row.is_virtual_copy && row.is_edited && row.year <= 2022
        && (style === 'print' || (row.pick !== -1 && random() < 0.19))) {
      const [year, month, days] = style === 'print' ? PRINT_WORK : pick(ARCHIVE_WORK);
      const day = pick(days);
      const start = utcTime(year, month, day, pick([9, 12, 15, 19])) + integer(0, 179) * 60;
      const revised = session(row, start, style === 'print' || random() < 0.38);
      // A weekend print or gallery delivery exports selections together.
      if (style === 'print' || random() < 0.66) {
        exportPhoto(workSlot(revised, 0, 23));
      }
    }

    if (row.is_edited && random() < 0.47) {
      const quarter = Math.ceil(row.month / 3);
      const key = `${row.year}-${quarter}`;
      const time = Math.min(utcTime(row.year, quarter * 3, 1, 13), LAST_WORK_HOUR);
      const group = batchGroups.get(key) ?? { time, photos: [] };
      group.photos.push(row);
      batchGroups.set(key, group);
    }
  }

  // A paste and a sharpening adjustment applied to a quarter's selections.
  // Keep them in the real batch detector so Explorer and the lifetime table
  // can illustrate their different populations.
  for (const { time, photos } of batchGroups.values()) {
    for (const row of photos) {
      record(row, time - 2, 'Paste Settings');
      record(row, time, 'Sharpening Amount');
    }
  }

  events.sort((a, b) => a.time - b.time);
  const history = createDevelopHistoryAccumulator();
  for (const { image, time, name } of events) history.append(image, time, name);
  history.finish();
  return history;
}
