import { chartTooltipStyle, getThemeColors } from './chartOptions';
import type { ResolvedTheme } from '../types/photo';

// HTML overlays on charts drawn outside ECharts use the same theme and cursor gap.
export function applyChartTooltipStyle(element: HTMLElement, theme: ResolvedTheme) {
  const style = chartTooltipStyle(getThemeColors(theme));
  element.style.cssText = style.extraCssText;
  element.style.backgroundColor = style.backgroundColor;
  element.style.borderColor = style.borderColor;
  element.style.color = style.textStyle.color;
}

// Flip each axis independently near an edge.
export function tooltipOffset(pointer: number, size: number, available: number): number {
  const gap = 20;
  const offset = pointer + size + gap > available ? pointer - size - gap : pointer + gap;
  return Math.max(0, Math.round(offset));
}
