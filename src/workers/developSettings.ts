import { SAVED_DEVELOP_COLUMNS, SAVED_DEVELOP_TOOLS, type SavedDevelopToolKey } from '../lib/savedDevelopTools';

export const MAX_DEVELOP_SETTINGS_BYTES = 512 * 1024;
const MAX_TABLE_DEPTH = 32;

type SettingsBits = {
  [Column in typeof SAVED_DEVELOP_COLUMNS[number]]: number | null;
};

const UNKNOWN_SETTINGS: SettingsBits = {
  saved_develop_global_1: null,
  saved_develop_global_2: null,
  saved_develop_local: null,
};

const bitByTool = new Map(SAVED_DEVELOP_TOOLS.map(tool => [tool.id, tool.bit]));
function bit(tool: SavedDevelopToolKey) {
  return bitByTool.get(tool)!;
}

type Rule = readonly [key: string, tool: SavedDevelopToolKey, neutral?: number];
function rules(entries: readonly Rule[]) {
  return new Map(entries.map(([key, tool, neutral = 0]) => [key, { bit: bit(tool), neutral }]));
}

const globalBasic = rules([
  ['Texture', 'global_texture'], ['Dehaze', 'global_dehaze'],
  ['Vibrance', 'global_vibrance'], ['Saturation', 'global_saturation'],
  ['PerspectiveVertical', 'global_transform'], ['PerspectiveHorizontal', 'global_transform'],
  ['PerspectiveRotate', 'global_transform'], ['PerspectiveAspect', 'global_transform'],
  ['PerspectiveX', 'global_transform'], ['PerspectiveY', 'global_transform'],
  ['PerspectiveScale', 'global_transform', 100],
  ['PerspectiveUpright', 'global_transform'],
  ['GrainAmount', 'global_grain'],
  ['PostCropVignetteAmount', 'global_post_crop_vignette'],
  ['DefringePurpleAmount', 'global_defringe'], ['DefringeGreenAmount', 'global_defringe'],
  ['LensManualDistortionAmount', 'global_manual_lens_distortion'],
  ['VignetteAmount', 'global_lens_vignette'],
]);

const globalCurve = rules([
  ['ParametricShadows', 'global_parametric_curve'], ['ParametricDarks', 'global_parametric_curve'],
  ['ParametricLights', 'global_parametric_curve'], ['ParametricHighlights', 'global_parametric_curve'],
]);

const globalCalibration = rules([
  ['ShadowTint', 'global_calibration'],
  ['RedHue', 'global_calibration'], ['RedSaturation', 'global_calibration'],
  ['GreenHue', 'global_calibration'], ['GreenSaturation', 'global_calibration'],
  ['BlueHue', 'global_calibration'], ['BlueSaturation', 'global_calibration'],
]);

const globalGrade = rules([
  ['SplitToningShadowSaturation', 'global_color_grading'], ['SplitToningHighlightSaturation', 'global_color_grading'],
  ['ColorGradeMidtoneSat', 'global_color_grading'], ['ColorGradeGlobalSat', 'global_color_grading'],
  ['ColorGradeShadowLum', 'global_color_grading'], ['ColorGradeHighlightLum', 'global_color_grading'],
  ['ColorGradeMidtoneLum', 'global_color_grading'], ['ColorGradeGlobalLum', 'global_color_grading'],
]);

const modernBasic = rules([
  ['Exposure2012', 'global_exposure'], ['Contrast2012', 'global_contrast'],
  ['Highlights2012', 'global_highlights'], ['Shadows2012', 'global_shadows'],
  ['Whites2012', 'global_whites'], ['Blacks2012', 'global_blacks'],
  ['Clarity2012', 'global_clarity'],
]);
const legacyBasic = rules([
  ['Exposure', 'global_exposure'], ['Contrast', 'global_contrast', 25], ['Brightness', 'global_brightness', 50],
  ['FillLight', 'global_fill_light'], ['HighlightRecovery', 'global_highlight_recovery'],
  ['Shadows', 'global_blacks', 5], ['Clarity', 'global_clarity'],
]);

const hsl = rules([
  ...SAVED_DEVELOP_TOOLS.filter(tool => /^global_(hue|saturation|luminance)_[a-z]+$/.test(tool.id) &&
    tool.column === SAVED_DEVELOP_COLUMNS[1]).map(({ id }) => {
    const [, axis, color] = id.split('_');
    return [`${axis[0].toUpperCase()}${axis.slice(1)}Adjustment${color[0].toUpperCase()}${color.slice(1)}`, id] as const;
  }),
]);

const localBasic = rules([
  ['LocalTexture', 'local_texture'], ['LocalDehaze', 'local_dehaze'],
  ['LocalTemperature', 'local_temperature'], ['LocalTint', 'local_tint'],
  ['LocalSaturation', 'local_saturation'], ['LocalSharpness', 'local_sharpness'],
  ['LocalLuminanceNoise', 'local_noise'], ['LocalMoire', 'local_moire'], ['LocalDefringe', 'local_defringe'],
  ['LocalHue', 'local_hue'], ['LocalToningSaturation', 'local_color'],
  ['LocalGrain', 'local_grain'], ['LocalGlow', 'local_glow'],
]);
const localModern = rules([
  ['LocalExposure2012', 'local_exposure'], ['LocalContrast2012', 'local_contrast'],
  ['LocalHighlights2012', 'local_highlights'], ['LocalShadows2012', 'local_shadows'],
  ['LocalWhites2012', 'local_whites'], ['LocalBlacks2012', 'local_blacks'], ['LocalClarity2012', 'local_clarity'],
]);
const localLegacy = rules([
  ['LocalExposure', 'local_exposure'], ['LocalContrast', 'local_contrast'],
  ['LocalBrightness', 'local_brightness'], ['LocalClarity', 'local_clarity'],
]);

const correctionPanels = new Map([
  ['MaskGroupBasedCorrections', 'EnableMaskGroupBasedCorrections'],
  ['PaintBasedCorrections', 'EnablePaintBasedCorrections'],
  ['GradientBasedCorrections', 'EnableGradientBasedCorrections'],
  ['CircularGradientBasedCorrections', 'EnableCircularGradientBasedCorrections'],
]);
const correctionPanelFlags = new Set(correctionPanels.values());
const modernCurves = new Set(['ToneCurvePV2012', 'ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue']);
const legacyCurves = new Set(['ToneCurve', 'ToneCurveRed', 'ToneCurveGreen', 'ToneCurveBlue']);
const localCurves = new Set(['MainCurve', 'RedCurve', 'GreenCurve', 'BlueCurve']);
const legacyRawCurve = [0, 0, 32, 22, 64, 56, 128, 128, 192, 196, 255, 255];

const whitespace = /[ \t\n\r\f\v]*/y;
const identifier = /[a-zA-Z_][a-zA-Z_0-9]*/y;
const numberToken = /[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/y;
const opaqueBoundary = /[{}"']/g;
const versionToken = /^\d{1,2}(?:\.\d{1,4})?$/;
const compactNumber = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;
const invalid = Symbol('invalid Lightroom settings');
type Scalar = number | boolean | string | null;
type VisitEntry = (key: string | null) => void;

// Lightroom stores a table literal, with optional quoted keys and nested
// named and positional entries. Read only the schema positions we understand.
// Opaque tables still honor quotes, braces and the same nesting limit.
class SettingsReader {
  offset = 0;
  depth = 0;

  constructor(private readonly text: string) {}

  skipSpace() {
    whitespace.lastIndex = this.offset;
    whitespace.test(this.text);
    this.offset = whitespace.lastIndex;
  }

  get next() {
    return this.text[this.offset];
  }

  expect(char: string) {
    if (this.next !== char) throw invalid;
    this.offset++;
  }

  name() {
    identifier.lastIndex = this.offset;
    const match = identifier.exec(this.text);
    if (!match) throw invalid;
    this.offset = identifier.lastIndex;
    return match[0];
  }

  quoted(capture: boolean): string {
    const quote = this.next;
    const start = ++this.offset;
    while (this.offset < this.text.length) {
      const ch = this.text[this.offset++];
      if (ch === quote) return capture ? this.text.slice(start, this.offset - 1) : '';
      if (ch === '\\') this.offset++;
    }
    throw invalid;
  }

  scalar(captureString = false): Scalar {
    const ch = this.next;
    if (ch === '"' || ch === "'") return this.quoted(captureString);
    if (ch === 't' || ch === 'f' || ch === 'n') return this.literal(this.name());
    numberToken.lastIndex = this.offset;
    const match = numberToken.exec(this.text);
    if (!match) throw invalid;
    this.offset = numberToken.lastIndex;
    const number = Number(match[0]);
    if (!Number.isFinite(number)) throw invalid;
    return number;
  }

  literal(name: string): boolean | null {
    if (name === 'true') return true;
    if (name === 'false') return false;
    if (name === 'nil') return null;
    throw invalid;
  }

  skipValue() {
    if (this.next !== '{') {
      this.scalar();
      return;
    }
    let depth = this.depth;
    const startDepth = depth;
    while (this.offset < this.text.length) {
      opaqueBoundary.lastIndex = this.offset;
      const m = opaqueBoundary.exec(this.text);
      if (!m) break;
      this.offset = m.index;
      if (m[0] === '{') {
        if (++depth > MAX_TABLE_DEPTH) throw invalid;
      } else if (m[0] === '}') {
        if (--depth === startDepth) {
          this.offset++;
          return;
        }
      } else {
        this.quoted(false);
        continue;
      }
      this.offset++;
    }
    throw invalid;
  }

  table(visit: VisitEntry) {
    this.expect('{');
    if (++this.depth > MAX_TABLE_DEPTH) throw invalid;
    this.skipSpace();
    let keys: Set<string> | undefined;
    while (this.next !== '}') {
      const start = this.offset;
      const code = this.text.charCodeAt(start);
      let key: string | null = null;
      if (this.next === '[') {
        this.offset++;
        this.skipSpace();
        const index = this.scalar(true);
        this.skipSpace();
        this.expect(']');
        this.skipSpace();
        this.expect('=');
        if (typeof index === 'string') key = index;
        else if (typeof index !== 'number' || !Number.isInteger(index)) throw invalid;
      } else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95) {
        const name = this.name();
        this.skipSpace();
        if (this.next === '=') {
          this.offset++;
          key = name;
        } else {
          // A named value without '=' may be a positional boolean or nil.
          this.offset = start;
        }
      }
      if (key !== null) {
        keys ??= new Set();
        if (keys.has(key)) throw invalid;
        keys.add(key);
      }
      this.skipSpace();
      visit(key);
      this.skipSpace();
      if (this.next === '}') break;
      if (this.next !== ',' && this.next !== ';') throw invalid;
      this.offset++;
      this.skipSpace();
    }
    this.offset++;
    this.depth--;
  }

  done() {
    this.skipSpace();
    return this.offset === this.text.length;
  }
}

function numeric(value: Scalar) {
  if (typeof value !== 'number') throw invalid;
  return value;
}

function enabled(value: Scalar) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  throw invalid;
}

function matchesRule(rule: { bit: number; neutral: number }, reader: SettingsReader, neutral = rule.neutral) {
  return numeric(reader.scalar()) === neutral ? 0 : rule.bit;
}

function processVersion(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  return typeof value === 'string' && versionToken.test(value) ? Number(value) : null;
}

const pointColorValues = new Set(['HueShift', 'SatScale', 'LumScale', 'Variance']);

function activePointColor(reader: SettingsReader) {
  let active = false;
  reader.table(key => {
    if (key !== null) throw invalid;
    reader.table(field => {
      if (field && pointColorValues.has(field)) {
        if (numeric(reader.scalar()) !== 0) active = true;
      } else {
        reader.skipValue();
      }
    });
  });
  return active;
}

function localColorValues(reader: SettingsReader, variance: boolean) {
  let count = 0;
  let active = false;
  reader.table(key => {
    if (key !== null) throw invalid;
    const values = compactValues(reader, variance ? 1 : 19);
    count++;
    // Source color and sampled ranges select the pixels to affect. Slots
    // 4–6 shift hue, saturation and luminance in an ordinary color point.
    if (variance ? values[0] !== 0 : values[3] !== 0 || values[4] !== 0 || values[5] !== 0) active = true;
  });
  return { count, active };
}

function nonidentityCurve(reader: SettingsReader, rawLegacy = false) {
  let count = 0;
  let previous = 0;
  let active = false;
  let matchesLegacy = rawLegacy;
  reader.table(key => {
    if (key !== null) throw invalid;
    const value = numeric(reader.scalar());
    matchesLegacy &&= legacyRawCurve[count] === value;
    if (count++ % 2 === 0) previous = value;
    else if (value !== previous) active = true;
  });
  if (count === 2 || count % 2 !== 0) throw invalid;
  return active && !(matchesLegacy && count === legacyRawCurve.length);
}

function compactValues(reader: SettingsReader, size: number) {
  const value = reader.scalar(true);
  if (typeof value !== 'string' || value.length > 1024) throw invalid;
  const fields = value.split(',');
  if (fields.length !== size || !fields.every(field => compactNumber.test(field.trim()))) throw invalid;
  const numbers = fields.map(Number);
  if (!numbers.every(Number.isFinite)) throw invalid;
  return numbers;
}

function activeLocalCurve(reader: SettingsReader) {
  let active = false;
  let count = 0;
  reader.table(key => {
    if (key !== null) throw invalid;
    const [x, y] = compactValues(reader, 2);
    count++;
    active ||= x !== y;
  });
  if (count === 1) throw invalid;
  return active;
}

function hasPositiveMask(reader: SettingsReader) {
  let effective = false;
  reader.table(key => {
    if (key !== null) throw invalid;
    let active = true;
    let value: number | null = null;
    let blend = 0;
    let knownMask = false;
    reader.table(field => {
      if (field === 'MaskActive') active = enabled(reader.scalar());
      else if (field === 'MaskValue') value = numeric(reader.scalar());
      else if (field === 'MaskBlendMode') blend = numeric(reader.scalar());
      else if (field === 'What') {
        const kind = reader.scalar(true);
        knownMask = typeof kind === 'string' && kind.startsWith('Mask/');
      } else reader.skipValue();
    });
    effective ||= active && (value === null ? knownMask : value > 0) && blend === 0;
  });
  return effective;
}

function localCorrections(reader: SettingsReader, modernGroup: boolean) {
  let base = 0;
  let modern = 0;
  let legacy = 0;
  reader.table(key => {
    if (key !== null) throw invalid;
    let active = true;
    let effectiveMask = !modernGroup;
    let amount = 1;
    let correctionBase = 0;
    let correctionModern = 0;
    let correctionLegacy = 0;
    let points: ReturnType<typeof localColorValues> | undefined;
    let variance: ReturnType<typeof localColorValues> | undefined;
    reader.table(field => {
      if (!field) throw invalid;
      const rule = localBasic.get(field);
      const modernRule = localModern.get(field);
      const legacyRule = localLegacy.get(field);
      if (rule) correctionBase |= matchesRule(rule, reader);
      else if (modernRule) correctionModern |= matchesRule(modernRule, reader);
      else if (legacyRule) correctionLegacy |= matchesRule(legacyRule, reader);
      else if (field === 'CorrectionActive') active = enabled(reader.scalar());
      else if (field === 'CorrectionAmount') amount = numeric(reader.scalar());
      else if (field === 'CorrectionMasks') effectiveMask = hasPositiveMask(reader);
      else if (field === 'LocalPointColors') points = localColorValues(reader, false);
      else if (field === 'LocalColorVariance') variance = localColorValues(reader, true);
      else if (localCurves.has(field)) {
        if (activeLocalCurve(reader)) correctionBase |= bit('local_point_curve');
      } else reader.skipValue();
    });
    if (active && amount > 0 && effectiveMask) {
      if (points?.active || (variance?.active && points?.count === variance.count)) {
        correctionBase |= bit('local_point_color');
      }
      base |= correctionBase;
      modern |= correctionModern;
      legacy |= correctionLegacy;
    }
  });
  return { base, modern, legacy };
}

function activeRedEye(reader: SettingsReader) {
  let active = false;
  reader.table(key => {
    if (key !== null) throw invalid;
    reader.table(field => {
      if (field !== 'pupil') {
        reader.skipValue();
        return;
      }
      reader.table(parameter => {
        if (parameter === 'ellipse' || parameter === 'strength') active = true;
        reader.skipValue();
      });
    });
  });
  return active;
}

const monochromeKeys = new Set(['GrayMixerRed', 'GrayMixerOrange', 'GrayMixerYellow', 'GrayMixerGreen',
  'GrayMixerAqua', 'GrayMixerBlue', 'GrayMixerPurple', 'GrayMixerMagenta']);
const effectsBits = bit('global_grain') | bit('global_post_crop_vignette');
const opticsBits = bit('global_manual_lens_distortion') | bit('global_lens_vignette') | bit('global_defringe');
const whiteBalanceOptions = new Set(['Custom', 'Auto', 'Daylight', 'Cloudy', 'Shade', 'Tungsten', 'Fluorescent', 'Flash']);

export function readSavedDevelopTools(text: unknown, inheritedVersion: unknown, fileFormat: string): SettingsBits {
  if (typeof text !== 'string' || !text.length || text.length > MAX_DEVELOP_SETTINGS_BYTES || text.includes('\0')) {
    return UNKNOWN_SETTINGS;
  }
  const reader = new SettingsReader(text);
  let base = 0;
  let colors = 0;
  let legacy = 0;
  let modern = 0;
  const raw = /^(RAW|DNG)$/i.test(fileFormat);
  let correctionGroups: [string, ReturnType<typeof localCorrections>][] | undefined;
  let disabledCorrections: Set<string> | undefined;
  let hasModernBasic = false;
  let monochrome = false;
  let autoGray = false;
  let grayAdjusted = false;
  let whiteBalance = '';
  let incrementalWhiteBalance = false;
  let version = processVersion(inheritedVersion);
  let sharpening: number | null = null;
  let sharpeningControls = false;
  let luminance: number | null = null;
  let colorNoise: number | null = null;
  let detail = true;
  let curve = true;
  let color = true;
  let splitToning = true;
  let grayMix = true;
  let calibration = true;
  let grade = 0;
  let glow = false;
  let curveBits = 0;
  let calibrationBits = 0;
  let transform = true;
  let effects = true;
  let optics = true;
  let redEye = true;
  try {
    reader.skipSpace();
    if (reader.name() !== 's') return UNKNOWN_SETTINGS;
    reader.skipSpace();
    reader.expect('=');
    reader.skipSpace();
    reader.table(key => {
      if (!key) throw invalid;
      const commonRule = globalBasic.get(key);
      if (commonRule) base |= matchesRule(commonRule, reader);
      else if (modernBasic.has(key)) {
        hasModernBasic = true;
        modern |= matchesRule(modernBasic.get(key)!, reader);
      } else if (legacyBasic.has(key)) {
        const rule = legacyBasic.get(key)!;
        legacy |= matchesRule(rule, reader, raw ? rule.neutral : 0);
      }
      else if (hsl.has(key)) colors |= matchesRule(hsl.get(key)!, reader);
      else if (globalGrade.has(key)) grade |= matchesRule(globalGrade.get(key)!, reader);
      else if (globalCurve.has(key)) curveBits |= matchesRule(globalCurve.get(key)!, reader);
      else if (globalCalibration.has(key)) calibrationBits |= matchesRule(globalCalibration.get(key)!, reader);
      else if (correctionPanels.has(key)) {
        correctionGroups ??= [];
        correctionGroups.push([correctionPanels.get(key)!, localCorrections(reader, key === 'MaskGroupBasedCorrections')]);
      } else if (correctionPanelFlags.has(key)) {
        if (!enabled(reader.scalar())) {
          disabledCorrections ??= new Set();
          disabledCorrections.add(key);
        }
      } else if (modernCurves.has(key)) {
        hasModernBasic = true;
        if (nonidentityCurve(reader)) modern |= bit('global_point_curve');
      } else if (legacyCurves.has(key)) {
        if (nonidentityCurve(reader, raw && key === 'ToneCurve')) legacy |= bit('global_point_curve');
      } else if (monochromeKeys.has(key)) {
        if (numeric(reader.scalar()) !== 0) grayAdjusted = true;
      } else {
        switch (key) {
          case 'ProcessVersion': version = processVersion(reader.scalar(true)) ?? version; break;
          case 'WhiteBalance': {
            const mode = reader.scalar(true);
            if (typeof mode !== 'string') throw invalid;
            whiteBalance = mode;
            break;
          }
          case 'IncrementalTemperature':
          case 'IncrementalTint': if (numeric(reader.scalar()) !== 0) incrementalWhiteBalance = true; break;
          case 'ConvertToGrayscale': monochrome = enabled(reader.scalar()); break;
          case 'AutoGrayscaleMix': autoGray = enabled(reader.scalar()); break;
          case 'Sharpness': sharpening = numeric(reader.scalar()); break;
          case 'SharpenDetail': if (numeric(reader.scalar()) !== 25) sharpeningControls = true; break;
          case 'SharpenRadius': if (numeric(reader.scalar()) !== 1) sharpeningControls = true; break;
          case 'SharpenEdgeMasking': if (numeric(reader.scalar()) !== 0) sharpeningControls = true; break;
          case 'LuminanceSmoothing': luminance = numeric(reader.scalar()); break;
          case 'ColorNoiseReduction': colorNoise = numeric(reader.scalar()); break;
          case 'PointColors': if (activePointColor(reader)) base |= bit('global_point_color'); break;
          case 'RedEyeInfo': if (activeRedEye(reader)) base |= bit('global_red_eye'); break;
          case 'Glow': glow = numeric(reader.scalar()) !== 0; break;
          case 'EnableDetail': detail = enabled(reader.scalar()); break;
          case 'EnableToneCurve': curve = enabled(reader.scalar()); break;
          case 'EnableColorAdjustments': color = enabled(reader.scalar()); break;
          case 'EnableSplitToning': splitToning = enabled(reader.scalar()); break;
          case 'EnableGrayscaleMix': grayMix = enabled(reader.scalar()); break;
          case 'EnableCalibration': calibration = enabled(reader.scalar()); break;
          case 'EnableTransform': transform = enabled(reader.scalar()); break;
          case 'EnableEffects': effects = enabled(reader.scalar()); break;
          case 'EnableLensCorrections': optics = enabled(reader.scalar()); break;
          case 'EnableRedEye': redEye = enabled(reader.scalar()); break;
          default: reader.skipValue();
        }
      }
    });
    if (!reader.done()) return UNKNOWN_SETTINGS;
  } catch (error) {
    if (error !== invalid) throw error;
    return UNKNOWN_SETTINGS;
  }

  // When a version is known, use its matching settings, even if a migrated
  // row still carries nonzero values for an unused older process.
  const pv2012 = version === null ? hasModernBasic : version >= 6.6;
  let global = base | (pv2012 ? modern : legacy);
  if (curve) global |= curveBits;
  else global &= ~bit('global_point_curve');
  if (calibration) global |= calibrationBits;
  if (!transform) global &= ~bit('global_transform');
  if (!effects) global &= ~effectsBits;
  if (!optics) global &= ~opticsBits;
  if (!redEye) global &= ~bit('global_red_eye');
  if (raw ? whiteBalanceOptions.has(whiteBalance) : incrementalWhiteBalance) global |= bit('global_white_balance');
  if (splitToning) global |= grade;
  if (grayMix && monochrome && !autoGray && grayAdjusted) global |= bit('global_bw_mix');
  if (!color || monochrome) colors = 0;
  if (glow && effects) colors |= bit('global_glow');
  if (detail) {
    // Lightroom has used both 25 and 40 as factory raw sharpening.
    if (sharpening !== null && sharpening > 0 &&
        (!raw || sharpeningControls || (sharpening !== 25 && sharpening !== 40))) {
      global |= bit('global_sharpening');
    }
    if (luminance !== null && luminance !== 0) global |= bit('global_luminance_noise');
    if (colorNoise !== null && colorNoise > 0 && (!raw || colorNoise !== 25)) global |= bit('global_color_noise');
  }
  let local = 0;
  for (const [panel, correction] of correctionGroups ?? []) {
    if (!disabledCorrections?.has(panel)) local |= correction.base | (pv2012 ? correction.modern : correction.legacy);
  }
  return {
    saved_develop_global_1: global,
    saved_develop_global_2: colors,
    saved_develop_local: local,
  };
}
