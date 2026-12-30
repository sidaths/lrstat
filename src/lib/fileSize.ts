const SIZE_UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];
const MB_PLACES = SIZE_UNITS.map((_, unit) => 3 * (unit - 2));
const MB_FACTORS = MB_PLACES.map(places => 10 ** places);
const CHART_DECIMALS = 2;
const chartNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: CHART_DECIMALS });
const snapshotNumbers = [0, 1, 2].map(precision => new Intl.NumberFormat('en-US', {
  useGrouping: false, minimumFractionDigits: precision, maximumFractionDigits: precision,
}));
const asciiDigits = '9876543210';
const numberParts = chartNumber.formatToParts(9876543210.5);
const localDigits = numberParts.filter(part => part.type === 'integer').map(part => part.value).join('');
const localGroup = numberParts.find(part => part.type === 'group')?.value;
const localDecimal = numberParts.find(part => part.type === 'decimal')?.value;

function scaleMegabytes(mb: number, decimals: (unit: number) => number) {
  let unit = MB_FACTORS.findLastIndex(factor => mb >= factor);
  unit = Math.max(0, unit);
  // Promote before a label would round to 1,000 of the smaller unit.
  if (unit < SIZE_UNITS.length - 1 && mb >= promotionMb(unit, decimals(unit))) unit++;
  return { unit, amount: shiftDecimal(mb, -MB_PLACES[unit]) };
}

// Shift the decimal representation before converting back to a number.
// Binary multiplication or division can push an exact tie across the boundary.
function shiftDecimal(value: number, places: number): number {
  if (places === 0) return value;
  const [coefficient, exponent = '0'] = String(value).split('e');
  return Number(`${coefficient}e${Number(exponent) + places}`);
}

function promotionMb(unit: number, decimals: number): number {
  return Number(`999.${'9'.repeat(decimals)}5e${MB_PLACES[unit]}`);
}

function formatChartSize(mb: number, decimals: (unit: number) => number): string {
  const { unit, amount } = scaleMegabytes(mb, decimals);
  const precision = decimals(unit);
  const minimum = 10 ** -precision;
  const number = (value: number) => precision === CHART_DECIMALS ? chartNumber.format(value)
    : value.toLocaleString(undefined, { maximumFractionDigits: precision });
  if (unit === 0 && amount > 0 && amount < minimum / 2) return `< ${number(minimum)} B`;
  return `${number(amount)} ${SIZE_UNITS[unit]}`;
}

export function formatStorageMb(mb: number | null | undefined): string {
  if (mb == null || !Number.isFinite(mb) || mb < 0) return '—';
  return formatChartSize(mb, () => CHART_DECIMALS);
}

export function formatStorageTick(mb: number, intervalMb = 0): string {
  if (mb === 0) return '0';
  if (!Number.isFinite(intervalMb) || intervalMb <= 0 || !Number.isFinite(mb) || mb < 0) return formatStorageMb(mb);
  // A scatter axis can be tightly scaled around a large size. Retain enough
  // digits for neighboring ticks to show different readings.
  return formatChartSize(mb, unit =>
    Math.min(20, Math.max(CHART_DECIMALS, Math.ceil(Math.log10(MB_FACTORS[unit] / intervalMb)))),
  );
}

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—';
  const decimals = (unit: number) => unit === 0 ? 0 : unit <= 2 ? 1 : 2;
  const { unit, amount } = scaleMegabytes(shiftDecimal(bytes, MB_PLACES[0]), decimals);
  return `${snapshotNumbers[decimals(unit)].format(amount)} ${SIZE_UNITS[unit]}`;
}

export function sizeUnitInMegabytes(suffix: string, amount = 1): number | undefined {
  const unit = SIZE_UNITS.findIndex(label => label.toLowerCase() === suffix.toLowerCase());
  return unit === -1 ? undefined : shiftDecimal(amount, MB_PLACES[unit]);
}

// Values with units can be copied from a localized cell. Keep the
// historical bare-number input convention in the table parser.
export function normalizeUnitNumber(input: string, duration?: 'integer' | 'decimal'): string {
  const original = input;
  if (localDigits !== asciiDigits) {
    Array.from(localDigits).forEach((digit, index) => { input = input.replaceAll(digit, asciiDigits[index]); });
  }
  if (duration === 'integer') {
    // A comma-grouped integer remains a valid entry in every locale.
    if (/^[0-9]{1,3}(?:,[0-9]{3})+$/.test(input)) return input.replaceAll(',', '');
    if (!localGroup || !input.includes(localGroup)) return input;
    const ungrouped = input.replaceAll(localGroup, '');
    return chartNumber.format(Number(ungrouped)) === original ? ungrouped : input;
  }
  const hasLocalDecimal = localDecimal && localDecimal !== '.' && input.includes(localDecimal);
  if (duration && localGroup && (hasLocalDecimal || (localGroup !== '.' && localGroup !== ','))) {
    const whole = input.split(localDecimal ?? '.')[0];
    const originalWhole = original.split(localDecimal ?? '.')[0];
    if (whole.includes(localGroup) && chartNumber.format(Number(whole.replaceAll(localGroup, ''))) !== originalWhole) return '';
    if (input.slice(whole.length).includes(localGroup)) return '';
  }
  if (localGroup && (hasLocalDecimal || (localGroup !== '.' && localGroup !== ','))) {
    input = input.replaceAll(localGroup, '');
  }
  return hasLocalDecimal ? input.replace(localDecimal, '.') : input;
}

// Explicit equality includes all readings which round to the selected label.
// The lower boundary for 1 of a unit comes from rounding in the previous unit.
export function displayedSizeBounds(mb: number): [number, number] | undefined {
  if (mb <= 0) return;
  const { unit, amount } = scaleMegabytes(mb, () => CHART_DECIMALS);
  const precision = 10 ** CHART_DECIMALS;
  const rounded = Math.round(amount * precision);
  const shift = MB_PLACES[unit] - CHART_DECIMALS;
  const center = shiftDecimal(rounded, shift);
  if (rounded === 0 || Math.abs(mb - center) > mb * Number.EPSILON) return;
  const lower = unit > 0 && rounded === precision
    ? promotionMb(unit - 1, CHART_DECIMALS) : shiftDecimal(rounded - 0.5, shift);
  return [lower, shiftDecimal(rounded + 0.5, shift)];
}
