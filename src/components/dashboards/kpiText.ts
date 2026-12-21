import { formatPercentSigFigs } from '../../lib/snapshotMeta';

export function countLabel(count: number, singular: string, plural = singular + 's') {
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

export function filteredShare(part: number, total: number): string {
  const pct = formatPercentSigFigs(part, total, 3);
  return pct ? `${pct} of ${total.toLocaleString()}` : 'No matches';
}
