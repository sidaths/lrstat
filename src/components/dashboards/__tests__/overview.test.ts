import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createDefaultFilters } from '../../../lib/sqlQueryBuilder';
import type { MediaFilter } from '../../../types/photo';
import { OverviewDashboard } from '../OverviewDashboard';

function renderOverview(media: MediaFilter) {
  return renderToStaticMarkup(createElement(OverviewDashboard, {
    theme: 'light',
    yearCameraMode: 'stacked_bar',
    onChangeYearCameraMode: () => {},
    onChangeExcludeUnrated: () => {},
    filters: { ...createDefaultFilters(), media },
    metadata: {
      sourceFileName: 'example.lrcat', ingestedAt: '2026-01-01T00:00:00Z', parquetBytes: 123,
      totalRows: 10, photoCount: 8, videoCount: 2,
      withGpsCount: 7, withoutGpsCount: 3, lightroomLocationCount: 5, offlineGpsFilled: 2,
    },
    onOpenCatalogInfo: () => {},
    tabHref: tab => '#/' + tab,
    onCrossFilter: () => {},
    onOpenInExplorer: () => {},
  }));
}

describe('Overview population labels', () => {
  it('shows the source and access to catalog diagnostics while selection coverage loads', () => {
    const html = renderOverview('videos');
    expect(html).toContain('Data completeness');
    expect(html).toContain('example.lrcat');
    expect(html).toContain('Catalog Info');
    expect(html).toContain('Loading selection coverage');
  });

  it.each<[MediaFilter, string]>([
    ['photos', 'Total Shots'], ['videos', 'Total Videos'], ['all', 'Total Items'],
  ])('labels the headline count for %s and leaves unpublished KPIs pending', (media, label) => {
    const html = renderOverview(media);
    expect(html).toContain('aria-label="Catalog Summary KPIs" aria-busy="true"');
    const labels = [label, 'Shooting Days', 'Camera Models', 'Lenses', 'Countries', 'Picked', 'Edited %', 'Edit time'];
    expect([...html.matchAll(/class="kpi-label">([^<]+)<\/span><span class="kpi-value">—<\/span><span class="kpi-sub[^"]*">Loading…/g)]
      .map(match => match[1])).toEqual(labels);
    expect(html).not.toMatch(/0 readings|0 edited|No matching items/);
  });
});
