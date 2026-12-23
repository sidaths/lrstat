import { expect, it } from 'vitest';
import { SAVED_DEVELOP_TOOLS } from '../../lib/savedDevelopTools';
import { MAX_DEVELOP_SETTINGS_BYTES, readSavedDevelopTools } from '../developSettings';

const unknown = { saved_develop_global_1: null, saved_develop_global_2: null, saved_develop_local: null };

function ids(settings: string, version?: string, format = 'DNG') {
  const bits = readSavedDevelopTools(`s = { ${settings} }`, version, format);
  expect(Object.values(bits)).not.toContain(null);
  return SAVED_DEVELOP_TOOLS.filter(tool => (bits[tool.column]! & tool.bit) !== 0).map(tool => tool.id);
}

it('only reads root adjustment settings and uses the saved process family', () => {
  expect(ids(`
    ProcessVersion = "15.4", Exposure = 1, Brightness = 15, Exposure2012 = -0.25,
    Highlights2012 = 15, Contrast2012 = -0.0, Texture = 2, Dehaze = -2,
    Look = { ["x-default"] = "Internal", Parameters = { Dehaze = 5, Clarity2012 = 9 } },
    Note = "Clarity2012 = 12, } \\" {", SaturationAdjustmentOrange = 12,
    LuminanceAdjustmentGreen = -12, WhiteBalance = "As Shot", Temperature = 7200, Tint = 40,
    SharpenRadius = 1, Sharpness = 40, ColorNoiseReduction = 25, PerspectiveScale = 100,
    SplitToningHighlightHue = 230, ColorGradeMidtoneSat = 9, GrainFrequency = 65,
    PostCropVignetteFeather = 80, ToneCurvePV2012 = { 0, 0, 127, 127, 255, 255 },
    ToneCurve = { 0, 0, 32, 23, 255, 255 },
  `, '5.7')).toEqual([
    'global_exposure', 'global_highlights', 'global_texture', 'global_dehaze', 'global_color_grading',
    'global_saturation_orange', 'global_luminance_green',
  ]);
});

it('ignores common legacy factory values and treats rendered values independently', () => {
  const defaultRaw = `Contrast = 25, Brightness = 50, Shadows = 5,
    ToneCurve = { 0, 0, 32, 22, 64, 56, 128, 128, 192, 196, 255, 255 }, Sharpness = 25`;
  expect(ids(defaultRaw)).toEqual([]);
  expect(ids(defaultRaw, '5.7', 'JPG')).toEqual([
    'global_contrast', 'global_blacks', 'global_brightness', 'global_point_curve', 'global_sharpening',
  ]);
  expect(ids('Contrast = 10, Contrast2012 = 5, Whites2012 = -20, ToneCurve = { 0, 2, 255, 255 }', '5.7'))
    .toEqual(['global_contrast', 'global_point_curve']);
  expect(ids('Contrast = 10, Contrast2012 = 5, Whites2012 = -20, ToneCurve = { 0, 2, 255, 255 }', '6.7'))
    .toEqual(['global_contrast', 'global_whites']);
  expect(ids('WhiteBalance = "Custom", IncrementalTemperature = 8', '15.4', 'JPG'))
    .toEqual(['global_white_balance']);
});

it('ignores disabled panels and settings that supply no effect by themselves', () => {
  expect(ids(`
    EnableEffects = false, GrainAmount = 25, Glow = 50, PostCropVignetteAmount = -30,
    EnableToneCurve = false, ToneCurvePV2012 = { 0, 0, 33, 30, 255, 255 }, ParametricShadows = 20,
    EnableColorAdjustments = false, HueAdjustmentRed = 10,
    EnableSplitToning = false, ColorGradeGlobalLum = 6,
    EnableDetail = false, Sharpness = 11, LuminanceSmoothing = 9,
    EnableTransform = false, PerspectiveVertical = 3,
    EnableLensCorrections = false, DefringePurpleAmount = 6,
    PointColors = { { SourceHue = 0.1, RangeAmount = 25, HueShift = 0, SatScale = 0, LumScale = 0 } },
    RedEyeInfo = { { pupil = { Nested = { strength = 1 } } }, {} },
  `)).toEqual([]);
  expect(ids(`
    ToneCurvePV2012Blue = { 0, 0, 60, 30, 255, 255 }, ParametricDarks = 4,
    ToneCurvePV2012 = { 0, 0, 255, 255 },
    PointColors = { { SourceHue = 0.1, HueShift = 0, SatScale = 0, LumScale = 0, Variance = 0.25 } },
    Sharpness = 40, SharpenDetail = 40, RedEyeInfo = { { pupil = { strength = 1 } } },
  `)).toEqual(['global_point_curve', 'global_parametric_curve', 'global_sharpening', 'global_point_color', 'global_red_eye']);
});

it('unions enabled local effects once, honoring mask geometry, amount and process version', () => {
  expect(ids(`
    ProcessVersion = "15.4",
    EnableGradientBasedCorrections = false,
    GradientBasedCorrections = { { LocalSaturation = 10, CorrectionMasks = { { MaskValue = 1 } } } },
    MaskGroupBasedCorrections = {
      { LocalExposure2012 = 0.2, LocalBrightness = 0.8, CorrectionMasks = { { MaskValue = 1 } } },
      { LocalExposure2012 = 0.3, LocalTexture = 0.5, CorrectionMasks = { { MaskValue = 1 } } },
      { LocalTemperature = 0.25, CorrectionMasks = { { MaskActive = false } } },
      { LocalTint = 0.25, CorrectionMasks = { { MaskValue = 0, MaskBlendMode = 1 } } },
      { LocalGrain = 0.4, CorrectionMasks = { { MaskValue = 1 } }, CorrectionAmount = 0 },
      { LocalDehaze = 0.3, CorrectionMasks = { { MaskValue = 1 } }, CorrectionActive = false },
      { LocalSaturation = 0.3, CorrectionMasks = {} },
      { LocalSaturation = 0.3, CorrectionMasks = { {} } },
      { LocalToningHue = 210, LocalToningSaturation = 0, CorrectionMasks = { {} } },
      { LocalClarity = 0.5, CorrectionMasks = { { MaskValue = 1 } } }
    },
    PaintBasedCorrections = { { LocalSharpness = 0.3, CorrectionMasks = { { MaskValue = 1 } } } },
  `)).toEqual(['local_exposure', 'local_texture', 'local_sharpness']);
});

it('checks saved local Point Color shifts and local point curves', () => {
  const effect = (point: string, extra = '') => `MaskGroupBasedCorrections = {
    { CorrectionMasks = { { MaskValue = 1 } }, LocalPointColors = { "${point}" }, ${extra} } }`;
  const neutral = '0.1, 0.2, 0.3, 0, 0, 0, 0.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1';
  const shift = neutral.replace(', 0, 0, 0,', ', 0.25, 0, 0,');
  expect(ids(effect(neutral))).toEqual([]);
  expect(ids(effect(shift))).toEqual(['local_point_color']);
  expect(ids(effect(neutral, 'LocalColorVariance = { "0.25" }, MainCurve = { "0,0", "100,120", "255,255" }')))
    .toEqual(['local_point_color', 'local_point_curve']);
  expect(ids(effect(neutral, 'MainCurve = { "0,0", "127,127", "255,255" }'))).toEqual([]);
});

it.each([
  null, false, '', '{}', 'x = { Texture = 10 }', 's = { Texture = NaN }', 's = { Texture = 1e999 }',
  's = { Texture = "12" }', 's = { Exposure2012 = 15, Texture = ', 's = {} trailing',
  's = { Texture = 12, Texture = 0 }', 's = { Texture = 12\u0000 }',
  's = { ToneCurvePV2012 = { 0, 10 } }',
  's = { Texture = 12, Unknown = "unterminated }', 's = { PointColors = { { HueShift = false } } }',
  `s = { Opaque = ${'{'.repeat(40)}${'}'.repeat(40)} }`,
  `s = { Opaque = "${'x'.repeat(MAX_DEVELOP_SETTINGS_BYTES)}" }`,
])('returns unknown for unreadable settings', payload => {
  expect(readSavedDevelopTools(payload, '15.4', 'RAW')).toEqual(unknown);
});

it('distinguishes a known neutral record from unreadable settings', () => {
  expect(readSavedDevelopTools(' s = { Texture = 0, MaskGroupBasedCorrections = {} }\n', null, 'TIFF'))
    .toEqual({ saved_develop_global_1: 0, saved_develop_global_2: 0, saved_develop_local: 0 });
});
