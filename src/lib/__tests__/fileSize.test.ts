import { expect, it } from 'vitest';
import { formatBytes, formatStorageMb } from '../fileSize';

it('uses decimal storage units and promotes values that round to the next unit', () => {
  const number = (value: number) => value.toLocaleString();
  expect([
    0, 0.000001, 0.000999994, 0.000999995, 0.25, 0.999995, 999.994,
    999.995, 12_345, 999_995, 2_345_000, 1_000_000_000,
  ].map(formatStorageMb)).toEqual([
    '0 B', '1 B', `${number(999.99)} B`, '1 kB', '250 kB', '1 MB', `${number(999.99)} MB`,
    '1 GB', `${number(12.35)} GB`, '1 TB', `${number(2.35)} TB`, '1 PB',
  ]);
  expect(formatBytes(999_999_500)).toBe('1.00 GB');
  expect(formatBytes(999_995_000_000)).toBe('1.00 TB');
});

it('rounds exact decimal ties up at the displayed snapshot precision', () => {
  expect(formatBytes(1149)).toBe('1.1 kB');
  expect(formatBytes(1150)).toBe('1.2 kB');
  expect(formatBytes(2_014_999_999)).toBe('2.01 GB');
  expect(formatBytes(2_015_000_000)).toBe('2.02 GB');
});

it('keeps sub-byte nonzero sizes distinct from zero and missing sizes', () => {
  expect(formatStorageMb(0.0000005)).toBe(`${(0.5).toLocaleString()} B`);
  expect(formatStorageMb(0.000000005)).toBe(`${(0.01).toLocaleString()} B`);
  expect(formatStorageMb(0.000000001)).toBe(`< ${(0.01).toLocaleString()} B`);
  expect([null, undefined, NaN, Infinity, -1].map(formatStorageMb)).toEqual(Array(5).fill('—'));
});
