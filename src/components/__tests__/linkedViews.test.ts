import { createLensReviewState } from '../../lib/lensReviewState';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { buildCleanupNeeds } from '../../lib/cleanupNeeds';
import { createDefaultCleanupRules } from '../../lib/defaultCleanupRules';
import { createEmptyFilterOptions } from '../../lib/duckdbEngine';
import { DEFAULT_EXPLORER_CONFIG } from '../../lib/explorerOptions';
import { createDefaultFilters } from '../../lib/sqlQueryBuilder';
import { CleanupManagerView } from '../CleanupManagerView';
import { ExplorerView } from '../ExplorerView';
import { GlobalFilterBar } from '../GlobalFilterBar';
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
    onChangeCameraRate: () => {}, onChangeLensRate: () => {}, onChangeExcludeUnrated: () => {},
    cameraRateMinimum: 50, lensRateMinimum: 30, onChangeCameraRateMinimum: () => {}, onChangeLensRateMinimum: () => {},
  }));
  expect(html).toContain('Rated 3★ or Higher by Camera Model');
  expect(html).toContain('Pick Rate by Lens');
  expect(html).toContain('aria-label="Camera Model threshold, 50+"');
  expect(html).toContain('aria-label="Lens threshold, 30+"');
  expect(html).toContain('aria-hidden="false">Min: 30+</span>');
});

it('shows the requested chart modes on first render', () => {
  const overview = renderToStaticMarkup(createElement(OverviewDashboard, {
    ...shared, yearCameraMode: 'stacked_bar_100', onChangeYearCameraMode: () => {},
    onChangeExcludeUnrated: () => {},
    onOpenCatalogInfo: () => {}, tabHref: tab => '#/' + tab,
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
    needs: buildCleanupNeeds([], [], [{ raw: 'Atlantis', name: 'Atlantis' }]),
    selectionFilters: { active: createDefaultFilters(), saved: [] },
    lensReview: {
      snapshotId: '', defaultName: '', itemCount: 0, profiles: [], specifications: [],
      state: createLensReviewState(), updateState: () => {},
      onChange: async () => {}, onChangeSpecs: async () => {},
    },
    cleanupReceipt: undefined, reverseCleanupEdit: async () => {},
    field: 'country', onChangeField: () => {}, onChangeRules: async () => {}, checkFilterMatches: async () => [],
  }));
  expect(html).toContain('aria-label="Search countries"');
  expect(html).toContain('Needs review (1)');
  expect(html.match(/class="cleanup-badge" aria-hidden="true">1<\/span>/g)).toHaveLength(2);
  expect(html).not.toContain('aria-label="Search cameras"');
});

const explorerProps = {
  ...shared, revision: 0, edited: false, onLoadPreset: () => {},
  onChangeConfig: () => {}, onSaveChart: async () => undefined, onOpenDashboard: () => {}, onCreateDashboard: () => {},
  onUpdateCard: async () => true, dashboards: [],
};

it('restores the Explorer percentile for both its label and range input', () => {
  const html = renderToStaticMarkup(createElement(ExplorerView, {
    ...explorerProps,
    config: { ...DEFAULT_EXPLORER_CONFIG, topMode: 'percentile', topPercentile: 85 },
  }));
  expect(html).toContain('aria-label="Series coverage"');
  expect(html).toContain('aria-valuetext="85% coverage"');
  expect(html).toContain('up to 50 series');
  expect(html).toMatch(/id="exp-topn"[^>]*value="85"/);
});

it.each([['none', 1], ['camera', 2], ['camera', 10]] as const)(
  'shows %s breakdown and restored limit %i with its actual slider range',
  (breakdownDim, topN) => {
    const html = renderToStaticMarkup(createElement(ExplorerView, {
      ...explorerProps,
      config: {
        ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'lens', breakdownDim, topN,
      },
    }));
    expect(html).toContain(`min="${breakdownDim === 'none' ? 1 : 2}" max="50" value="${topN}"`);
  }
);

it('renders separate primary category and breakdown limit controls when applicable', () => {
  const dualCount = renderToStaticMarkup(createElement(ExplorerView, {
    ...explorerProps,
    config: {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'stacked_hbar', xDim: 'camera',
      breakdownDim: 'lens', xTopN: 15, topN: 50,
    },
  }));
  expect(dualCount).toMatch(/id="exp-x-topn"[^>]*value="15"/);
  expect(dualCount).toMatch(/id="exp-topn"[^>]*value="50"/);
  expect(dualCount).toContain('aria-label="Category limit mode"');

  const dualPct = renderToStaticMarkup(createElement(ExplorerView, {
    ...explorerProps,
    config: {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'stacked_hbar', xDim: 'camera',
      breakdownDim: 'lens', xTopMode: 'percentile', xTopPercentile: 80, topN: 25,
    },
  }));
  expect(dualPct).toContain('aria-label="Category coverage"');
  expect(dualPct).toContain('aria-valuetext="80% coverage"');
  expect(dualPct).toContain('up to 50 categories');
  expect(dualPct).toMatch(/id="exp-x-topn"[^>]*value="80"/);
  expect(dualPct).toMatch(/id="exp-topn"[^>]*value="25"/);

  const allCategories = renderToStaticMarkup(createElement(ExplorerView, {
    ...explorerProps,
    config: {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'stacked_hbar', xDim: 'camera',
      breakdownDim: 'lens', topN: 10,
    },
  }));
  expect(allCategories).toMatch(/aria-label="Category limit mode"><button[^>]+aria-pressed="true">All<\/button>/);
  expect(allCategories).not.toContain('id="exp-x-topn"');
  expect(allCategories).toMatch(/id="exp-topn"[^>]*value="10"/);

  const fixedX = renderToStaticMarkup(createElement(ExplorerView, {
    ...explorerProps,
    config: {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'stacked_bar', xDim: 'year_month',
      breakdownDim: 'camera', topN: 10,
    },
  }));
  expect(fixedX).not.toContain('aria-label="Category limit mode"');
  expect(fixedX).not.toContain('id="exp-x-topn"');

  const singleYear = renderToStaticMarkup(createElement(ExplorerView, {
    ...explorerProps,
    config: {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'year', breakdownDim: 'none', topN: 2,
    },
  }));
  expect(singleYear).toMatch(/aria-label="Category limit mode"><button[^>]+aria-pressed="true">All<\/button>/);
  expect(singleYear).not.toContain('aria-label="Series limit mode"');
  expect(singleYear).not.toContain('type="range"');
});

it('renders the Lens Specs dropdown before Lenses and displays its selected summary', () => {
  const html = renderToStaticMarkup(createElement(GlobalFilterBar, {
    revision: 1,
    countsStatus: 'ready',
    filters: { ...createDefaultFilters(), lensTypes: ['Prime'] },
    options: createEmptyFilterOptions(),
    onChange: () => {},
    onOpenSelectionDialog: () => {},
  }));
  const lensSpecsIdx = html.indexOf('data-filter-id="lens-specs"');
  const lensesIdx = html.indexOf('data-filter-id="lens"');
  expect(lensSpecsIdx).toBeGreaterThan(-1);
  expect(lensesIdx).toBeGreaterThan(-1);
  expect(lensSpecsIdx).toBeLessThan(lensesIdx);
  expect(html).toContain('aria-label="Lens Specs: Prime"');
  expect(html).toContain('>Prime<');
});

it('keeps both edit criteria and distinguishes pending counts from an empty catalog', () => {
  const filters = { ...createDefaultFilters(), editStatus: 'unedited' as const, editFeatures: ['bw' as const], onlyBw: true };
  const render = (countsStatus: 'pending' | 'failed' | 'ready') => renderToStaticMarkup(createElement(GlobalFilterBar, {
    revision: 1,
    filters, countsStatus, options: createEmptyFilterOptions(), onChange: () => {},
    onOpenSelectionDialog: () => {},
  }));
  expect(render('pending')).toContain('Updating…');
  expect(render('failed')).toContain('Count unavailable');
  const empty = render('ready');
  expect(empty).toContain('1 active filter');
  expect(empty).toContain('Not edited · B&amp;W');
  expect(empty).toContain(
    '<strong>0</strong><span class="filter-summary-eligible"> of 0</span>' +
    '<span class="filter-summary-unit"> photos</span>'
  );
  expect(empty).not.toContain('NaN%');
});
