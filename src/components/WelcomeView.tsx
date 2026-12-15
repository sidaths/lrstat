import type { ReactNode } from 'react';
import {
  Camera,
  Compass,
  Cpu,
  FolderUp,
  Globe,
  HardDriveDownload,
  Scale,
  ShieldCheck,
  Sparkles,
  Wand2,
  Wrench,
} from 'lucide-react';
import type { ResolvedTheme } from '../types/photo';
import { BrandLogo } from './BrandLogo';
import { ShowcaseCarousel } from './ShowcaseCarousel';

export interface WelcomeViewProps {
  theme: ResolvedTheme;
  onOpenImport: () => void;
  onLoadSample: () => void;
  sampleLoading: boolean;
  sampleError: string | null;
}

type FeatureTone =
  | 'emerald'
  | 'amber'
  | 'cyan'
  | 'violet'
  | 'indigo'
  | 'rose'
  | 'blue'
  | 'teal';

interface WelcomeFeature {
  id: string;
  tone: FeatureTone;
  title: ReactNode;
  description: ReactNode;
  icon: ReactNode;
}

const WELCOME_FEATURES: WelcomeFeature[] = [
  {
    id: 'privacy',
    tone: 'emerald',
    title: 'Private & 100% Offline',
    description:
      'Your catalog is read locally in read-only mode via browser workers — zero uploads, zero accounts, and zero telemetry.',
    icon: <ShieldCheck size={18} aria-hidden="true" />,
  },
  {
    id: 'gear',
    tone: 'amber',
    title: 'Gear & Optical Sweet Spots',
    description:
      'Compare camera models, lenses, 35mm-equivalent focal lengths, apertures, shutter speeds, and ISO trends across your archive.',
    icon: <Camera size={18} aria-hidden="true" />,
  },
  {
    id: 'travel',
    tone: 'cyan',
    title: 'Travel & Offline GPS Maps',
    description:
      'Explore interactive world maps and clustered pinpoints with built-in offline reverse geocoding when Lightroom fields are blank.',
    icon: <Globe size={18} aria-hidden="true" />,
  },
  {
    id: 'culling',
    tone: 'violet',
    title: 'Culling & AI Develop Insights',
    description:
      'Compare pick rates, star ratings, color labels, virtual copies, AI masks, Denoise, and HDR/Pano merge workflows.',
    icon: <Wand2 size={18} aria-hidden="true" />,
  },
  {
    id: 'explorer',
    tone: 'indigo',
    title: 'Chart Explorer & Custom Boards',
    description:
      'Slice any dimension by any metric with heatmaps, stacked series, and saved custom dashboard layouts.',
    icon: <Compass size={18} aria-hidden="true" />,
  },
  {
    id: 'cleanup',
    tone: 'rose',
    title: 'Data Cleanup & Custom Rules',
    description: (
      <>
        Normalize camera models, lenses, brands, crop factors, and countries live with custom regex
        and alias rules — without re-importing your <code>.lrcat</code>.
      </>
    ),
    icon: <Wrench size={18} aria-hidden="true" />,
  },
  {
    id: 'snapshots',
    tone: 'blue',
    title: (
      <>
        Instant <code>.lrstat</code> Snapshots
      </>
    ),
    description: (
      <>
        Cache processed catalogs in your browser for instant revisits, or export a single portable{' '}
        <code>.lrstat</code> Parquet file anytime.
      </>
    ),
    icon: <HardDriveDownload size={18} aria-hidden="true" />,
  },
  {
    id: 'open-source',
    tone: 'teal',
    title: 'Open Source (MIT License)',
    description:
      'LRStat is free, open-source software under the MIT License — inspect the code, run it locally, or tailor it to your photography workflow.',
    icon: <Scale size={18} aria-hidden="true" />,
  },
];

/** Landing screen shown before a catalog is loaded, featuring hero actions, live chart previews, and capabilities. */
export function WelcomeView({
  theme,
  onOpenImport,
  onLoadSample,
  sampleLoading,
  sampleError,
}: WelcomeViewProps) {
  return (
    <div className="welcome-page">
      <section className="welcome-hero" aria-label="Welcome">
        <BrandLogo size={64} className="hero-logo" />
        <p className="welcome-eyebrow">100% Offline Lightroom Classic Analytics</p>
        <h2>Explore Every Detail of Your Lightroom Library</h2>
        <p className="welcome-lead">
          LRStat scans your local <code>.lrcat</code> catalog read-only in the browser to turn
          EXIF, camera &amp; lens gear, GPS locations, culling flags, keywords, and AI develop edits
          into interactive dashboards — with zero uploads and portable <code>.lrstat</code>{' '}
          snapshots.
        </p>

        <div className="welcome-actions">
          <button type="button" className="btn btn-primary btn-hero" onClick={onOpenImport} disabled={sampleLoading}>
            <FolderUp size={18} aria-hidden="true" />
            <span>
              Import <code>.lrcat</code> or Open <code>.lrstat</code>
            </span>
          </button>
          <button
            type="button"
            className="btn btn-hero-secondary"
            onClick={onLoadSample}
            disabled={sampleLoading}
          >
            <Sparkles size={16} aria-hidden="true" />
            <span>{sampleLoading ? 'Loading Sample Catalog...' : 'Try Sample Catalog'}</span>
          </button>
        </div>

        {sampleError && (
          <div className="error-banner" role="alert">
            {sampleError}
          </div>
        )}

        <ul className="welcome-trust-strip" aria-label="Key guarantees">
          <li>
            <ShieldCheck size={15} aria-hidden="true" />
            <span>100% Offline &amp; Read-Only</span>
          </li>
          <li>
            <Cpu size={15} aria-hidden="true" />
            <span>Multi-GB Catalogs via DuckDB-WASM</span>
          </li>
          <li>
            <HardDriveDownload size={15} aria-hidden="true" />
            <span>
              Browser Cache &amp; <code>.lrstat</code> Export
            </span>
          </li>
        </ul>
      </section>

      <section className="welcome-showcase" aria-label="Interactive chart previews" inert={sampleLoading}>
        <div className="welcome-section-header">
          <h3>Interactive Chart Previews</h3>
        </div>
        <div className="welcome-showcase-bleed">
          <ShowcaseCarousel theme={theme} />
        </div>
      </section>

      <section className="welcome-features" aria-label="Capabilities">
        {WELCOME_FEATURES.map((feature) => (
          <article key={feature.id} className="welcome-feature-card">
            <div className="welcome-feature-icon" data-tone={feature.tone} aria-hidden="true">
              {feature.icon}
            </div>
            <h3>{feature.title}</h3>
            <p>{feature.description}</p>
          </article>
        ))}
      </section>
    </div>
  );
}
