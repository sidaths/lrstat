import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { workspaceWithLegacyDashboard } from '../../lib/__tests__/fixtures/legacyWorkspace';
import { createDefaultFilters } from '../../lib/sqlQueryBuilder';
import { CullingDashboard } from '../dashboards/CullingDashboard';
import { GearDashboard } from '../dashboards/GearDashboard';
import { OverviewDashboard } from '../dashboards/OverviewDashboard';
import { ExplorerView } from '../ExplorerView';

const shared = { theme: 'light' as const, filters: createDefaultFilters(), onCrossFilter: () => {} };
const dashboardProps = { ...shared, onOpenInExplorer: () => {} };

it('describes camera counts and groups as models across the dashboards', () => {
  const overview = renderToStaticMarkup(createElement(OverviewDashboard, {
    ...dashboardProps, yearCameraMode: 'stacked_bar', onChangeYearCameraMode: () => {},
    onChangeExcludeUnrated: () => {},
    onOpenCatalogInfo: () => {}, tabHref: tab => '#/' + tab,
  }));
  expect(overview).toContain('class="kpi-label">Camera Models<');
  expect(overview).not.toContain('distinct bodies');
  expect(overview).toContain('Shots per Year by Camera Model');
  const gear = renderToStaticMarkup(createElement(GearDashboard, {
    ...dashboardProps,
    gear: { cameraMode: 'stacked_hbar', lensMode: 'stacked_hbar' },
    onGearChange: () => {},
  }));
  expect(gear).toContain('Top Camera Models');
  expect(gear).toContain('Photos by Camera Brand');
  const culling = renderToStaticMarkup(createElement(CullingDashboard, {
    ...dashboardProps, cameraRate: 'pick_rate', lensRate: 'pick_rate',
    onChangeCameraRate: () => {}, onChangeLensRate: () => {}, onChangeExcludeUnrated: () => {},
    onChangeCameraRateMinimum: () => {}, onChangeLensRateMinimum: () => {},
  }));
  expect(culling).toContain('by Camera Model');
});

it('names the same model dimension in a saved chart and Explorer', () => {
  const [board] = workspaceWithLegacyDashboard().dashboards;
  const chart = board.charts.find(card => card.config.breakdownDim === 'camera')!;
  expect(chart.title).toContain('by Camera Model');
  const html = renderToStaticMarkup(createElement(ExplorerView, {
    ...shared, revision: 0, config: chart.config, edited: false, onLoadPreset: () => {},
    onChangeConfig: () => {}, onSaveChart: async () => undefined, onOpenDashboard: () => {}, onCreateDashboard: () => {},
    onUpdateCard: async () => true, dashboards: [],
  }));
  expect(html).toContain('>Camera Model<');
});
