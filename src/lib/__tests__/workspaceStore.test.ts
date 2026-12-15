import { afterEach, expect, it, vi } from 'vitest';
import { createDefaultWorkspace, loadWorkspace, parseWorkspaceImport } from '../workspaceStore';

afterEach(() => vi.unstubAllGlobals());

it('rejects malformed chart imports before they can replace a working board', () => {
  const current = createDefaultWorkspace();
  const [chart] = current.savedCharts;
  for (const savedCharts of [
    {}, [null], [chart, {}], [chart, chart],
    [{ ...chart, config: null }],
    [{ ...chart, config: { ...chart.config, sortOrder: null } }],
    [{ ...chart, config: { ...chart.config, chartType: 'line', median: 'bogus' } }],
    [{ ...chart, config: { ...chart.config, chartType: 'line', median: 'y' } }],
  ]) {
    expect(() => parseWorkspaceImport(JSON.stringify({ savedCharts }), current)).toThrow(/chart/i);
  }
  expect(() => parseWorkspaceImport('[]', current)).toThrow(/workspace/i);
  expect(parseWorkspaceImport('{"theme":"dark"}', current).savedCharts).toEqual(current.savedCharts);
  expect(parseWorkspaceImport('{"savedCharts":[]}', current).savedCharts).toEqual([]);
});

it('restores and imports each saved chart with its own reference line setting', () => {
  const current = createDefaultWorkspace();
  const [frequency, measurement] = current.savedCharts;
  frequency.config.chartType = 'line';
  frequency.config.median = 'off';
  measurement.config.chartType = 'area';
  measurement.config.metric = 'avg_iso';
  measurement.config.median = 'y';
  const json = JSON.stringify(current);
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().savedCharts).toEqual(current.savedCharts);
  expect(parseWorkspaceImport(json, createDefaultWorkspace()).savedCharts).toEqual(current.savedCharts);
});

it('isolates damaged stored cards without resetting other cards, rules or lens profiles', () => {
  const old = createDefaultWorkspace();
  old.theme = 'dark';
  old.cleanupRules.camera.aliases.push({ id: 'user', from: 'X', to: 'Mine', enabled: true });
  old.lensProfiles = [{ snapshotId: 'a'.repeat(64), name: 'Studio', decisions: [
    { id: 'one', cameraRaw: 'X', lensRaw: 'Y', model: 'Prime', enabled: true },
  ] }];
  const stored = JSON.stringify({ ...old, savedCharts: [null, ...old.savedCharts] });
  vi.stubGlobal('localStorage', { getItem: () => stored });
  expect(loadWorkspace()).toEqual(old);
});

it('keeps retired metric names available to the editor for an explicit replacement', () => {
  const current = createDefaultWorkspace();
  const [chart] = current.savedCharts;
  const retired = { ...chart, config: { ...chart.config, metric: 'keeper_rate' } };
  const imported = parseWorkspaceImport(JSON.stringify({ savedCharts: [retired] }), current);
  expect(imported.savedCharts[0].config.metric).toBe('keeper_rate');
});
