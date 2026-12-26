import { useMemo } from 'react';
import type { ExplorerChartConfig } from '../../types/photo';
import { EChartCard } from '../EChart';
import { ExcludeUnratedToggle } from '../ExcludeUnratedToggle';
import type { DashboardProps } from './types';
import { useDashboardChart } from './useDashboardChart';

const RATING_CONFIG: ExplorerChartConfig = {
  chartType: 'bar',
  xDim: 'rating',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'dim_asc',
  hideUnknown: false,
};

export interface RatingsDistributionSettings {
  excludeUnrated?: true;
  onChangeExcludeUnrated: (excluded: boolean) => void;
}

type RatingsScope = Pick<DashboardProps, 'filters' | 'theme'>;

export function useRatingsDistribution({ filters, theme }: RatingsScope, excludeUnrated?: true) {
  const config = useMemo<ExplorerChartConfig>(() =>
    excludeUnrated ? { ...RATING_CONFIG, excludeUnrated } : RATING_CONFIG, [excludeUnrated]);
  return { config, ...useDashboardChart(config, filters, theme) };
}

type Props = Pick<DashboardProps, 'filters' | 'onCrossFilter' | 'onOpenInExplorer' | 'onAddToDashboard'> & {
  ratings: ReturnType<typeof useRatingsDistribution>;
  onChangeExcludeUnrated: RatingsDistributionSettings['onChangeExcludeUnrated'];
  className: string;
};

export function RatingsDistributionCard({
  filters, onCrossFilter, onOpenInExplorer, onAddToDashboard, ratings, onChangeExcludeUnrated, className,
}: Props) {
  const { config } = ratings;
  const excludeUnrated = !!config.excludeUnrated;

  const handleRatingClick = ({ name }: { name: string }) => {
    if (name === 'Unrated') {
      onCrossFilter({ minRating: 0 });
      return;
    }
    const match = /^([1-5])\b/.exec(name);
    if (!match) return;
    const rating = Number(match[1]);
    onCrossFilter({ minRating: filters.minRating === rating ? 0 : rating });
  };

  return (
    <EChartCard
      className={className}
      title="Ratings Distribution"
      subtitle="Click a bar to set minimum star rating"
      option={ratings.option}
      height={300}
      loading={ratings.loading}
      emptyMessage={ratings.issue ?? (!ratings.loading && ratings.rows.length === 0
        ? excludeUnrated ? 'No rated entries match the current filters' : 'No rating data'
        : undefined)}
      headerRight={<ExcludeUnratedToggle checked={excludeUnrated} onChange={onChangeExcludeUnrated} />}
      onPointClick={handleRatingClick}
      onOpenInExplorer={() => onOpenInExplorer(config)}
      onAddToDashboard={onAddToDashboard?.(config)}
    />
  );
}
