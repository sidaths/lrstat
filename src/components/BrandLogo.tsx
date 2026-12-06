interface BrandLogoProps {
  size?: number;
  className?: string;
  title?: string;
}

/** ShotStats vector emblem: viewfinder corner brackets framing a rising histogram. */
export function BrandLogo({ size = 32, className, title }: BrandLogoProps) {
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
      <g fill="#D74C0F">
        <path d="M 24 24 H 186 V 66 H 66 V 186 H 24 Z" />
        <path d="M 326 24 H 488 V 186 H 446 V 66 H 326 Z" />
        <path d="M 446 326 H 488 V 488 H 326 V 446 H 446 Z" />
        <path d="M 24 326 H 66 V 446 H 186 V 488 H 24 Z" />
      </g>
      <g fill="#EB991C">
        <rect x="112" y="296" width="74" height="104" />
        <rect x="219" y="204" width="74" height="196" />
        <rect x="326" y="112" width="74" height="288" />
      </g>
    </svg>
  );
}
