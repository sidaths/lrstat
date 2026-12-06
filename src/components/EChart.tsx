import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import { Download, Compass } from 'lucide-react';
import { FullscreenButton, usePanelFullscreen } from './PanelCard';

export interface GeoRoamInfo {
  zoom: number;
  center: [number, number];
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number };
}

export interface EChartCardProps {
  title: string;
  subtitle?: string;
  option: EChartsOption;
  height?: number;
  className?: string;
  loading?: boolean;
  emptyMessage?: string;
  mergeOption?: boolean;
  headerRight?: React.ReactNode;
  onPointClick?: (params: { name: string; seriesName?: string; value?: unknown }) => void;
  onGeoRoam?: (info: GeoRoamInfo) => void;
  onChartReady?: (chart: echarts.ECharts | null) => void;
  onOpenInExplorer?: () => void;
}

export function EChartCard({
  title,
  subtitle,
  option,
  height = 320,
  className = 'col-6',
  loading = false,
  emptyMessage,
  mergeOption = false,
  headerRight,
  onPointClick,
  onGeoRoam,
  onChartReady,
  onOpenInExplorer,
}: EChartCardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onPointClick);
  clickRef.current = onPointClick;
  const geoRoamRef = useRef(onGeoRoam);
  geoRoamRef.current = onGeoRoam;
  const chartReadyRef = useRef(onChartReady);
  chartReadyRef.current = onChartReady;
  const optionRef = useRef(option);
  optionRef.current = option;
  const hasHost = !emptyMessage;
  const { isFullscreen, toggleFullscreen } = usePanelFullscreen();

  useEffect(() => {
    if (!hasHost) {
      chartReadyRef.current?.(null);
      return;
    }
    const el = hostRef.current;
    if (!el) return;

    const chart = echarts.init(el);
    chartRef.current = chart;
    chart.setOption(optionRef.current, { notMerge: true });
    chartReadyRef.current?.(chart);

    chart.on('click', (params: unknown) => {
      const p = params as { name?: string; seriesName?: string; value?: unknown };
      if (clickRef.current && p?.name !== undefined) {
        clickRef.current({
          name: String(p.name),
          seriesName: p.seriesName ? String(p.seriesName) : undefined,
          value: p.value,
        });
      }
    });

    chart.on('georoam', () => {
      if (!geoRoamRef.current) return;
      const opt = chart.getOption() as {
        geo?: Array<{ zoom?: number; center?: [number, number] }>;
      };
      const geoEntry = opt?.geo?.[0];
      if (!geoEntry) return;
      const zoom = Number(geoEntry.zoom ?? 1);
      const center: [number, number] =
        Array.isArray(geoEntry.center) && geoEntry.center.length === 2
          ? [Number(geoEntry.center[0]), Number(geoEntry.center[1])]
          : [0, 20];

      const w = chart.getWidth();
      const h = chart.getHeight();
      const tl = chart.convertFromPixel({ geoIndex: 0 }, [0, 0]);
      const br = chart.convertFromPixel({ geoIndex: 0 }, [w, h]);
      const valid =
        Array.isArray(tl) &&
        Array.isArray(br) &&
        Number.isFinite(tl[0]) &&
        Number.isFinite(tl[1]) &&
        Number.isFinite(br[0]) &&
        Number.isFinite(br[1]);

      const bounds = valid
        ? {
            minLat: Math.max(-90, Math.min(tl[1], br[1])),
            maxLat: Math.min(90, Math.max(tl[1], br[1])),
            minLon: Math.max(-180, Math.min(tl[0], br[0])),
            maxLon: Math.min(180, Math.max(tl[0], br[0])),
          }
        : { minLat: -90, maxLat: 90, minLon: -180, maxLon: 180 };

      geoRoamRef.current({ zoom, center, bounds });
    });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chartReadyRef.current?.(null);
      chart.dispose();
      chartRef.current = null;
    };
  }, [hasHost]);

  useEffect(() => {
    if (!chartRef.current || !hasHost) return;
    chartRef.current.setOption(option, { notMerge: !mergeOption });
  }, [option, hasHost, mergeOption]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      chartRef.current?.resize();
    });
    return () => cancelAnimationFrame(id);
  }, [isFullscreen]);

  const handleDownloadPng = () => {
    if (!chartRef.current) return;
    const computedSurface = getComputedStyle(hostRef.current ?? document.documentElement)
      .getPropertyValue('--bg-surface')
      .trim();
    const url = chartRef.current.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: computedSurface || '#151922',
    });
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    a.click();
  };

  return (
    <section className={`card ${className} ${isFullscreen ? 'is-fullscreen' : ''}`.trim()}>
      <div className="card-header">
        <div>
          <h3 className="card-title">{title}</h3>
          {subtitle && <p className="card-subtitle">{subtitle}</p>}
        </div>
        <div className="card-actions">
          {headerRight}
          {onOpenInExplorer && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onOpenInExplorer}
              title="Open in Chart Explorer"
              aria-label={`Open ${title} in Chart Explorer`}
            >
              <Compass size={14} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleDownloadPng}
            title="Download PNG"
            aria-label={`Download ${title} as PNG`}
          >
            <Download size={14} aria-hidden="true" />
          </button>
          <FullscreenButton
            isFullscreen={isFullscreen}
            onToggle={toggleFullscreen}
            title={title}
          />
        </div>
      </div>

      {emptyMessage ? (
        <div
          style={{
            blockSize: isFullscreen ? undefined : height,
            flex: isFullscreen ? 1 : undefined,
            display: 'grid',
            placeItems: 'center',
            color: 'var(--text-muted)',
          }}
        >
          {emptyMessage}
        </div>
      ) : (
        <div
          ref={hostRef}
          className="chart-host"
          style={{ blockSize: isFullscreen ? undefined : height, opacity: loading ? 0.5 : 1 }}
        />
      )}
    </section>
  );
}
