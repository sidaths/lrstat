import * as echarts from 'echarts/core';
import {
  BarChart,
  HeatmapChart,
  LineChart,
  MapChart,
  PieChart,
  ScatterChart,
  TreemapChart,
} from 'echarts/charts';
import {
  AxisPointerComponent,
  DataZoomSliderComponent,
  GeoComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapContinuousComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  HeatmapChart,
  TreemapChart,
  MapChart,
  GridComponent,
  TooltipComponent,
  AxisPointerComponent,
  DataZoomSliderComponent,
  LegendComponent,
  MarkLineComponent,
  VisualMapContinuousComponent,
  GeoComponent,
  CanvasRenderer,
]);

export { echarts };
export type { ECharts } from 'echarts/core';
export type {
  EChartsOption,
  SeriesOption,
  XAXisComponentOption,
  YAXisComponentOption,
} from 'echarts';
