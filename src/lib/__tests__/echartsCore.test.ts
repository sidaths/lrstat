import { expect, it, vi } from 'vitest';
import {
  CalendarComponent, VisualMapComponent, VisualMapContinuousComponent, VisualMapPiecewiseComponent,
} from 'echarts/components';

vi.mock('echarts/core', { spy: true });

it('keeps calendar and piecewise scales out of the shared chart registrations', async () => {
  // Registration runs on import. Vitest clears spy history before each test.
  const { echarts } = await import('../echartsCore');
  const plugins = vi.mocked(echarts.use).mock.calls.flatMap(([plugins]) => plugins);
  expect(plugins).toContain(VisualMapContinuousComponent);
  expect(plugins).not.toContain(CalendarComponent);
  expect(plugins).not.toContain(VisualMapPiecewiseComponent);
  expect(plugins).not.toContain(VisualMapComponent);
});
