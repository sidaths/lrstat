import { expect, it, vi } from 'vitest';
import {
  VisualMapComponent, VisualMapContinuousComponent, VisualMapPiecewiseComponent,
} from 'echarts/components';
import { echarts } from '../echartsCore';

vi.mock('echarts/core', { spy: true });

it('registers the continuous colour scale without bundling piecewise legends', () => {
  const plugins = vi.mocked(echarts.use).mock.calls.flatMap(([plugins]) => plugins);
  expect(plugins).toContain(VisualMapContinuousComponent);
  expect(plugins).not.toContain(VisualMapPiecewiseComponent);
  expect(plugins).not.toContain(VisualMapComponent);
});
