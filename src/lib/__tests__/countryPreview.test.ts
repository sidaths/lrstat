import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { canRenameCountry, projectCountryAliases } from '../countryPreview';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import type { DuckDbEngine } from '../duckdbEngine';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

let engine: DuckDbEngine;
let rawValueAudit: Awaited<ReturnType<typeof openAnalyticsCatalog>>['rawValueAudit'];

beforeAll(async () => {
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  const countries = ['England', 'UK/England', 'United Kingdom', 'Unknown', '', '  ', 'Drop', 'United States of America'];
  // Include virtual copies, video and undated images in the repeated spelling.
  photos.forEach((photo, i) => encoder.append({ ...photo, country_raw: countries[i] ?? 'UK/England' }));
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  rawValueAudit = catalog.rawValueAudit;
  return catalog.close;
});

it('uses the DuckDB capture as the alias key and previews every spelling without publishing', async () => {
  const rules = createDefaultCleanupRules();
  rules.country.regexes.push({ id: 'strip', pattern: '(?i)^uk/(.*)$', replacement: '\\1', enabled: true });
  await engine.applyCleanupRules(rules);
  const current = await engine.queryCountryValues(rules);
  expect(current[0]).toEqual({ raw: 'UK/England', key: 'England', name: 'United Kingdom', count: 10 });
  expect(current).toContainEqual({
    raw: 'United States of America', key: 'United States of America', name: 'United States', count: 1,
  });
  expect(current.reduce((total, row) => total + row.count, 0)).toEqual(17);

  const draft = structuredClone(rules);
  draft.country.aliases.unshift(
    { id: 'off', from: 'England', to: 'Off', enabled: false },
    { id: 'new', from: 'England', to: "King's land", enabled: true },
  );
  const preview = projectCountryAliases(draft, current);
  expect(preview.filter(row => row.name === "King's land").map(row => row.raw)).toEqual(['UK/England', 'England']);
  expect(await engine.queryCountryValues(draft)).toEqual(preview);
  expect(rawValueAudit('country')[0].cleaned_value).toBe('United Kingdom');
  await engine.applyCleanupRules(draft);
  const saved = rawValueAudit('country');
  for (const { raw, count, name } of preview) {
    expect(saved).toContainEqual({ raw_value: raw, photo_count: count, cleaned_value: name });
  }
});

it('excludes missing country spellings and empty replacement results from global aliases', async () => {
  const rules = createDefaultCleanupRules();
  rules.country.regexes.push(
    { id: 'missing', pattern: '^Unknown$', replacement: 'Unspecified', enabled: true },
    { id: 'drop', pattern: '^Drop$', replacement: '', enabled: true },
  );
  rules.country.aliases.unshift(
    { id: 'unassigned', from: 'Unspecified', to: 'France', enabled: true },
    { id: 'empty', from: 'Unknown', to: 'Germany', enabled: true },
  );
  const preview = await engine.queryCountryValues(rules);
  expect(preview.filter(row => !canRenameCountry(row)).map(row => row.raw)).toEqual(['', '  ', 'Drop', 'Unknown']);
  await engine.applyCleanupRules(rules);
  const saved = rawValueAudit('country');
  for (const raw of ['', '  ', 'Unknown', 'Drop']) {
    const expected = raw === 'Drop' ? 'Unknown' : 'Unspecified';
    expect(preview.find(row => row.raw === raw)?.name).toEqual(expected);
    expect(saved.find(row => row.raw_value === raw)?.cleaned_value).toEqual(expected);
  }
});

it('shows the same missing-country label in a draft and the saved rankings', async () => {
  const rules = createDefaultCleanupRules();
  rules.country.aliases.unshift({ id: 'hide', from: 'England', to: 'unknown', enabled: true });
  const preview = await engine.queryCountryValues(rules);
  expect(preview.find(row => row.raw === 'England')?.name).toBe('Unknown');
  await engine.applyCleanupRules(rules);
  const audit = rawValueAudit('country');
  expect(audit.find(row => row.raw_value === 'England')?.cleaned_value).toBe('Unknown');
});
