import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createEmptyFilterOptions } from '../../lib/duckdbEngine';
import { createDefaultFilters } from '../../lib/sqlQueryBuilder';
import type { MediaFilter } from '../../types/photo';
import { GlobalFilterBar } from '../GlobalFilterBar';

function render(media: MediaFilter, count: number, includeSuspectedClockResets = false) {
  return renderToStaticMarkup(createElement(GlobalFilterBar, {
    revision: 1,
    countsStatus: 'ready',
    filters: { ...createDefaultFilters(), media, includeSuspectedClockResets },
    options: { ...createEmptyFilterOptions(), suspectedClockResetCount: count },
    onChange: () => {},
    onOpenSelectionDialog: () => {},
  }));
}

it('shows the affected count and the exact timestamp alongside the opt-in', () => {
  const excluded = render('videos', 404);
  expect(excluded).toContain('Include videos with possible clock resets');
  expect(excluded).toContain('1 Jan 1970');
  expect(excluded).toContain('00:00');
  expect(excluded).toContain('404 excluded');
  expect(excluded).not.toContain('checked=""');
  const included = render('all', 1, true);
  expect(included).toContain('1 included');
  expect(included).toContain('checked=""');
});

it('hides irrelevant warnings but lets users undo inclusion after narrowing the view', () => {
  expect(render('photos', 3)).not.toContain('clock resets');
  expect(render('all', 0)).not.toContain('clock resets');
  expect(render('videos', 0, true)).toContain('clock resets');
});
