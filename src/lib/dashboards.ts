import type { Dashboard, DashboardNavigation, SavedChart, WorkspaceConfig } from '../types/photo';
import { selectChartView } from './chartViews';

export const BUILT_IN_DASHBOARD_IDS = ['overview', 'gear', 'travel', 'culling', 'develop'] as const;
export const BUILT_IN_DASHBOARDS = {
  overview: { label: 'Overview', title: 'Overview', icon: 'layout-dashboard' },
  gear: { label: 'Gear', title: 'Gear & Optics', icon: 'camera' },
  travel: { label: 'Travel', title: 'Travel & Map', icon: 'globe' },
  culling: { label: 'Culling', title: 'Culling & Tags', icon: 'tags' },
  develop: { label: 'Develop', title: 'Develop & AI', icon: 'wand-2' },
} as const;
export const DASHBOARD_UTILITY_TITLES = { explorer: 'Chart Explorer', cleanup: 'Cleanup Rules' } as const;
export const DASHBOARD_MANAGER_TITLE = 'Dashboards';

export function isBuiltInDashboardName(name: string) {
  const key = name.trim().toLowerCase();
  return Object.values(BUILT_IN_DASHBOARDS).some(page =>
    key === page.label.toLowerCase() || key === page.title.toLowerCase());
}

export function isDashboardUtilityName(name: string) {
  const key = name.trim().toLowerCase();
  return [DASHBOARD_MANAGER_TITLE, ...Object.values(DASHBOARD_UTILITY_TITLES)]
    .some(title => title.toLowerCase() === key);
}

export const CUSTOM_DASHBOARD_ID = 'custom';
export const DEFAULT_DASHBOARD_ICON = 'chart-no-axes-combined';
export const DASHBOARD_NAME_LENGTH = 80;

export function isNamedDashboardId(value: unknown): value is `board-${string}` {
  return typeof value === 'string' && /^board-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function isDashboardName(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0 &&
    value.length <= DASHBOARD_NAME_LENGTH && !/[\p{Cc}\p{Cs}]/u.test(value);
}

export function copiedDashboardName(name: string, existingNames: Iterable<string>) {
  const names = new Set(Array.from(existingNames, title => title.toLowerCase()));
  let index = 1;
  let title: string;
  do {
    const suffix = index === 1 ? ' copy' : ` copy ${index}`;
    const prefix = name.slice(0, DASHBOARD_NAME_LENGTH - suffix.length);
    title = prefix.replace(/\p{Cs}$/u, '').trimEnd() + suffix;
    index++;
  } while (names.has(title.toLowerCase()));
  return title;
}

export function isDashboardIcon(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function createDashboardId(): `board-${string}` {
  return `board-${randomId()}`;
}

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function createDashboard(name: string, icon = DEFAULT_DASHBOARD_ICON, charts: SavedChart[] = []): Dashboard {
  return { id: createDashboardId(), name: name.trim(), icon, charts };
}

export function dashboardIds(dashboards: readonly Dashboard[]): string[] {
  return [...BUILT_IN_DASHBOARD_IDS, ...dashboards.map(board => board.id)];
}

export function createDashboardNavigation(dashboards: readonly Dashboard[]): DashboardNavigation {
  return { order: dashboardIds(dashboards), hidden: [], home: 'overview' };
}

// Keep known positions, append new pages, and ensure there is a reachable home.
export function reconcileDashboardNavigation(
  navigation: DashboardNavigation, dashboards: readonly Dashboard[],
): DashboardNavigation {
  const ids = dashboardIds(dashboards);
  const order = [...new Set([...navigation.order.filter(id => ids.includes(id)), ...ids])];
  const hidden = [...new Set(navigation.hidden.filter(id => ids.includes(id)))];
  if (order.every(id => hidden.includes(id))) hidden.splice(hidden.indexOf(order[0]), 1);
  const visible = order.filter(id => !hidden.includes(id));
  return { order, hidden, home: visible.includes(navigation.home) ? navigation.home : visible[0] };
}

export type DashboardAction =
  | { type: 'create'; board: Dashboard }
  | { type: 'edit'; boardId: string; name: string; icon: string; expected?: Pick<Dashboard, 'name' | 'icon'> }
  | { type: 'duplicate'; boardId: string; newId: string; name: string }
  | { type: 'delete'; boardId: string; expected?: Dashboard }
  | { type: 'move'; boardId: string; relativeTo: string; position: 'before' | 'after' }
  | { type: 'visibility'; boardId: string; hidden: boolean }
  | { type: 'home'; boardId: string }
  | { type: 'reset-navigation' }
  | { type: 'add-card'; boardId: string; card: SavedChart }
  | { type: 'edit-cards'; boardId: string; update: (cards: SavedChart[]) => SavedChart[]; targetId: string; expected?: SavedChart }
  | { type: 'remove-card'; boardId: string; targetId: string; expected?: SavedChart }
  | { type: 'restore-card'; boardId: string; card: SavedChart; beforeId?: string; followingIds?: string[] }
  | { type: 'transfer-card'; boardId: string; targetId: string; destinationId: string; copyId?: string };

export type DashboardPreferences = Pick<WorkspaceConfig, 'dashboards' | 'dashboardNavigation'>;

export const DASHBOARD_CHANGED = 'This dashboard changed in another tab. Review the latest version before retrying.';

function requireSameValue(expected: unknown, actual: unknown) {
  function ordered(_key: string, value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  }
  if (JSON.stringify(expected, ordered) !== JSON.stringify(actual, ordered)) throw new Error(DASHBOARD_CHANGED);
}

function findBoard(dashboards: Dashboard[], id: string): Dashboard {
  const board = dashboards.find(candidate => candidate.id === id);
  if (!board) throw new Error('This dashboard is no longer available. Choose an existing dashboard.');
  return board;
}

function cardContent(card: SavedChart | undefined) {
  return card && [card.id, card.createdAt, card.title, card.fixedFilterKey, selectChartView(card.config, 0)];
}

function findCard(board: Dashboard, id: string, expected?: SavedChart): SavedChart {
  const card = board.charts.find(item => item.id === id);
  if (!card) throw new Error('This chart is no longer on this dashboard.');
  requireSameValue(cardContent(expected), cardContent(card));
  return card;
}

function checkNewCards(boards: Dashboard[], newCards: SavedChart[]) {
  const ids = new Set(boards.flatMap(board => board.charts.map(card => card.id)));
  for (const card of newCards) {
    if (!card.id || ids.has(card.id)) throw new Error('This chart already exists in the workspace.');
    ids.add(card.id);
  }
}

export function dashboardNameError(name: string, dashboards: readonly Dashboard[], ownId?: string): string | undefined {
  const trimmed = name.trim();
  if (!isDashboardName(trimmed)) return `Enter a dashboard name of 1 to ${DASHBOARD_NAME_LENGTH} characters.`;
  if (dashboards.find(board => board.id === ownId)?.name === trimmed) return undefined;
  if (isBuiltInDashboardName(trimmed)) return 'A built-in dashboard uses this name.';
  if (isDashboardUtilityName(trimmed)) return 'An app view uses this name.';
  if (dashboards.some(board => board.id !== ownId && board.name.toLowerCase() === trimmed.toLowerCase())) {
    return 'A dashboard with this name already exists.';
  }
}

function checkName(name: string, dashboards: Dashboard[], ownId?: string): string {
  const error = dashboardNameError(name, dashboards, ownId);
  if (error) throw new Error(error);
  return name.trim();
}

export function applyDashboardAction(
  action: DashboardAction, base: DashboardPreferences, current: DashboardPreferences,
): Partial<DashboardPreferences> {
  const { dashboards, dashboardNavigation } = current;
  const saveBoards = (boards: Dashboard[]) => ({
    dashboards: boards,
    dashboardNavigation: reconcileDashboardNavigation(dashboardNavigation, boards),
  });
  const addBoard = (board: Dashboard) => {
    if (!isNamedDashboardId(board.id) || dashboards.some(candidate => candidate.id === board.id)) {
      throw new Error('This dashboard ID is already in use or invalid.');
    }
    if (!isDashboardIcon(board.icon)) throw new Error('Choose a valid dashboard icon.');
    checkNewCards(dashboards, board.charts);
    return saveBoards([...dashboards, { ...board, name: checkName(board.name, dashboards) }]);
  };
  const replaceBoard = (board: Dashboard) => ({
    dashboards: dashboards.map(candidate => candidate.id === board.id ? board : candidate),
  });

  switch (action.type) {
    case 'create':
      return addBoard(action.board);
    case 'reset-navigation':
      requireSameValue(base.dashboardNavigation, dashboardNavigation);
      return { dashboardNavigation: createDashboardNavigation(dashboards) };
    case 'move': {
      const { order } = dashboardNavigation;
      if (action.boardId === action.relativeTo) return {};
      if (!order.includes(action.boardId) || !order.includes(action.relativeTo)) throw new Error(DASHBOARD_CHANGED);
      const next = order.filter(id => id !== action.boardId);
      const index = next.indexOf(action.relativeTo) + (action.position === 'after' ? 1 : 0);
      next.splice(index, 0, action.boardId);
      return { dashboardNavigation: { ...dashboardNavigation, order: next } };
    }
    case 'visibility': {
      const { order, hidden } = dashboardNavigation;
      if (!order.includes(action.boardId)) throw new Error(DASHBOARD_CHANGED);
      if (hidden.includes(action.boardId) === action.hidden) return {};
      if (action.hidden && hidden.length === order.length - 1) throw new Error('Keep at least one dashboard visible.');
      const next = action.hidden ? [...hidden, action.boardId] : hidden.filter(id => id !== action.boardId);
      return { dashboardNavigation: reconcileDashboardNavigation({ ...dashboardNavigation, hidden: next }, dashboards) };
    }
    case 'home':
      if (!dashboardNavigation.order.includes(action.boardId) || dashboardNavigation.hidden.includes(action.boardId)) {
        throw new Error('Choose a visible dashboard as Home.');
      }
      return { dashboardNavigation: { ...dashboardNavigation, home: action.boardId } };
  }

  const board = findBoard(dashboards, action.boardId);
  const expected = base.dashboards.find(candidate => candidate.id === board.id);
  const expectedCard = (id: string) => expected?.charts.find(card => card.id === id);
  switch (action.type) {
    case 'edit': {
      const previous = action.expected ?? expected;
      requireSameValue([previous?.name, previous?.icon], [board.name, board.icon]);
      if (!isDashboardIcon(action.icon)) throw new Error('Choose a valid dashboard icon.');
      return replaceBoard({ ...board, name: checkName(action.name, dashboards, board.id), icon: action.icon });
    }
    case 'duplicate':
      return addBoard({
        ...board, id: action.newId, name: action.name,
        charts: board.charts.map((card, index) => ({ ...card, id: `chart-${action.newId}-${index + 1}` })),
      });
    case 'delete':
      requireSameValue(action.expected ?? expected, board);
      return saveBoards(dashboards.filter(candidate => candidate.id !== board.id));
    case 'add-card':
      checkNewCards(dashboards, [action.card]);
      return replaceBoard({ ...board, charts: [...board.charts, action.card] });
    case 'edit-cards': {
      findCard(board, action.targetId, action.expected ?? expectedCard(action.targetId));
      return replaceBoard({ ...board, charts: action.update(board.charts) });
    }
    case 'remove-card': {
      const previous = action.expected ?? expectedCard(action.targetId);
      const card = findCard(board, action.targetId, previous);
      requireSameValue(previous, card);
      return replaceBoard({ ...board, charts: board.charts.filter(card => card.id !== action.targetId) });
    }
    case 'restore-card': {
      checkNewCards(dashboards, [action.card]);
      const charts = [...board.charts];
      const anchor = action.followingIds?.find(id => charts.some(card => card.id === id)) ?? action.beforeId;
      const before = charts.findIndex(card => card.id === anchor);
      charts.splice(before < 0 ? charts.length : before, 0, action.card);
      return replaceBoard({ ...board, charts });
    }
    case 'transfer-card': {
      const card = findCard(board, action.targetId, expectedCard(action.targetId));
      const destination = findBoard(dashboards, action.destinationId);
      if (destination === board && !action.copyId) return {};
      const { row: _row, ...moved } = card;
      const incoming = action.copyId ? { ...moved, id: action.copyId } : moved;
      if (action.copyId) checkNewCards(dashboards, [incoming]);
      return {
        dashboards: dashboards.map(candidate => {
          if (candidate === destination) return { ...candidate, charts: [...candidate.charts, incoming] };
          if (candidate === board && !action.copyId) {
            return { ...candidate, charts: candidate.charts.filter(item => item.id !== card.id) };
          }
          return candidate;
        }),
      };
    }
  }
}
