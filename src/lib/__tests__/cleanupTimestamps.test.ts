import { expect, it } from 'vitest';
import { withRuleDraft } from '../cleanupRuleDraft';
import { stampCleanupEdit } from '../cleanupTimestamps';
import { createDefaultCleanupRules, modifiedCleanupFields, withExactMapping } from '../defaultCleanupRules';
import { lensSpecKey, updateLensSpecOverride, type LensSpecOverride } from '../lensSpecOverrides';
import { createDefaultWorkspace, parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';

const first = '2025-01-02T03:04:05.678Z';
const later = '2025-01-03T03:04:05.678Z';
const lens: LensSpecOverride = { maker: 'Acme', model: 'Studio Seven', focal: [50, 50] };

it.each(['camera', 'lens', 'country', 'cameraBrand', 'lensBrand', 'cropFactor'] as const)(
  'dates only the edited %s mapping and pattern, leaving previews and defaults untouched', field => {
    const before = createDefaultCleanupRules();
    const to = field === 'cropFactor' ? '1.5' : 'Custom';
    const preview = withExactMapping(before, field, 'New', to);
    const saved = stampCleanupEdit(before, preview, field, 'rename', first);
    expect(preview[field].aliases[0].updatedAt).toBeUndefined();
    expect(saved[field].aliases).toEqual([{ ...preview[field].aliases[0], updatedAt: first }, ...before[field].aliases]);
    const draft = withRuleDraft(saved, field, 'regexes', { from: '^My', to });
    const added = stampCleanupEdit(saved, draft, field, 'regexes', later);
    expect(added[field].regexes).toEqual([...before[field].regexes, { ...draft[field].regexes.at(-1), updatedAt: later }]);
    expect(added[field].aliases).toEqual(saved[field].aliases);
    const again = withExactMapping(added, field, 'New', to);
    expect(stampCleanupEdit(added, again, field, 'rename', later)).toEqual(added);
  },
);

it('tracks disable and re-enable even for duplicate IDs without dating a deletion or a restored default', () => {
  const rules = createDefaultCleanupRules();
  const [base] = rules.camera.postRegexes!;
  const other = { ...base, pattern: '^Other', updatedAt: first };
  rules.camera.postRegexes = [other, base];
  const toggled = structuredClone(rules);
  toggled.camera.postRegexes![1].enabled = false;
  const disabled = stampCleanupEdit(rules, toggled, 'camera', 'postRegexes', first);
  expect(disabled.camera.postRegexes).toEqual([other, { ...base, enabled: false, updatedAt: first }]);
  const enabled = stampCleanupEdit(disabled, rules, 'camera', 'postRegexes', later);
  expect(enabled.camera.postRegexes).toEqual([other, { ...base, updatedAt: later }]);
  const deleted = { ...enabled, camera: { ...enabled.camera, postRegexes: enabled.camera.postRegexes!.slice(1) } };
  const remaining = stampCleanupEdit(enabled, deleted, 'camera', 'postRegexes', later);
  expect(remaining.camera.postRegexes).toEqual([{ ...base, updatedAt: later }]);
  expect(modifiedCleanupFields(remaining)).toEqual([]);
});

it('dates only changed lens ratings, regardless of which camera or spelling opened the editor', () => {
  const key = lensSpecKey(lens)!;
  const other = { ...lens, model: 'Studio Eight' };
  const added = updateLensSpecOverride([other], key, lens, first);
  expect(added).toEqual([other, { ...lens, updatedAt: first }]);
  expect(updateLensSpecOverride(added, key, { ...lens, model: 'ACME Studio Seven' }, later)).toEqual(added);
  const edited = updateLensSpecOverride(added, key, { ...lens, maxAp: [1.8, 1.8] }, later);
  expect(edited).toEqual([other, { ...lens, maxAp: [1.8, 1.8], updatedAt: later }]);
  expect(updateLensSpecOverride(edited, key, null)).toEqual([other]);
  expect(added[1].updatedAt).toBe(first);
});

it('round trips known timestamps and leaves legacy rules, defaults and lens ratings undated', () => {
  const workspace = createDefaultWorkspace();
  workspace.cleanupRules.country.aliases[0].updatedAt = first;
  workspace.cleanupRules.lens.regexes[0].updatedAt = later;
  workspace.cleanupRules.camera.postRegexes![0].updatedAt = first;
  workspace.lensSpecs = [lens, { ...lens, model: 'Studio Eight', updatedAt: later }];
  const imported = parseWorkspaceImport(JSON.stringify(workspace), createDefaultWorkspace());
  expect(imported).toEqual(workspace);
  expect(restoreWorkspace(imported)).toEqual(workspace);
  expect(modifiedCleanupFields(imported.cleanupRules)).toEqual([]);
});

it.each(['invalid', '2025-02-30T03:04:05.678Z', '2025-01-02T03:04:05.678+01:00', '', null, 1])(
  'rejects an invalid imported timestamp %j and keeps the rest of a damaged local entry', updatedAt => {
    const workspace = createDefaultWorkspace();
    workspace.lensSpecs = [lens];
    const damaged = structuredClone(workspace);
    Object.assign(damaged.cleanupRules.camera.aliases[0], { updatedAt });
    expect(() => parseWorkspaceImport(damaged, workspace)).toThrow(/rule timestamp/);
    Object.assign(damaged.lensSpecs![0], { updatedAt });
    expect(() => parseWorkspaceImport({ lensSpecs: damaged.lensSpecs }, workspace)).toThrow(/specification timestamp/);
    expect(restoreWorkspace(damaged)).toEqual(workspace);
  },
);
