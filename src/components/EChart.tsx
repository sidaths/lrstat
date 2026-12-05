import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import { Download, Compass } from 'lucide-react';

export interface EChartCardProps {
  title: string;
  subtitle?: string;
  option: EChartsOption;
  height?: number;
  className?: string;
  loading?: boolean;
  emptyMessage?: string;
  headerRight?: React.ReactNode;
  onPointClick?: (params: { name: string; seriesName?: string; value?: unknown }) => void;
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
  headerRight,
  onPointClick,
  onOpenInExplorer,
}: EChartCardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onPointClick);
  clickRef.current = onPointClick;
  const optionRef = useRef(option);
  optionRef.current = option;
  const hasHost = !emptyMessage;

  useEffect(() => {
    if (!hasHost) return;
    const el = hostRef.current;
    if (!el) return;

    const chart = echarts.init(el);
    chartRef.current = chart;
    chart.setOption(optionRef.current, { notMerge: true });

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

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [hasHost]);

  useEffect(() => {
    if (!chartRef.current || !hasHost) return;
    chartRef.current.setOption(option, { notMerge: true });
  }, [option, hasHost]);

  const handleDownloadPng = () => {
    if (!chartRef.current) return;
    const url = chartRef.current.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: '#151922',
    });
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    a.click();
  };

  return (
    <section className={`card ${className}`}>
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
        </div>
      </div>

      {emptyMessage ? (
        <div
          style={{
            blockSize: height,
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
          style={{ blockSize: height, opacity: loading ? 0.5 : 1 }}
        />
      )}
    </section>
  );
}
