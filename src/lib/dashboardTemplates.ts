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
