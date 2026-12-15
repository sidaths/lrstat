import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CameraValue } from '../../lib/cameraPreview';
import { CameraNameSteps } from '../CameraNameSteps';

const base: CameraValue = {
  raw: 'Body', key: 'Body', mid: 'Body', name: 'Body', nameSource: 'recorded', databaseName: null,
  brandAliasId: null, brandPattern: null, brandPatternId: null, databaseBrand: null,
  cropKey: null, cropAliasId: null, cropPattern: null, cropPatternId: null, databaseCrop: null,
  count: 1, brand: 'Unknown', mount: 'Unknown', type: 'Unknown', crop: null, source: 'unmatched',
};

function statuses(input: Partial<CameraValue>) {
  const row = { ...base, ...input };
  const html = renderToStaticMarkup(createElement(CameraNameSteps, { row, open: () => {} }));
  return html.split('<li>').slice(1).map(step => step.match(/Changed|Overridden/)?.[0]);
}

it('leaves absent or identical names unmarked, including an alias that repeats the database name', () => {
  const clear = [undefined, undefined, undefined, undefined];
  expect(statuses({})).toEqual(clear);
  expect(statuses({ databaseName: 'Body', nameSource: 'database' })).toEqual(clear);
  expect(statuses({ raw: '  Body  ', nameSource: 'alias' })).toEqual(clear);
  for (const databaseName of [null, 'Body', 'Studio']) {
    expect(statuses({ databaseName, nameSource: 'alias', mid: 'Studio', name: 'Studio' }))
      .toEqual([undefined, 'Changed', undefined, undefined]);
  }
});

it('keeps an initial change that supplies the alias key distinct from a bypassed database name', () => {
  const changed = { databaseName: 'Brand Body', key: 'Kit', mid: 'Kit', name: 'Kit' };
  expect(statuses({ ...changed, nameSource: 'normalized' }))
    .toEqual(['Changed', undefined, 'Overridden', undefined]);
  expect(statuses({ ...changed, mid: 'Travel', name: 'TRAVEL', nameSource: 'alias' }))
    .toEqual(['Changed', 'Changed', 'Overridden', 'Changed']);
});
