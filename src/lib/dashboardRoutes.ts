import type { Dashboard, DashboardNavigation as NavigationPreferences } from '../types/photo';
import { BUILT_IN_DASHBOARD_IDS, isNamedDashboardId } from './dashboards';
import { TAB_TITLES, type ActiveTab } from './urlState';

export interface DashboardPage {
  id: ActiveTab;
  title: string;
  label: string;
  icon: string;
  board?: Dashboard;
}

const builtInPages = {
  overview: { label: 'Overview', icon: 'layout-dashboard' },
  gear: { label: 'Gear', icon: 'camera' },
  travel: { label: 'Travel', icon: 'globe' },
  culling: { label: 'Culling', icon: 'tags' },
  develop: { label: 'Develop', icon: 'wand-2' },
};

export function dashboardPages(dashboards: readonly Dashboard[], preferences: NavigationPreferences) {
  const pages = new Map<string, DashboardPage>();
  for (const id of BUILT_IN_DASHBOARD_IDS) {
    pages.set(id, { id, title: TAB_TITLES[id], ...builtInPages[id] });
  }
  for (const board of dashboards) {
    if (board.id !== 'custom' && !isNamedDashboardId(board.id)) continue;
    pages.set(board.id, { id: board.id, title: board.name, label: board.name, icon: board.icon, board });
  }
  return preferences.order.flatMap(id => pages.get(id) ?? []);
}

export function dashboardTitle(tab: ActiveTab, dashboards: readonly Dashboard[]): string {
  const board = dashboards.find(item => item.id === tab);
  if (board) return board.name;
  return isNamedDashboardId(tab) ? 'Dashboard' : TAB_TITLES[tab];
}
