import type {
  ActivityHour, DevelopEditYear, DevelopHistoryFields, DevelopHistoryToolCount, DevelopToolHour,
} from './photoSchema';

export const MAX_HISTORY_NAME_LENGTH = 256;

export const emptyDevelopHistory: DevelopHistoryFields = {
  develop_history_steps: null,
  develop_history_unknown_steps: null,
  develop_history_undated_steps: null,
  develop_history_tool_steps: null,
  develop_history_batch_steps: null,
  develop_history_settings_steps: null,
  develop_history_sessions: null,
  develop_history_intervals: null,
  develop_history_seconds_60: null,
  develop_history_seconds_120: null,
  develop_history_seconds_300: null,
  develop_history_tool_counts: null,
  develop_history_edit_years: null,
  activity_hours: null,
  develop_tool_hours: null,
};

const coveredEmptyHistory: DevelopHistoryFields = {
  ...emptyDevelopHistory,
  develop_history_steps: 0,
  develop_history_unknown_steps: 0,
  develop_history_undated_steps: 0,
  develop_history_tool_steps: 0,
  develop_history_batch_steps: 0,
  develop_history_settings_steps: 0,
  develop_history_intervals: 0,
  develop_history_tool_counts: [],
  develop_history_edit_years: [],
  activity_hours: [],
  develop_tool_hours: [],
};

// Built-in English action labels only. Keep synonyms together for stable
// snapshot keys.
const toolLabels = new Map(Object.entries({
  'white balance': 'white_balance',
  'white balance: custom': 'white_balance',
  'white balance: as shot': 'white_balance',
  'white balance: daylight': 'white_balance',
  'white balance: auto': 'white_balance',
  'white balance: cloudy': 'white_balance',
  'white balance: shade': 'white_balance',
  'white balance: tungsten': 'white_balance',
  'white balance: fluorescent': 'white_balance',
  'white balance: flash': 'white_balance',
  temperature: 'temperature',
  tint: 'tint',
  exposure: 'exposure',
  contrast: 'contrast',
  highlights: 'highlights',
  shadows: 'shadows',
  whites: 'whites',
  blacks: 'blacks',
  'black clipping': 'black_clipping',
  'white clipping': 'white_clipping',
  'fill light': 'fill_light',
  'highlight recovery': 'highlight_recovery',
  texture: 'texture',
  clarity: 'clarity',
  dehaze: 'dehaze',
  'dehaze amount': 'dehaze',
  vibrance: 'vibrance',
  saturation: 'saturation',
  hue: 'hue',
  luminance: 'luminance',
  'parametric curve': 'tone_curve',
  'point curve': 'tone_curve',
  'tone curve': 'tone_curve',
  'color grading': 'color_grading',
  'colour grading': 'color_grading',
  'split toning': 'color_grading',
  'crop rectangle': 'crop',
  'crop angle': 'crop',
  'crop aspect ratio': 'crop',
  crop: 'crop',
  straighten: 'crop',
  'crop & straighten': 'crop',
  'constrain crop': 'crop',
  'reset crop': 'crop',
  sharpness: 'sharpening',
  sharpening: 'sharpening',
  'sharpening amount': 'sharpening',
  'sharpening detail': 'sharpening',
  'sharpening mask': 'sharpening',
  'sharpening masking': 'sharpening',
  'sharpening radius': 'sharpening',
  'sharpen radius': 'sharpening',
  'edge masking': 'sharpening',
  'color noise reduction': 'noise_reduction',
  'color noise reduction detail': 'noise_reduction',
  'color noise reduction smoothness': 'noise_reduction',
  'luminance noise reduction': 'noise_reduction',
  'luminance noise reduction contrast': 'noise_reduction',
  'luminance noise reduction detail': 'noise_reduction',
  'luminance smoothing': 'noise_reduction',
  'noise reduction': 'noise_reduction',
  'remove chromatic aberration': 'chromatic_aberration',
  defringe: 'chromatic_aberration',
  'lens blur': 'lens_blur',
  'lens blur amount': 'lens_blur',
  'focus range': 'lens_blur',
  'grain amount': 'grain',
  'grain size': 'grain',
  'grain roughness': 'grain',
  'post-crop vignette amount': 'vignette',
  'post-crop vignette midpoint': 'vignette',
  'post-crop vignette roundness': 'vignette',
  'post-crop vignette feather': 'vignette',
  'post-crop vignette highlights': 'vignette',
  'perspective vertical': 'transform',
  'vertical perspective': 'transform',
  'perspective horizontal': 'transform',
  'horizontal perspective': 'transform',
  'perspective rotate': 'transform',
  'perspective scale': 'transform',
  'perspective aspect': 'transform',
  'perspective x offset': 'transform',
  'perspective y offset': 'transform',
  upright: 'transform',
  'upright mode': 'transform',
  'upright perspective': 'transform',
  'distortion scale': 'lens_distortion',
  'red eye': 'red_eye',
  'red eye correction': 'red_eye',
  'remove spot': 'retouch',
  'new remove spot': 'retouch',
  'add spot': 'retouch',
  'update spot': 'retouch',
  'delete spot': 'retouch',
  'spot removal': 'retouch',
  'add spot removal': 'retouch',
  'update spot removal': 'retouch',
  'delete spot removal': 'retouch',
  'add heal': 'retouch',
  'update heal': 'retouch',
  'delete heal': 'retouch',
  'update heal feather': 'retouch',
  'add clone': 'retouch',
  'update clone': 'retouch',
  'delete clone': 'retouch',
  'generative remove': 'retouch',
  'content-aware remove': 'retouch',
  retouch: 'retouch',
  'local adjustments': 'mask_unspecified',
  'adjustment brush': 'mask_brush',
  'graduated filter': 'mask_linear_gradient',
  'radial filter': 'mask_radial_gradient',
  'linear gradient': 'mask_linear_gradient',
  'radial gradient': 'mask_radial_gradient',
  'range mask type: luminance': 'mask_luminance_range',
  'range mask type: color': 'mask_color_range',
  'range mask type: colour': 'mask_color_range',
  'range mask type: depth': 'mask_depth_range',
  'range mask type: off': 'mask_unspecified',
  masking: 'mask_unspecified',
}));

const localSliders = new Map(Object.entries({
  temperature: 'local_temperature',
  'color temperature': 'local_temperature',
  tint: 'local_tint',
  'color tint': 'local_tint',
  exposure: 'local_exposure',
  contrast: 'local_contrast',
  highlights: 'local_highlights',
  shadows: 'local_shadows',
  whites: 'local_whites',
  blacks: 'local_blacks',
  texture: 'local_texture',
  clarity: 'local_clarity',
  dehaze: 'local_dehaze',
  saturation: 'local_saturation',
  hue: 'local_hue',
  sharpness: 'local_sharpening',
  sharpening: 'local_sharpening',
  'noise reduction': 'local_noise_reduction',
  'color noise reduction': 'local_noise_reduction',
  moire: 'local_moire',
  'moiré': 'local_moire',
  defringe: 'local_defringe',
}));

const settingsLabels = new Set([
  'auto settings', 'auto tone', 'paste settings', 'synchronize settings', 'sync settings',
  'reset settings', 'adobe default', 'enable lens profile', 'disable lens profile',
  'synchronize local adjustments', 'camera raw settings', 'multiple settings',
  'enable hdr edit mode', 'disable hdr edit mode',
]);
const settingsPrefix = /^(?:preset|camera profile|synchronize camera profile|lens profile setup):/;
const maskPrefix = /^mask [0-9]{1,6}(?: inverted)?: /;
const maskAction = /^(?:add|update|delete|create|subtract|duplicate|rename|invert|intersect|reset|move|refine|toggle|enable|disable|remove) (.+?)(?: [0-9]{1,6}(?: inverted)?)?$/;
const maskTargets = new Map(Object.entries({
  mask: 'mask_unspecified',
  masks: 'mask_unspecified',
  subject: 'mask_subject',
  sky: 'mask_sky',
  background: 'mask_background',
  landscape: 'mask_landscape',
  people: 'mask_people',
  person: 'mask_people',
  object: 'mask_objects',
  objects: 'mask_objects',
  brush: 'mask_brush',
  'adjustment brush': 'mask_brush',
  'brush stroke': 'mask_brush',
  'linear gradient': 'mask_linear_gradient',
  'graduated filter': 'mask_linear_gradient',
  'radial gradient': 'mask_radial_gradient',
  'radial filter': 'mask_radial_gradient',
  'color range': 'mask_color_range',
  'colour range': 'mask_color_range',
  'color range mask': 'mask_color_range',
  'colour range mask': 'mask_color_range',
  'luminance range': 'mask_luminance_range',
  'luminance range mask': 'mask_luminance_range',
  'depth range': 'mask_depth_range',
  'depth range mask': 'mask_depth_range',
}));
const namedMask = /^mask [0-9]{1,6}(?: inverted)?$/;
const workflowEvent = /^(?:import(?:$|[/ :])|export(?:$|[ :])|publish(?:$|[ :])|(?:edit(?:ed)?|open) in |(?:create )?virtual copy$|from |update ai settings(?:$|[ :])|update to (?:current |latest )?process(?: version)?(?: [0-9.]+| \([0-9]{4}\))?$|process(?: version)?$)/;
const localAdjustment = /(?:^|: )update ([^:]+) adjustment$/;
const pointColorChange = /(?:^|: )(?:point colou?r(?: [0-9]{1,6}: (?:added|deleted|removed|range|variance|(?:hue|hue\/sat\.|sat\.|lum\.|saturation|luminance) shift|(?:hue|sat\.|lum\.) range updated))?|update point colou?rs?)$/;
const pointColorReset = /(?:^|: )(?:reset (?:all )?point colou?rs?|point colou?r [0-9]{1,6}: reset)$/;
const localPointColorReset = /^reset mask [0-9]{1,6}(?: inverted)? point colou?r adjustments$/;
const hslAdjustment = /^(?:red|orange|yellow|green|aqua|blue|purple|magenta) (hue|saturation|luminance) shift$/;
const gradingAdjustment = /^(?:(?:colou?r grading )?(?:global|midtone|highlight|shadow) (?:hue|saturation|luminance)|colou?r grading (?:balance|blending)|split toning balance)$/;

function classifyName(raw: string): string {
  const name = raw.trim().toLowerCase();
  if (workflowEvent.test(name)) return name.startsWith('export') ? 'export' : 'other';

  const maskHeader = maskPrefix.exec(name)?.[0];
  const action = maskHeader ? name.slice(maskHeader.length) : name;
  if (settingsLabels.has(action) || settingsPrefix.test(action)) return 'settings';

  if (maskHeader) {
    const slider = localSliders.get(action);
    if (slider) return slider;
  }
  const tool = toolLabels.get(action);
  if (tool) return maskHeader && !tool.startsWith('mask_') ? 'mask_unspecified' : tool;

  // A custom mask name may precede the built-in adjustment label. Only keep
  // the recognized suffix. A slider change cannot identify the mask type.
  const adjustment = localAdjustment.exec(action);
  if (adjustment) return localSliders.get(adjustment[1]) ?? 'unknown';

  if (localPointColorReset.test(action)) return 'local_point_color_reset';
  const reset = pointColorReset.exec(action);
  if (reset) return maskHeader || reset.index > 0 ? 'local_point_color_reset' : 'point_color_reset';
  const point = pointColorChange.exec(action);
  if (point) return maskHeader || point.index > 0 ? 'local_point_color' : 'point_color';

  if (namedMask.test(action)) return 'mask_unspecified';
  const maskTool = maskTargets.get(maskAction.exec(action)?.[1] ?? '');
  if (maskTool) return maskTool;

  if (maskHeader) return 'unknown';
  const hsl = hslAdjustment.exec(action);
  if (hsl) return `hsl_${hsl[1]}`;
  return gradingAdjustment.test(action) ? 'color_grading' : 'unknown';
}

interface PhotoSummary {
  steps: number;
  unknown: number;
  undated: number;
  tools: number;
  batches: number;
  settings: number;
  sessions: number;
  intervals: number;
  seconds60: number | null;
  seconds120: number | null;
  seconds300: number | null;
  editYears?: DevelopEditYear[];
  toolCounts?: DevelopHistoryToolCount[];
  activityHours?: ActivityHour[];
  toolHours?: DevelopToolHour[];
}

interface Event {
  image: number;
  date: number;
  category: string;
  batchKey: string | null;
  summary: PhotoSummary | undefined;
}

interface Moment {
  date: number;
  image: number;
  summary: PhotoSummary | undefined;
}

const BATCH_RADIUS = 1;
const BATCH_ITEMS = 5;
const LIGHTROOM_EPOCH_SECONDS = 978307200; // 2001-01-01 UTC
const MAX_HISTORY_DATE = 253402300800 - LIGHTROOM_EPOCH_SECONDS; // 10000-01-01

function isTool(category: string): boolean {
  return category !== 'unknown' && category !== 'other' && category !== 'settings' && category !== 'export';
}

// Rows settle in chronological order, even across a batch-window boundary.
// Only the last occupied hour for this photo can receive another count.
function countActivity(summary: PhotoSummary, date: number, category: string) {
  const epochHour = Math.floor(date / 3600) + LIGHTROOM_EPOCH_SECONDS / 3600;
  const hours = summary.activityHours;
  let hour = hours?.[hours.length - 1];
  if (!hour || hour.epoch_hour !== epochHour) {
    hour = { epoch_hour: epochHour, develop_actions: 0, export_events: 0 };
    // Avoid spare array capacity for the many photos active in just one hour.
    if (hours) hours.push(hour);
    else summary.activityHours = [hour];
  }
  if (category === 'export') {
    hour.export_events++;
    return;
  }

  hour.develop_actions++;
  // Only inspect this hour's recognized tool categories. Do not retain a
  // second list of edit events, even for a long session on the same photo.
  const tools = summary.toolHours;
  if (tools) {
    for (let i = tools.length - 1; i >= 0 && tools[i].epoch_hour === epochHour; i--) {
      if (tools[i].tool === category) {
        tools[i].actions++;
        return;
      }
    }
  }
  const entry = { epoch_hour: epochHour, tool: category, actions: 1 };
  if (tools) tools.push(entry);
  else summary.toolHours = [entry];
}

function countTool(summary: PhotoSummary, tool: string, batch: boolean) {
  const entries = summary.toolCounts ??= [];
  // The fixed allowlist bounds the search. Most photos have a few tools,
  // so a short array is cheaper than a map per edited photo.
  let counts = entries.find(entry => entry.tool === tool);
  if (!counts) {
    counts = { tool, individual_count: 0, batch_count: 0 };
    entries.push(counts);
  }
  if (batch) counts.batch_count++;
  else counts.individual_count++;
}

/** Stream valid dates in ascending order, with undated rows allowed anywhere. */
export function createDevelopHistoryAccumulator() {
  const summaries = new Map<number, PhotoSummary>();
  // Keep only the batch window plus a small consumed prefix. Each raw label
  // leaves the maps and buffer as the window advances.
  const queue: (Event | undefined)[] = [];
  const batchWindow = new Map<string, Map<number, number>>();
  let left = 0;
  let center = 0;
  let lastMoment: Moment | undefined;
  let moment: Moment | undefined;
  let editYear = 0;
  let nextEditYearStart = 0;

  function summaryFor(image: number) {
    let summary = summaries.get(image);
    if (!summary) {
      summary = {
        steps: 0, unknown: 0, undated: 0, tools: 0, batches: 0, settings: 0,
        sessions: 0, intervals: 0, seconds60: null, seconds120: null, seconds300: null,
      };
      summaries.set(image, summary);
    }
    return summary;
  }

  function changeWindow(event: Event, change: 1 | -1) {
    if (event.batchKey === null) return;
    const items = batchWindow.get(event.batchKey) ?? new Map<number, number>();
    const count = (items.get(event.image) ?? 0) + change;
    if (count > 0) items.set(event.image, count);
    else items.delete(event.image);
    if (items.size > 0) batchWindow.set(event.batchKey, items);
    else batchWindow.delete(event.batchKey);
  }

  function accountAction(summary: PhotoSummary, category: string, batch: boolean) {
    if (batch) summary.batches++;
    if (isTool(category)) {
      countTool(summary, category, batch);
      if (!batch) summary.tools++;
    } else if (category === 'settings' && !batch) {
      summary.settings++;
    }
  }

  function accountEditYear(summary: PhotoSummary, date: number, gap: number) {
    // Attribute the gap to the later action's UTC year. The ordered scan
    // needs a calendar conversion only when it reaches a new measured year.
    if (date >= nextEditYearStart) {
      // Floor before shifting epochs to keep a fractional second before
      // midnight in its original year.
      editYear = new Date((Math.floor(date) + LIGHTROOM_EPOCH_SECONDS) * 1000).getUTCFullYear();
      nextEditYearStart = Date.UTC(editYear + 1, 0, 1) / 1000 - LIGHTROOM_EPOCH_SECONDS;
    }
    const years = summary.editYears;
    const lastYear = years?.[years.length - 1];
    if (lastYear?.edit_year === editYear) {
      lastYear.seconds += gap;
    } else {
      const entry = { edit_year: editYear, seconds: gap };
      if (years) years.push(entry);
      else summary.editYears = [entry];
    }
  }

  function settleMoment() {
    const summary = moment?.summary;
    if (moment && summary) {
      const gap = lastMoment?.summary && lastMoment.image === moment.image
        ? moment.date - lastMoment.date
        : Infinity;
      if (gap <= 60) summary.seconds60 = (summary.seconds60 ?? 0) + gap;
      if (gap <= 120) {
        summary.seconds120 = (summary.seconds120 ?? 0) + gap;
        summary.intervals++;
        accountEditYear(summary, moment.date, gap);
      } else {
        summary.sessions++;
      }
      if (gap <= 300) summary.seconds300 = (summary.seconds300 ?? 0) + gap;
    }
    lastMoment = moment;
  }

  function settleRow() {
    const event = queue[center++]!;
    while (event.date - queue[left]!.date > BATCH_RADIUS) {
      changeWindow(queue[left]!, -1);
      queue[left++] = undefined;
    }
    const batch = event.batchKey !== null &&
      (batchWindow.get(event.batchKey)?.size ?? 0) >= BATCH_ITEMS;
    if (event.summary) accountAction(event.summary, event.category, batch);
    const anchor = isTool(event.category) && !batch ? event.summary : undefined;
    if (event.summary && (anchor || event.category === 'export')) {
      countActivity(event.summary, event.date, event.category);
    }

    if (moment?.date !== event.date) {
      settleMoment();
      moment = { date: event.date, image: event.image, summary: anchor };
    } else if (!anchor || moment.image !== event.image) {
      // Equal timestamps have no reliable internal order. Use a moment as
      // an anchor only if every recorded event identifies the same photo's
      // individual tool activity.
      moment.summary = undefined;
    }
  }

  return {
    append(image: number, rawDate: unknown, rawName: unknown, isVideo = false) {
      if (!Number.isSafeInteger(image)) return;
      const name = typeof rawName === 'string' && rawName.length <= MAX_HISTORY_NAME_LENGTH
        ? rawName
        : '';
      const category = classifyName(name);
      const summary = isVideo ? undefined : summaryFor(image);
      if (summary) {
        summary.steps++;
        if (category === 'unknown') summary.unknown++;
      }
      if (typeof rawDate !== 'number' || !Number.isFinite(rawDate) || rawDate < 0 || rawDate >= MAX_HISTORY_DATE) {
        if (summary) {
          summary.undated++;
          accountAction(summary, category, false);
        }
        return;
      }

      while (center < queue.length && rawDate - queue[center]!.date > BATCH_RADIUS) settleRow();
      if (left >= 4096 && left >= queue.length / 2) {
        queue.splice(0, left);
        center -= left;
        left = 0;
      }

      const batchKey = category === 'settings' || isTool(category) ? name : null;
      const event = { image, date: rawDate, category, batchKey, summary };
      queue.push(event);
      changeWindow(event, 1);
    },

    finish() {
      while (center < queue.length) settleRow();
      settleMoment();
      queue.length = 0;
      batchWindow.clear();
    },

    forPhoto(image: number): DevelopHistoryFields {
      const summary = summaries.get(image);
      if (!summary) return coveredEmptyHistory;
      const toolCounts = summary.toolCounts ?? [];
      toolCounts.sort((a, b) => a.tool < b.tool ? -1 : Number(a.tool > b.tool));
      // Do not reveal the order in which tools were first used within an hour.
      summary.toolHours?.sort((a, b) => a.epoch_hour - b.epoch_hour ||
        (a.tool < b.tool ? -1 : Number(a.tool > b.tool)));
      return {
        develop_history_steps: summary.steps,
        develop_history_unknown_steps: summary.unknown,
        develop_history_undated_steps: summary.undated,
        develop_history_tool_steps: summary.tools,
        develop_history_batch_steps: summary.batches,
        develop_history_settings_steps: summary.settings,
        develop_history_sessions: summary.sessions || null,
        develop_history_intervals: summary.intervals,
        develop_history_seconds_60: summary.seconds60,
        develop_history_seconds_120: summary.seconds120,
        develop_history_seconds_300: summary.seconds300,
        develop_history_tool_counts: toolCounts,
        develop_history_edit_years: summary.editYears ?? coveredEmptyHistory.develop_history_edit_years,
        activity_hours: summary.activityHours ?? coveredEmptyHistory.activity_hours,
        develop_tool_hours: summary.toolHours ?? coveredEmptyHistory.develop_tool_hours,
      };
    },
  };
}
