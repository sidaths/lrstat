import {
  Aperture, CalendarDays, Camera, ChartNoAxesCombined, Compass, Globe, Images,
  LayoutDashboard, LayoutGrid, MapPin, Mountain, Sparkles, Tags, Wand2, Wrench,
} from 'lucide-react';
import { DEFAULT_DASHBOARD_ICON } from '../lib/dashboards';

export const DASHBOARD_ICONS = [
  ['chart-no-axes-combined', 'Chart'],
  ['layout-grid', 'Grid'], ['sparkles', 'Stars'], ['camera', 'Camera'],
  ['aperture', 'Aperture'], ['images', 'Photos'], ['calendar-days', 'Calendar'],
  ['map-pin', 'Location'],
  ['globe', 'Globe'], ['mountain', 'Mountain'], ['wand-2', 'Develop'],
] as const;

const icons = {
  'layout-grid': LayoutGrid, sparkles: Sparkles, camera: Camera,
  aperture: Aperture, images: Images, 'calendar-days': CalendarDays,
  'chart-no-axes-combined': ChartNoAxesCombined, 'map-pin': MapPin, globe: Globe,
  mountain: Mountain, 'wand-2': Wand2, 'layout-dashboard': LayoutDashboard,
  tags: Tags, compass: Compass, wrench: Wrench,
};

export function DashboardIcon({ icon, size = 16 }: { icon: string; size?: number }) {
  const Symbol = Object.hasOwn(icons, icon) ? icons[icon as keyof typeof icons] : icons[DEFAULT_DASHBOARD_ICON];
  return <Symbol size={size} aria-hidden="true" />;
}
