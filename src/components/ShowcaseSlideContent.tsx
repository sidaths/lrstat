import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ResolvedTheme } from '../types/photo';
import { SAMPLE_BATCH_ROWS } from '../lib/sampleShowcaseData';
import type { ShowcaseSlide } from '../lib/showcaseSlides';
import { EChartCard } from './EChart';
import './ShowcaseSlideContent.css';

export function ShowcaseViewSelector({ slide, viewId, onChange }: {
  slide: ShowcaseSlide;
  viewId?: string;
  onChange: (viewId: string) => void;
}) {
  if (slide.id === 'batch') {
    return (
      <label className="showcase-view-toggle">
        <input type="checkbox" checked={viewId !== 'exclude'}
          onChange={event => onChange(event.target.checked ? 'include' : 'exclude')} />
        Include likely batches
      </label>
    );
  }
  if (!slide.views?.length) return null;
  const selected = slide.views.find(view => view.id === viewId)?.id ?? slide.defaultViewId;
  return (
    <div className="showcase-view-options" role="group"
      aria-label={slide.id === 'edits' ? 'Annual activity measure' : 'Camera export measure'}>
      {slide.views.map(view => (
        <button key={view.id} type="button" aria-pressed={view.id === selected}
          onClick={() => onChange(view.id)}>
          {view.label}
        </button>
      ))}
    </div>
  );
}

function ShowcaseBatchTable({ includeBatches }: { includeBatches: boolean }) {
  return (
    <div className="showcase-batch-table">
      <table>
        <caption>Recorded Sharpening by capture year</caption>
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col">Photos with history</th>
            <th scope="col">Sharpening</th>
          </tr>
        </thead>
        <tbody>
          {SAMPLE_BATCH_ROWS.map(row => {
            const count = includeBatches ? row.includingBatches : row.outsideBatches;
            const share = row.covered ? (count / row.covered * 100).toFixed(1) : undefined;
            return (
              <tr key={row.year}>
                <th scope="row">{row.year}</th>
                <td>{row.covered.toLocaleString()} / {row.matching.toLocaleString()}</td>
                <td>{share === undefined ? '—' : `${count.toLocaleString()} (${share}%)`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>Share of photos with readable history.</p>
    </div>
  );
}

function ShowcaseChart({ slide, theme, viewId, height }: {
  slide: Exclude<ShowcaseSlide, { id: 'batch' }>;
  theme: ResolvedTheme;
  viewId?: string;
  height: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);

  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const resize = () => setCompact(element.clientWidth < 440);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [slide.id]);

  const option = useMemo(() => slide.build(theme, viewId, compact), [slide, theme, viewId, compact]);
  const chart = <EChartCard key={`${viewId ?? ''}:${compact}`} bare height={height} option={option} title={slide.title} />;
  return slide.id === 'keywords' ? <div ref={container}>{chart}</div> : chart;
}

export function ShowcaseSlideContent({ slide, theme, viewId, height }: {
  slide: ShowcaseSlide;
  theme: ResolvedTheme;
  viewId?: string;
  height: number;
}) {
  return slide.id === 'batch'
    ? <ShowcaseBatchTable includeBatches={viewId !== 'exclude'} />
    : <ShowcaseChart slide={slide} theme={theme} viewId={viewId} height={height} />;
}
