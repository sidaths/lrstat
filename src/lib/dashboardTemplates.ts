import type { SavedChart, SavedChartWidth } from '../types/photo';
import { EXPLORER_PRESETS } from './explorerPresets';

interface TemplateCard {
  preset: string;
  title?: string;
  width?: SavedChartWidth;
}

interface DashboardTemplate {
  id: string;
  name: string;
  icon: string;
  description: string;
  cards: readonly TemplateCard[];
}

export const DASHBOARD_TEMPLATES: readonly DashboardTemplate[] = [
  {
    id: 'year-in-review',
    name: 'Year in Review',
    icon: 'calendar-days',
    description: 'Set a capture year in Dates to review shooting days, places, cameras and picks.',
    cards: [
      { preset: 'Shooting Days / Month', title: 'Shooting Days by Capture Month', width: 'full' },
      { preset: 'Photo Locations' },
      { preset: 'Camera Brands Share' },
      { preset: 'Rating × Pick Table', width: 'full' },
    ],
  },
  {
    id: 'editing-habits',
    name: 'Editing Habits',
    icon: 'wand-2',
    description: 'Compare Develop actions by edit date and recorded exports by export date.',
    cards: [
      { preset: 'Compare Develop Tools', title: 'Develop Tools by Edit Year', width: 'full' },
      { preset: 'Develop Actions by Weekday and Hour' },
      { preset: 'Exports by Month', title: 'Recorded Exports by Export Month' },
      { preset: 'Export Year × Capture Year' },
      { preset: 'Saved Develop Tools', title: 'Saved Develop Settings by Tool' },
    ],
  },
  {
    id: 'gear-analysis',
    name: 'Gear Analysis',
    icon: 'aperture',
    description: 'Compare camera bodies, lenses and 35mm-equivalent focal lengths.',
    cards: [
      { preset: 'Camera Use over Time', width: 'full' },
      { preset: 'Lenses / Year' },
      { preset: 'Focal Length and Picks' },
      { preset: 'Pick Rate by Lens' },
      { preset: 'Aperture Distribution' },
    ],
  },
  {
    id: 'travel-photography',
    name: 'Travel Photography',
    icon: 'map-pin',
    description: 'Explore where you photographed, which trips yielded picks and where GPS is recorded.',
    cards: [
      { preset: 'Photo Locations', width: 'full' },
      { preset: 'Top Trips by Pick Rate' },
      { preset: 'GPS Coverage / Year' },
      { preset: 'Countries by Year', width: 'full' },
    ],
  },
  {
    id: 'keeper-review',
    name: 'Keeper Review',
    icon: 'sparkles',
    description: 'See how ratings and flags relate to the photos you edit and export.',
    cards: [
      { preset: 'Rating × Pick Table', title: 'Ratings and Pick Flags', width: 'full' },
      { preset: 'Develop Intensity by Flag' },
      { preset: 'Recorded Export Rate by Flag' },
    ],
  },
  {
    id: 'shooting-rhythm',
    name: 'Shooting Rhythm',
    icon: 'calendar-days',
    description: 'Find your busiest hours and compare shooting days and highly rated results by month.',
    cards: [
      { preset: 'Shooting Rhythm', title: 'Captures and Picks by Time', width: 'full' },
      { preset: 'Shooting Days / Month', title: 'Shooting Days by Month' },
      { preset: 'Rated 3★+ by Month', title: 'Share Rated 3★+ by Month' },
    ],
  },
  {
    id: 'low-light-workflow',
    name: 'Low-Light Workflow',
    icon: 'camera',
    description: 'Use Exposure filters to focus on high ISO, then compare shutter speeds and Denoise use.',
    cards: [
      { preset: 'ISO × Shutter Heatmap', title: 'ISO × Shutter Speed', width: 'full' },
      { preset: 'AI Denoise by ISO', title: 'Enhance Types by ISO' },
      { preset: 'ISO by Hour × Year', title: 'Median ISO by Hour and Year' },
    ],
  },
  {
    id: 'framing-cropping',
    name: 'Framing & Cropping',
    icon: 'aperture',
    description: 'Compare orientation and cropping choices across years, lenses and focal lengths.',
    cards: [
      { preset: 'Orientation Mix by Capture Year', width: 'full' },
      { preset: 'Orientation by Lens' },
      { preset: 'Crop Share by Focal Length' },
      { preset: 'Crop Aggressiveness by Lens', width: 'full' },
    ],
  },
  {
    id: 'archive-footprint',
    name: 'Archive Footprint',
    icon: 'images',
    description: 'Track catalog growth, compare typical file sizes and see which cameras contribute the most pixels.',
    cards: [
      { preset: 'Cumulative Growth', title: 'Catalog Growth by Capture Month', width: 'full' },
      { preset: 'Median File Size by Extension' },
      { preset: 'Total Megapixels by Camera' },
    ],
  },
];

export function createTemplateCards(template: DashboardTemplate): SavedChart[] {
  return template.cards.map(({ preset, title = preset, width = 'half' }) => {
    const source = EXPLORER_PRESETS.find(option => option.label === preset);
    if (!source) throw new Error(`The ${preset} chart is unavailable.`);
    return {
      id: `chart-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`, title, width, height: 'half',
      config: structuredClone(source.config), createdAt: new Date().toISOString(),
    };
  });
}
