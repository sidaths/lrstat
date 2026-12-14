import { getThemeColors, type CountryMapData } from '../lib/chartOptions';
import type { ResolvedTheme } from '../types/photo';
import './CountryMapLegend.css';

type Range = [number, number];

interface CountryMapLegendProps {
  range: Range;
  onChange: (range: Range) => void;
  data: CountryMapData;
  theme: ResolvedTheme;
}

const WIDTH = 182;
const INSET = 12;

export function CountryMapLegend({ range, onChange, data, theme }: CountryMapLegendProps) {
  const [low, high] = range;
  const { mapVisualRange, mapArea } = getThemeColors(theme);
  const labels = range.map(data.formatScale);
  // Give each point on the track to its nearest handle. Even when both handles
  // meet, a click on either side can still expand the selection.
  const split = `calc(8px + (100% - 16px) * ${(low + high) / 2})`;
  return (
    <div
      className="country-map-legend"
      role="group"
      aria-label="Country colour scale"
      style={{ width: WIDTH, left: INSET, bottom: INSET }}
    >
      <div className="country-map-ramp" style={{ backgroundColor: mapArea }}>
        <div
          style={{
            background: `linear-gradient(to right, ${mapVisualRange.join(',')})`,
            clipPath: `inset(0 ${(1 - high) * 100}% 0 ${low * 100}%)`,
          }}
        />
      </div>
      {range.map((value, i) => (
        <input
          key={i}
          type="range"
          min={0}
          max={1}
          step={0.001}
          value={value}
          aria-label={i === 0 ? 'Minimum highlighted value' : 'Maximum highlighted value'}
          aria-valuemin={i === 0 ? 0 : low}
          aria-valuemax={i === 0 ? high : 1}
          aria-valuetext={labels[i]}
          style={{
            clipPath: i === 0 ? `inset(0 calc(100% - ${split}) 0 0)` : `inset(0 0 0 ${split})`,
          }}
          onChange={event => {
            const next = event.currentTarget.valueAsNumber;
            onChange(i === 0 ? [Math.min(next, high), high] : [low, Math.max(next, low)]);
          }}
        />
      ))}
      <span>{labels[0]}</span>
      <span>{labels[1]}</span>
    </div>
  );
}

/** MapLibre exports only the WebGL canvas. Add the selected colour scale in CSS pixels. */
export function drawCountryLegend(
  ctx: CanvasRenderingContext2D,
  [low, high]: Range,
  data: CountryMapData,
  theme: ResolvedTheme
) {
  const { surface, text, tooltipBorder, mapVisualRange, mapArea } = getThemeColors(theme);
  const transform = ctx.getTransform();
  const width = Math.min(WIDTH, ctx.canvas.width / transform.a - 2 * INSET);
  const height = ctx.canvas.height / transform.d;
  const track = width - 32;
  if (track <= 0 || height < 56) return;

  ctx.save();
  ctx.translate(INSET, height - INSET - 44);
  ctx.beginPath();
  ctx.roundRect(0, 0, width, 44, 6);
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.strokeStyle = tooltipBorder;
  ctx.stroke();
  ctx.fillStyle = mapArea;
  ctx.fillRect(16, 11, track, 8);
  const gradient = ctx.createLinearGradient(16, 0, 16 + track, 0);
  mapVisualRange.forEach((color, i) => gradient.addColorStop(i / (mapVisualRange.length - 1), color));
  ctx.fillStyle = gradient;
  ctx.fillRect(16 + low * track, 11, (high - low) * track, 8);
  ctx.fillStyle = text;
  ctx.font = '500 11px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(data.formatScale(low), 9, 35, track / 2);
  ctx.textAlign = 'right';
  ctx.fillText(data.formatScale(high), width - 9, 35, track / 2);
  ctx.restore();
}
