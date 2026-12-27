import { useEffect, useRef, useState } from 'react';
import { getThemeColors, legendHoverRange, type CountryMapData } from '../lib/chartOptions';
import type { ResolvedTheme } from '../types/photo';
import './CountryMapLegend.css';

type Range = [number, number];

interface CountryMapLegendProps {
  range: Range;
  onChange: (range: Range) => void;
  onHover?: (range: Range | null) => void;
  data: CountryMapData;
  theme: ResolvedTheme;
}

const WIDTH = 182;
const INSET = 12;

export function CountryMapLegend({ range, onChange, onHover, data, theme }: CountryMapLegendProps) {
  const [low, high] = range;
  const { mapVisualRange, mapArea } = getThemeColors(theme);
  const labels = range.map(data.formatScale);
  const ramp = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<Range | null>(null);
  const showPreview = (next: Range | null) => {
    const start = next ? Math.max(low, next[0]) : low;
    const end = next ? Math.min(high, next[1]) : high;
    const visible: Range | null = next && start <= end ? [start, end] : null;
    setPreview(visible);
    onHover?.(visible);
  };
  const clearPreview = () => showPreview(null);
  useEffect(() => {
    setPreview(null);
    window.addEventListener('blur', clearPreview);
    return () => {
      window.removeEventListener('blur', clearPreview);
      onHover?.(null);
    };
  }, [data, onHover]);

  const previewHandle = (input: HTMLInputElement) => {
    if (!input.matches(':focus-visible') || !ramp.current) return;
    const { width } = ramp.current.getBoundingClientRect();
    showPreview(legendHoverRange(input.valueAsNumber * width, width));
  };
  const position = preview ? `${(preview[0] + preview[1]) * 50}%` : '';
  // Give each point on the track to its nearest handle. Even when both handles
  // meet, a click on either side can still expand the selection.
  const split = `calc(8px + (100% - 16px) * ${(low + high) / 2})`;
  return (
    <div
      className="country-map-legend"
      role="group"
      aria-label="Country colour scale"
      style={{ width: WIDTH, left: INSET, bottom: INSET }}
      onPointerMove={event => {
        if (event.buttons || event.pointerType === 'touch' || !ramp.current) return;
        const rect = ramp.current.getBoundingClientRect();
        // Native range inputs extend 8px past the gradient on all sides.
        if (event.clientY < rect.top - 8 || event.clientY > rect.bottom + 8 ||
            event.clientX < rect.left - 8 || event.clientX > rect.right + 8) {
          clearPreview();
          return;
        }
        showPreview(legendHoverRange(event.clientX - rect.left, rect.width));
      }}
      onPointerDown={clearPreview}
      onPointerLeave={clearPreview}
      onPointerCancel={clearPreview}
      onBlur={clearPreview}
    >
      <div ref={ramp} className="country-map-ramp" style={{ backgroundColor: mapArea }}>
        <div
          style={{
            background: `linear-gradient(to right, ${mapVisualRange.join(',')})`,
            clipPath: `inset(0 ${(1 - high) * 100}% 0 ${low * 100}%)`,
          }}
        />
        {preview && (
          <div className="country-map-preview" aria-hidden="true">
            <div style={{ left: position, transform: `translateX(-${position})` }}>
              {data.formatBand(preview)}
            </div>
            <i style={{ left: `${preview[0] * 100}%`, width: `${(preview[1] - preview[0]) * 100}%` }} />
          </div>
        )}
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
          onFocus={event => previewHandle(event.currentTarget)}
          onKeyUp={event => {
            if (event.key === 'Escape') clearPreview();
            else previewHandle(event.currentTarget);
          }}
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
      {data.logScale && <span>Log scale</span>}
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
  const labelWidth = data.logScale ? track / 3 : track / 2;
  ctx.textAlign = 'left';
  ctx.fillText(data.formatScale(low), 9, 35, labelWidth);
  if (data.logScale) {
    ctx.textAlign = 'center';
    ctx.fillText('Log scale', width / 2, 35, labelWidth);
  }
  ctx.textAlign = 'right';
  ctx.fillText(data.formatScale(high), width - 9, 35, labelWidth);
  ctx.restore();
}
