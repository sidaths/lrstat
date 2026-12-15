import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createDefaultCleanupRules } from '../../lib/defaultCleanupRules';
import { DEFAULT_EXPLORER_CONFIG } from '../../lib/explorerOptions';
import { createDefaultFilters } from '../../lib/sqlQueryBuilder';
import { CleanupManagerView } from '../CleanupManagerView';
import { ExplorerView } from '../ExplorerView';
import { CullingDashboard } from '../dashboards/CullingDashboard';
import { DevelopDashboard } from '../dashboards/DevelopDashboard';
import { OverviewDashboard } from '../dashboards/OverviewDashboard';

const shared = {
  theme: 'light' as const,
  filters: createDefaultFilters(),
  onCrossFilter: () => {},
  onOpenInExplorer: () => {},
};

it('restores each Culling measurement independently', () => {
  const html = renderToStaticMarkup(createElement(CullingDashboard, {
    ...shared, cameraRate: 'rated_3_plus_rate', lensRate: 'pick_rate',
    onChangeCameraRate: () => {}, onChangeLensRate: () => {},
  }));
  expect(html).toContain('Rated 3★ or Higher by Camera Model');
  expect(html).toContain('Pick Rate by Lens');
});

it('shows the requested chart modes on first render', () => {
  const overview = renderToStaticMarkup(createElement(OverviewDashboard, {
    ...shared, yearCameraMode: 'stacked_bar_100', onChangeYearCameraMode: () => {},
  }));
  const develop = renderToStaticMarkup(createElement(DevelopDashboard, {
    ...shared, timelineMode: 'stacked_bar', onChangeTimelineMode: () => {},
  }));
  expect(overview).toMatch(/aria-pressed="true">100%<\/button>/);
  expect(develop).toMatch(/aria-pressed="true">Stacked Bar<\/button>/);
});

it('opens the requested Cleanup field without editing any rules', () => {
  const html = renderToStaticMarkup(createElement(CleanupManagerView, {
    rules: createDefaultCleanupRules(),
    lensReview: { snapshotId: '', defaultName: '', profiles: [], onChange: async () => {} },
    field: 'country', onChangeField: () => {}, onChangeRules: async () => {},
  }));
  expect(html).toContain('Search country...');
  expect(html).not.toContain('Search camera model...');
});

it('restores the Explorer percentile for both its label and range input', () => {
  const html = renderToStaticMarkup(createElement(ExplorerView, {
    ...shared, onChangeConfig: () => {}, onSaveChart: () => {},
    config: { ...DEFAULT_EXPLORER_CONFIG, topMode: 'percentile', topPercentile: 85 },
  }));
  expect(html).toContain('Top Percentile (85%, max 50)');
  expect(html).toMatch(/id="exp-topn"[^>]*value="85"/);
});

it.each([['none', 1], ['camera', 2], ['camera', 10]] as const)(
  'shows %s breakdown and restored limit %i with its actual slider range',
  (breakdownDim, topN) => {
    const html = renderToStaticMarkup(createElement(ExplorerView, {
      ...shared, onChangeConfig: () => {}, onSaveChart: () => {},
      config: {
        ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'lens', breakdownDim, topN,
      },
    }));
    expect(html).toContain(`min="${Math.min(3, topN)}" max="50" value="${topN}"`);
  }
);
