import type { Dashboard, WorkspaceConfig } from '../../../types/photo';
import { createDashboardNavigation } from '../../dashboards';
import { createDefaultWorkspace } from '../../workspaceStore';

// A workspace saved when the app supplied a Custom Board and two starter cards.
export function workspaceWithLegacyDashboard(): WorkspaceConfig {
  const createdAt = '1970-01-01T00:00:00.000Z';
  const board: Dashboard = {
    id: 'custom', name: 'Custom Board', icon: 'layout-grid',
    charts: [
      {
        id: 'preset-cam-year', title: 'Shots per Year by Camera Model', width: 'full', height: 'half', createdAt,
        config: {
          chartType: 'stacked_bar', xDim: 'year', yDim: 'month', breakdownDim: 'camera',
          metric: 'count', topN: 8, sortOrder: 'dim_asc', hideUnknown: true,
        },
      },
      {
        id: 'preset-focal-buckets', title: 'Focal Length (35mm) Distribution', width: 'half', height: 'half', createdAt,
        config: {
          chartType: 'bar', xDim: 'focal_length_35mm_bucket', yDim: 'aperture_bucket', breakdownDim: 'none',
          metric: 'count', topN: 12, sortOrder: 'dim_asc', hideUnknown: true,
        },
      },
    ],
  };
  const dashboards = [board];
  return { ...createDefaultWorkspace(), dashboards, dashboardNavigation: createDashboardNavigation(dashboards) };
}
