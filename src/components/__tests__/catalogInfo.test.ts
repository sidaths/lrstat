import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CatalogInfoDialog } from '../CatalogInfoDialog';

it('shows the catalog scan rate to the nearest whole item per second', () => {
  const html = renderToStaticMarkup(createElement(CatalogInfoDialog, {
    open: true,
    onClose: () => {},
    metadata: {
      sourceFileName: 'Example.lrcat', ingestedAt: '2026-12-23T10:51:00Z',
      scanDurationMs: 1000, totalRows: 11989, photoCount: 11900, videoCount: 89,
      withGpsCount: 0, withoutGpsCount: 11989, parquetBytes: 300000,
    },
    onDownloadParquet: () => {},
    clearing: false,
    onClearSnapshot: () => {},
  }));
  expect(html).toContain(`>${(11989).toLocaleString()} items/s</dd>`);
});
