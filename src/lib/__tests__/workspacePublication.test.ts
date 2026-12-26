import { afterEach, expect, it, vi } from 'vitest';
import { createDefaultWorkspace, parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';
import { createDashboard, type DashboardAction } from '../dashboards';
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
  expect(() => workspaceWrite()).toThrow(/workspace JSON/);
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
  const board = current.dashboards[0];
  const [first, second] = board.charts;
  const dashboard = { type: 'edit-cards' as const, boardId: board.id, targetId: first.id, update: vi.fn(() => []) };
  const update = { dashboard };
  first.title = 'Newer';
  expect(() => preferencePatch(update, base, current)).toThrow(/another tab/);
  board.charts.shift();
  expect(() => preferencePatch(update, base, current)).toThrow(/no longer/);
  expect(dashboard.update).not.toHaveBeenCalled();
  second.row = 9;
  preferencePatch({ dashboard: { ...dashboard, targetId: second.id } }, base, current);
  expect(dashboard.update).toHaveBeenCalledWith(board.charts);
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
  const workspace = createDefaultWorkspace();
  const raw = { ...workspace, extra: 1, dashboards: [{ ...workspace.dashboards[0], charts: [{ id: 'new-kind' }] }] };
  set(JSON.stringify(raw));
  const write = workspaceWrite();
  write.save({ ...write.current, theme: 'light' });
  expect(JSON.parse(read())).toEqual({ ...raw, theme: 'light' });
  const later = workspaceWrite();
  expect(() => later.save({ ...later.current, dashboards: [] })).toThrow(/unreadable dashboards or cards/);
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
  expect(JSON.parse(read())).toMatchObject({ theme: 'dark', dashboards: base.dashboards, savedSelections: [previous, added] });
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

it('writes an atomic legacy upgrade only on save and reads fresh data for export', () => {
  const { set, read } = storage();
  const { dashboards, dashboardNavigation: _navigation, ...settings } = createDefaultWorkspace();
  const legacy = { ...settings, extra: 1, version: 4, savedCharts: dashboards[0].charts };
  const json = JSON.stringify(legacy);
  set(json);
  expect(workspaceWrite().exportConfig()).toMatchObject({ version: 5, dashboards, extra: 1 });
  expect(read()).toBe(json);
  const staleWrite = workspaceWrite();
  const current = restoreWorkspace(legacy);
  const board = createDashboard('Studio');
  const next = { ...current, ...preferencePatch({ dashboard: { type: 'create', board } }, current, current) };
  staleWrite.save(next);
  const newer = workspaceWrite().exportConfig();
  expect(newer.dashboards).toEqual([...dashboards, board]);
  expect(newer).not.toHaveProperty('savedCharts');
  expect(JSON.parse(read())).not.toHaveProperty('savedCharts');
  expect(parseWorkspaceImport(JSON.stringify(newer), createDefaultWorkspace()).dashboards).toEqual(newer.dashboards);
});

it('protects future and unreadable legacy workspaces from replacement', () => {
  const { set, read } = storage();
  for (const invalid of [6, 5.5, '5', null, -1]) {
    const original = JSON.stringify({ ...createDefaultWorkspace(), version: invalid });
    set(original);
    expect(() => workspaceWrite()).toThrow(/version/);
    expect(read()).toBe(original);
  }
  const original = JSON.stringify({ version: 4, savedCharts: [null] });
  set(original);
  const write = workspaceWrite();
  expect(() => write.save({ ...write.current, theme: 'dark' })).toThrow(/unreadable/);
  expect(read()).toBe(original);
});

it('merges dashboard navigation actions against latest pages and keeps Home visible', () => {
  let workspace = createDefaultWorkspace();
  const apply = (action: DashboardAction, base = workspace) => {
    workspace = { ...workspace, ...preferencePatch({ dashboard: action }, base, restoreWorkspace(workspace)) };
  };
  const base = workspace;
  const board = createDashboard('Trip');
  apply({ type: 'create', board });
  // A relative move from a stale tab must preserve a newly added page.
  apply({ type: 'move', boardId: 'travel', relativeTo: 'overview', position: 'before' }, base);
  expect(workspace.dashboardNavigation.order).toEqual(['travel', 'overview', 'gear', 'culling', 'develop', 'custom', board.id]);
  apply({ type: 'home', boardId: board.id });
  apply({ type: 'visibility', boardId: board.id, hidden: true });
  expect(workspace.dashboardNavigation.home).toBe('travel');
  expect(() => apply({ type: 'home', boardId: board.id })).toThrow(/visible/);
  for (const id of workspace.dashboardNavigation.order.filter(id => id !== 'travel')) {
    apply({ type: 'visibility', boardId: id, hidden: true });
  }
  expect(() => apply({ type: 'visibility', boardId: 'travel', hidden: true })).toThrow(/at least one/);
  apply({ type: 'reset-navigation' });
  expect(workspace.dashboardNavigation).toEqual({
    order: ['overview', 'gear', 'travel', 'culling', 'develop', 'custom', board.id], hidden: [], home: 'overview',
  });
});

it('keeps layout and analysis when duplicating and moving cards and makes Undo local to the removed card', () => {
  let workspace = createDefaultWorkspace();
  const apply = (action: DashboardAction) => {
    workspace = { ...workspace, ...preferencePatch({ dashboard: action }, workspace, restoreWorkspace(workspace)) };
  };
  const [source] = workspace.dashboards;
  const [first, second] = source.charts;
  first.row = 2;
  first.config.viewSwitch = { active: 0, labels: ['A', 'B'], alternates: [second.config] };
  const duplicate = createDashboard('Studio');
  apply({ type: 'duplicate', boardId: source.id, newId: duplicate.id, name: duplicate.name });
  const [duplicateFirst, duplicateSecond] = workspace.dashboards[1].charts;
  expect(duplicateFirst).toEqual({ ...first, id: duplicateFirst.id });
  expect(duplicateFirst.id).not.toBe(first.id);
  expect(duplicateSecond.id).not.toBe(second.id);
  apply({ type: 'transfer-card', boardId: source.id, targetId: first.id, destinationId: duplicate.id });
  const moved = workspace.dashboards[1].charts.at(-1)!;
  expect(moved).toEqual({ ...first, row: undefined });
  expect(workspace.dashboards[0].charts).toEqual([second]);
  apply({ type: 'transfer-card', boardId: duplicate.id, targetId: moved.id, destinationId: duplicate.id, copyId: 'copy' });
  const copy = workspace.dashboards[1].charts.at(-1)!;
  expect(copy).toEqual({ ...moved, id: 'copy' });
  apply({ type: 'remove-card', boardId: duplicate.id, targetId: moved.id, expected: moved });
  const added = { ...copy, id: 'more-recent' };
  apply({ type: 'add-card', boardId: duplicate.id, card: added });
  apply({ type: 'restore-card', boardId: duplicate.id, card: moved, beforeId: copy.id });
  expect(workspace.dashboards[1].charts.map(card => card.id))
    .toEqual([duplicateFirst.id, duplicateSecond.id, moved.id, copy.id, added.id]);
  expect(() => apply({ type: 'restore-card', boardId: source.id, card: moved })).toThrow(/already exists/);
});

it('protects the original Explorer draft, manager confirmation and draft destination after storage refresh', () => {
  const initial = createDefaultWorkspace();
  const priorBoard = initial.dashboards[0];
  const original = priorBoard.charts[0];
  const remote = restoreWorkspace(initial);
  remote.dashboards[0].charts[0].title = 'Changed elsewhere';
  expect(() => preferencePatch({
    dashboard: { type: 'edit-cards', targetId: original.id, boardId: priorBoard.id, expected: original, update: () => [] },
  }, remote, remote)).toThrow(/another tab/);
  expect(() => preferencePatch({
    dashboard: { type: 'delete', boardId: priorBoard.id, expected: priorBoard },
  }, remote, remote)).toThrow(/another tab/);
  const afterDelete = { ...remote, dashboards: [] };
  expect(() => preferencePatch({
    dashboard: { type: 'add-card', boardId: priorBoard.id, card: { ...original, id: 'draft' } },
  }, initial, afterDelete)).toThrow(/no longer available/);
  expect(() => preferencePatch({
    dashboard: { type: 'create', board: createDashboard(' custom board ') },
  }, initial, remote)).toThrow(/already uses/);
});

it('normalizes explicit action receipts before comparing them to the saved board', () => {
  const base = createDefaultWorkspace();
  const board = createDashboard('Studio', 'camera', [
    { ...base.dashboards[0].charts[0], id: 'chart-1', height: undefined, row: 2 },
  ]);
  const next = { ...base, ...preferencePatch({ dashboard: { type: 'create', board } }, base, base) };
  const stored = restoreWorkspace(JSON.parse(JSON.stringify(next)));
  const [card] = board.charts;
  const edit = preferencePatch({
    dashboard: { type: 'edit-cards', boardId: board.id, targetId: card.id, expected: card,
      update: cards => cards.map(item => ({ ...item, title: 'Changed' })) },
  }, next, stored);
  expect(edit.dashboards?.[1].charts[0].title).toBe('Changed');
  expect(preferencePatch({
    dashboard: { type: 'remove-card', boardId: board.id, targetId: card.id, expected: card },
  }, next, stored).dashboards?.[1].charts).toEqual([]);
  expect(preferencePatch({
    dashboard: { type: 'delete', boardId: board.id, expected: board },
  }, next, stored).dashboards).toEqual([stored.dashboards[0]]);
});
