import { expect, it } from 'vitest';
import { applyDashboardAction, createDashboard, type DashboardAction } from '../dashboards';
import { createTemplateCards, DASHBOARD_TEMPLATES } from '../dashboardTemplates';
import { createDefaultWorkspace, parseWorkspaceImport } from '../workspaceStore';
import type { WorkspaceConfig } from '../../types/photo';

function publish(workspace: WorkspaceConfig, action: DashboardAction): WorkspaceConfig {
  const next = { ...workspace, ...applyDashboardAction(action, workspace, workspace) };
  return parseWorkspaceImport(JSON.stringify(next), createDefaultWorkspace());
}

it.each(DASHBOARD_TEMPLATES)('restores and edits the $name starter dashboard', template => {
  const initial = createDefaultWorkspace();
  const board = createDashboard(template.name, template.icon, createTemplateCards(template));
  const copy = createDashboard(template.name + ' copy', template.icon, createTemplateCards(template));
  expect(board.charts.every((chart, index) => chart.id !== copy.charts[index].id)).toBe(true);
  expect(board.charts.map(chart => chart.config)).toEqual(copy.charts.map(chart => chart.config));
  expect(board.charts[0].config).not.toBe(copy.charts[0].config);

  const restored = publish(initial, { type: 'create', board });
  const current = restored.dashboards.find(dashboard => dashboard.id === board.id)!;
  expect(current.charts.map(card => card.id)).toEqual(board.charts.map(card => card.id));
  expect(current.charts.map(card => card.title)).toEqual(board.charts.map(card => card.title));

  const [first, second] = current.charts;
  const edited = publish(restored, {
    type: 'edit-cards', boardId: board.id, targetId: first.id, expected: first,
    update: cards => cards.map(card => card.id === first.id ? { ...card, title: 'My chart title' } : card),
  });
  const removed = publish(edited, { type: 'remove-card', boardId: board.id, targetId: second.id, expected: second });
  const latest = removed.dashboards.find(dashboard => dashboard.id === board.id)!;
  expect(latest.charts[0].title).toBe('My chart title');
  expect(latest.charts.some(card => card.id === second.id)).toBe(false);
  const deleted = publish(removed, { type: 'delete', boardId: board.id, expected: latest });
  expect(deleted.dashboards).toEqual(initial.dashboards);
});
