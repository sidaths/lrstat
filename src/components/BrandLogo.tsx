import { useId } from 'react';

interface BrandLogoProps {
  size?: number;
  className?: string;
  title?: string;
}

/** LRStat vector emblem: rounded inverted triangle with amber-to-orange gradient and three pill bars. */
export function BrandLogo({ size = 32, className, title }: BrandLogoProps) {
  const uid = useId();
  const gradId = `${uid}-grad`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#F59B0E" />
          <stop offset="50%" stopColor="#F67716" />
          <stop offset="100%" stopColor="#EB570F" />
        </linearGradient>
      </defs>
      <path
        d="M 67.00 48.00 H 445.00 A 45 45 0 0 1 483.97 115.50 L 294.97 442.86 A 45 45 0 0 1 217.03 442.86 L 28.03 115.50 A 45 45 0 0 1 67.00 48.00 Z"
        fill={`url(#${gradId})`}
      />
      <g fill="#1E1B16">
        <rect x="102" y="100" width="308" height="52" rx="26" ry="26" />
        <rect x="153" y="204" width="206" height="52" rx="26" ry="26" />
        <rect x="204" y="308" width="104" height="52" rx="26" ry="26" />
      </g>
    </svg>
  );
}
