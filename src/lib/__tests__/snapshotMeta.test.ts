import { describe, expect, it } from 'vitest';
import {
  buildLrstatDownloadFilename,
  formatBytes,
  formatBytesPerItem,
  formatDurationMs,
  formatEditDuration,
  formatPercentSigFigs,
  formatProcessedTimestamp,
  parseEmbeddedSnapshotMetadata,
} from '../snapshotMeta';

describe('snapshotMeta', () => {
  it('builds dated .lrstat filenames from .lrcat and snapshot names', () => {
    const fixedDate = new Date(2026, 11, 6, 14, 30, 0); // Dec 6, 2026 local
    expect(buildLrstatDownloadFilename('MyCatalog.lrcat', fixedDate)).toBe(
      'MyCatalog-2026-12-06.lrstat'
    );
    expect(buildLrstatDownloadFilename('sample-2026-01-15.lrstat', fixedDate)).toBe(
      'sample-2026-12-06.lrstat'
    );
    expect(buildLrstatDownloadFilename('Catalog-2025-11-01.lrcat', fixedDate)).toBe(
      'Catalog-2025-11-01-2026-12-06.lrstat'
    );
    expect(buildLrstatDownloadFilename(undefined, fixedDate)).toBe(
      'lrstat-2026-12-06.lrstat'
    );
  });

  it('formats byte sizes cleanly', () => {
    expect(formatBytes(undefined)).toBe('—');
    expect(formatBytes(-5)).toBe('—');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3.5 * 1024 * 1024)).toBe('3.5 MB');
    expect(formatBytes(11.25 * 1024 * 1024 * 1024)).toBe('11.25 GB');
  });

  it('formats durations cleanly', () => {
    expect(formatDurationMs(undefined)).toBe('—');
    expect(formatDurationMs(-1)).toBe('—');
    expect(formatDurationMs(42)).toBe('< 0.1s');
    expect(formatDurationMs(1420)).toBe('1.4s');
    expect(formatDurationMs(125_000)).toBe('2m 5s');
  });

  it('keeps seconds for short edits and rounds long totals to minutes', () => {
    expect(formatEditDuration(null)).toBe('—');
    expect(formatEditDuration(22.5)).toBe('22.5s');
    expect(formatEditDuration(90)).toBe('1m 30s');
    expect(formatEditDuration(3600)).toBe('1h 0m');
    expect(formatEditDuration(3810)).toBe('1h 4m');
    expect(formatEditDuration(7199)).toBe('2h 0m');
  });

  it('formats significant-digit percentages and per-item byte footprints', () => {
    expect(formatPercentSigFigs(3_770_927, 11_412_905_984, 2)).toBe('0.033%');
    expect(formatPercentSigFigs(0.0996, 100, 2)).toBe('0.10%');
    expect(formatPercentSigFigs(0.03001, 100, 2)).toBe('0.030%');
    expect(formatPercentSigFigs(1.24, 100, 2)).toBe('1.2%');
    expect(formatPercentSigFigs(12.6, 100, 2)).toBe('13%');
    expect(formatPercentSigFigs(0, 100, 2)).toBe('0%');
    expect(formatPercentSigFigs(undefined, 100, 2)).toBeNull();
    expect(formatPercentSigFigs(10, 0, 2)).toBeNull();
    expect(formatPercentSigFigs(-1, 100, 2)).toBeNull();

    expect(formatBytesPerItem(11_412_905_984, 184_705)).toBe('60.3 KB / item');
    expect(formatBytesPerItem(undefined, 100)).toBeNull();
    expect(formatBytesPerItem(1024, 0)).toBeNull();
  });

  it('formats valid timestamps and rejects invalid ones', () => {
    expect(formatProcessedTimestamp(undefined)).toBe('—');
    expect(formatProcessedTimestamp('not-a-date')).toBe('—');
    const formatted = formatProcessedTimestamp('2026-12-06T01:46:46.000Z');
    expect(formatted).not.toBe('—');
    expect(formatted.length).toBeGreaterThan(4);
  });

  it('parses valid embedded snapshot metadata and rejects malformed JSON', () => {
    expect(parseEmbeddedSnapshotMetadata('not json')).toBeNull();
    expect(parseEmbeddedSnapshotMetadata('{"sourceFileName":""}')).toBeNull();
    expect(
      parseEmbeddedSnapshotMetadata(
        JSON.stringify({
          schemaVersion: 2,
          sourceFileName: 'MasterCatalog.lrcat',
          sourceFileSizeBytes: 123456,
          ingestedAt: '2026-12-06T01:00:00.000Z',
          scanDurationMs: 4210,
          bytesReadFromDisk: 65536,
          withGpsCount: 80,
          withoutGpsCount: 20,
          lightroomLocationCount: 68,
          offlineGpsFilled: 12,
          catalogDbVersion: '1300000',
        })
      )
    ).toEqual({
      schemaVersion: 2,
      sourceFileName: 'MasterCatalog.lrcat',
      sourceFileSizeBytes: 123456,
      ingestedAt: '2026-12-06T01:00:00.000Z',
      scanDurationMs: 4210,
      bytesReadFromDisk: 65536,
      withGpsCount: 80,
      withoutGpsCount: 20,
      lightroomLocationCount: 68,
      offlineGpsFilled: 12,
      catalogDbVersion: '1300000',
    });
  });
});
