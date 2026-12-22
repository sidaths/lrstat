import { afterEach, expect, it, vi } from 'vitest';
import { createDefaultWorkspace, restoreWorkspace } from '../workspaceStore';
import { mergeWorkspaceEdit, preferencePatch, workspaceWrite } from '../workspacePublication';

afterEach(() => vi.unstubAllGlobals());

function storage() {
  const original = JSON.stringify({ ...createDefaultWorkspace(), extra: 1 }, null, 2);
  let value = original;
  const set = (json: string) => { value = json; };
  vi.stubGlobal('localStorage', {
    getItem: () => value, setItem: (_key: string, json: string) => set(json),
  });
  return { original, set, read: () => value };
}

it('restores the exact original on failure only while the emitted revision is current', () => {
  const { original, read, set } = storage();
  const write = workspaceWrite();
  write.save({ ...write.current, theme: 'dark' });
  write.rollback();
  expect(read()).toBe(original);
  const later = workspaceWrite();
  later.save({ ...later.current, theme: 'light' });
  set('newer');
  expect(() => later.rollback()).toThrow(/another tab/);
  expect(read()).toBe('newer');
});

it('checks for a change during validation even without a cooperating writer', () => {
  const { read, set } = storage();
  const pending = workspaceWrite();
  set('newer');
  expect(() => pending.save(pending.current)).toThrow(/another tab/);
  pending.rollback();
  expect(read()).toBe('newer');
  expect(() => workspaceWrite()).toThrow(/storage/);
});

it('merges independent fields and rejects stale imports, rule resets and lens reversals', () => {
  const base = createDefaultWorkspace();
  const current = restoreWorkspace(base);
  const next = structuredClone(base);
  current.cleanupRules.camera.aliases = [];
  next.cleanupRules.country.aliases.push({ id: 'a', from: 'Japan', to: 'Trip', enabled: true });
  const merged = mergeWorkspaceEdit(base, next, current, 'country');
  expect(merged.cleanupRules.camera).toEqual(current.cleanupRules.camera);
  expect(merged.cleanupRules.country).toEqual(next.cleanupRules.country);
  expect(() => mergeWorkspaceEdit(base, next, current, 'reset')).toThrow(/another tab/);
  expect(() => mergeWorkspaceEdit(base, next, current, 'import')).toThrow(/another tab/);
  current.lensProfiles = [{ snapshotId: 'a'.repeat(64), name: 'Trip', decisions: [] }];
  expect(() => mergeWorkspaceEdit(base, next, current, 'profiles')).toThrow(/another tab/);
  expect(mergeWorkspaceEdit(base, next, current, 'country').lensProfiles).toEqual(current.lensProfiles);
});

it('applies a board operation to the latest list and protects a changed or deleted card', () => {
  const base = createDefaultWorkspace();
  const current = restoreWorkspace(base);
  const targetId = base.savedCharts[0].id;
  const update = { targetId, savedCharts: vi.fn(() => []) };
  current.savedCharts[0].title = 'Newer';
  expect(() => preferencePatch(update, base, current)).toThrow(/another tab/);
  current.savedCharts.shift();
  expect(preferencePatch(update, base, current)).toEqual({ savedCharts: current.savedCharts });
  expect(update.savedCharts).not.toHaveBeenCalled();
  current.savedCharts[0].row = 9;
  preferencePatch({ ...update, targetId: current.savedCharts[0].id }, base, current);
  expect(update.savedCharts).toHaveBeenCalledWith(current.savedCharts);
});

it('compares fresh defaults and restored rule fields in the same order', () => {
  const base = createDefaultWorkspace();
  const current = restoreWorkspace(base);
  for (const target of ['cameraBrand', 'lensBrand', 'cropFactor', 'reset', 'import'] as const) {
    expect(mergeWorkspaceEdit(base, base, current, target)).toEqual(base);
  }
});

it('preserves unknown fields and unreadable cards when editing an unrelated section', () => {
  const { set, read } = storage();
  const raw = { ...createDefaultWorkspace(), extra: 1, savedCharts: [{ id: 'new-kind' }] };
  set(JSON.stringify(raw));
  const write = workspaceWrite();
  write.save({ ...write.current, theme: 'light' });
  expect(JSON.parse(read())).toEqual({ ...raw, theme: 'light' });
  const later = workspaceWrite();
  expect(() => later.save({ ...later.current, savedCharts: [] })).toThrow(/unreadable cards/);
});

it('writes new selections against the latest workspace without replacing other sections', () => {
  const { read, set } = storage();
  const base = createDefaultWorkspace();
  const previous = { id: 'first', name: 'Earlier', filterKey: 'y=2023' };
  const added = { id: 'second', name: 'Later', filterKey: 'y=2024' };
  set(JSON.stringify({ ...base, theme: 'dark', savedSelections: [previous] }));
  const write = workspaceWrite();
  const patch = preferencePatch({ savedSelections: current => [...current, added] }, base, write.current);
  write.save({ ...write.current, ...patch });
  expect(JSON.parse(read())).toMatchObject({ theme: 'dark', savedCharts: base.savedCharts, savedSelections: [previous, added] });
  const next = workspaceWrite();
  next.save({ ...next.current, theme: 'light' });
  expect(JSON.parse(read()).savedSelections).toEqual([previous, added]);
  expect(() => preferencePatch({
    targetSelection: { ...previous, filterKey: 'y=2022' },
    savedSelections: current => current.filter(selection => selection.id !== previous.id),
  }, base, next.current)).toThrow(/another tab/);
});

it('keeps newer lens specifications on rule edits and protects them from stale lens Undo', () => {
  const base = createDefaultWorkspace();
  const current = restoreWorkspace(base);
  current.lensSpecs = [{ maker: 'Example', model: 'Example 50mm', type: 'Prime' }];
  expect(mergeWorkspaceEdit(base, base, current, 'country').lensSpecs).toEqual(current.lensSpecs);
  expect(() => mergeWorkspaceEdit(base, base, current, 'profiles')).toThrow(/another tab/);
});
