import { buildFullLegendExport } from '../lib/chartOptions';
import { echarts, type EChartsOption } from '../lib/echartsCore';

interface CalendarPng {
  title: string;
  subtitle: string;
  filename: string;
  colors: string[];
  hourlyOption?: EChartsOption;
}

export function downloadCalendarPng(body: HTMLElement, { title, subtitle, filename, colors, hourlyOption }: CalendarPng) {
  // Export the plotted period at its current layout, without interactive controls
  // or a hover tooltip. ECharts draws the hourly stacks and their legend.
  const elements = Array.from(body.querySelectorAll<HTMLElement>(
    '[data-calendar-export-text], .chart-host, .activity-calendar-cell, .activity-calendar-ramp',
  )).filter(element => element.getClientRects().length);
  if (!elements.length) return;

  const bodyBounds = body.getBoundingClientRect();
  const bounds = elements.map(element => element.getBoundingClientRect());
  const chartIndex = elements.findIndex(element => element.classList.contains('chart-host'));
  const chartBounds = bounds[chartIndex];
  const chart = chartBounds ? echarts.getInstanceByDom(elements[chartIndex]) : undefined;
  const liveLegend = chart?.getOption().legend as EChartsOption['legend'];
  const rows = Array.isArray(liveLegend) ? liveLegend : [liveLegend];
  const selected = Object.fromEntries(rows.flatMap(row => Object.entries(row?.selected ?? {})));
  const fullLegend = chart && hourlyOption
    ? buildFullLegendExport(hourlyOption, chartBounds.width, chartBounds.height, selected, null)
    : undefined;
  const extra = fullLegend ? fullLegend.height - chartBounds.height : 0;
  const top = Math.min(...bounds.map(rect => rect.top));
  const bottom = Math.max(...bounds.map(rect => rect.bottom));
  const padding = 16;
  const headerHeight = 56;
  const width = Math.ceil(bodyBounds.width) + 2 * padding;
  const height = Math.ceil(bottom - top + extra) + headerHeight + padding;
  // Keep long all-decades views within the canvas size supported on phones.
  const scale = Math.min(2, 4096 / width, 4096 / height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext('2d');
  if (!context) return;

  const bodyStyle = getComputedStyle(body);
  const xOf = (rect: DOMRect) => rect.left - bodyBounds.left + padding;
  const yOf = (rect: DOMRect) => rect.top - top + headerHeight +
    (extra && rect.top >= chartBounds.bottom ? extra : 0);
  context.scale(scale, scale);
  context.fillStyle = bodyStyle.getPropertyValue('--bg-surface').trim();
  context.fillRect(0, 0, width, height);
  context.textBaseline = 'middle';
  context.fillStyle = bodyStyle.getPropertyValue('--text-primary').trim();
  context.font = `600 16px ${bodyStyle.fontFamily}`;
  context.fillText(title, padding, 20, bodyBounds.width);
  context.fillStyle = bodyStyle.getPropertyValue('--text-muted').trim();
  context.font = `13px ${bodyStyle.fontFamily}`;
  context.fillText(subtitle, padding, 39, bodyBounds.width);

  function drawText(element: HTMLElement, rect: DOMRect, style: CSSStyleDeclaration, color = style.color) {
    if (!context) return;
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.fillStyle = color;
    const centered = style.textAlign === 'center';
    context.textAlign = centered ? 'center' : 'left';
    const x = xOf(rect) + (centered ? rect.width / 2 : 0);
    const lines: string[] = [];
    const words = element.innerText.trim().split(/\s+/);
    // Cell labels and numbers each occupy one line. Longer notes can wrap.
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && context.measureText(candidate).width > rect.width) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    lines.push(line);
    const lineHeight = Number.parseFloat(style.lineHeight) || 1.2 * Number.parseFloat(style.fontSize);
    const firstLine = yOf(rect) + (rect.height - (lines.length - 1) * lineHeight) / 2;
    lines.forEach((text, index) => context.fillText(text, x, firstLine + index * lineHeight, rect.width));
  }

  elements.forEach((element, index) => {
    const rect = bounds[index];
    if (!rect.width || !rect.height) return;
    const x = xOf(rect);
    const y = yOf(rect);
    if (index === chartIndex && chart) {
      if (fullLegend) {
        // Give the extra rows space without changing the live chart or pager.
        const exportChart = echarts.init(document.createElement('div'), undefined, {
          width: rect.width, height: fullLegend.height, devicePixelRatio: scale,
        });
        try {
          exportChart.setOption(fullLegend.option);
          context.drawImage(exportChart.renderToCanvas({ pixelRatio: scale }), x, y, rect.width, fullLegend.height);
        } finally {
          exportChart.dispose();
        }
      } else {
        if (Math.abs(rect.width - chart.getWidth()) > 1 || Math.abs(rect.height - chart.getHeight()) > 1) chart.resize();
        context.drawImage(chart.renderToCanvas({ pixelRatio: scale }), x, y, rect.width, rect.height);
      }
      return;
    }

    const style = getComputedStyle(element);
    if (element.hasAttribute('data-calendar-export-text')) {
      drawText(element, rect, style);
      return;
    }

    context.save();
    context.globalAlpha = Number(style.opacity);
    context.beginPath();
    context.roundRect(x, y, rect.width, rect.height, Number.parseFloat(style.borderRadius) || 0);
    if (element.classList.contains('activity-calendar-ramp')) {
      const gradient = context.createLinearGradient(x, y, x + rect.width, y);
      colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
      context.fillStyle = gradient;
      context.fill();
      context.restore();
      return;
    }
    // A cell can still be fading out of emphasis when Save is clicked.
    const textColor = style.getPropertyValue('--calendar-base-text').trim();
    context.fillStyle = style.getPropertyValue('--calendar-base-fill').trim();
    context.fill();
    if (element.dataset.filtered === 'true') {
      context.save();
      context.clip();
      context.beginPath();
      context.globalAlpha *= 0.12;
      context.strokeStyle = textColor;
      for (let line = x - rect.height; line < x + rect.width; line += 7) {
        context.moveTo(line, y + rect.height);
        context.lineTo(line + rect.height, y);
      }
      context.stroke();
      context.restore();
    }
    for (const child of element.querySelectorAll<HTMLElement>(':scope > span, :scope > strong')) {
      drawText(child, child.getBoundingClientRect(), getComputedStyle(child), textColor);
    }
    context.restore();
  });

  const link = document.createElement('a');
  link.href = canvas.toDataURL('image/png');
  link.download = filename;
  link.click();
}
