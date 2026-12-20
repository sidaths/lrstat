export function formatGearMedianFocal(mm: number | null): string {
  if (mm === null || !Number.isFinite(mm) || mm <= 0) return '—';
  const rounded = Math.round(mm * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} mm`;
}

export function formatGearMedianAperture(f: number | null): string {
  if (f === null || !Number.isFinite(f) || f <= 0) return '—';
  const rounded = Math.round(f * 10) / 10;
  return `f/${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
}

export function formatSharePct(part: number, total: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0 || part <= 0) {
    return '0.0%';
  }
  return `${((part / total) * 100).toFixed(1)}%`;
}
