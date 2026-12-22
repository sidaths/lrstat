import type { ReactNode } from 'react';
import {
  Aperture, Calendar, Camera, Clock, Copy, Folder, ImagePlay, MapPin, SlidersHorizontal, Star, Tags,
  type LucideIcon,
} from 'lucide-react';

const lucideIcons = new Map<string, LucideIcon>([
  ['years', Calendar],
  ['camera', Camera],
  ['lens-specs', Aperture],
  ['location', MapPin],
  ['rating', Star],
  ['edits', SlidersHorizontal],
  ['media', ImagePlay],
  ['clock', Clock],
  ['copies', Copy],
  ['keyword', Tags],
  ['collection', Folder],
]);

const cameraIcons = new Map<string, ReactNode>([
  ['camera-specs', (
    <>
      <path d="M2 8V5a1 1 0 0 1 1-1h4m10 0h4a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-4M7 20H3a1 1 0 0 1-1-1v-3" />
      <rect x="6" y="8" width="12" height="8" rx="1" />
    </>
  )],
  ['lens', (
    <g transform="rotate(32 12 12)">
      <path d="M5 3h14a1 1 0 0 1 1 1v4l-1 2v6l-2 2v2a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-2l-2-2v-6L4 8V4a1 1 0 0 1 1-1Z" />
      <path d="M4 8h16M5 14h14M7 18h10" />
    </g>
  )],
  ['exposure', (
    <>
      <rect x="2.5" y="2.5" width="19" height="19" rx="2.5" />
      <path d="M3.5 20.5l17-17M8 5.9v4.2M5.9 8h4.2M13.9 16h4.2" />
    </>
  )],
]);

const iconSize = 14;
const iconProps = {
  className: 'sfd-field-icon',
  'aria-hidden': true,
  focusable: false,
  strokeWidth: 1.9,
} as const;

export function GlobalFilterIcon({ id }: { id: string }) {
  const Icon = lucideIcons.get(id);
  if (Icon) return <Icon size={iconSize} {...iconProps} />;

  const artwork = cameraIcons.get(id);
  if (!artwork) return null;

  return (
    <svg
      {...iconProps}
      width={iconSize}
      height={iconSize}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {artwork}
    </svg>
  );
}
