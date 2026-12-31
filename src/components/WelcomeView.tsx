import type { ReactNode } from 'react';
import {
  CalendarDays,
  Camera,
  ChartNoAxesCombined,
  Cloud,
  CodeXml,
  Database,
  FileArchive,
  FileOutput,
  FolderUp,
  Globe,
  LayoutDashboard,
  Search,
  ShieldCheck,
  Smartphone,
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
  title: string;
  description: ReactNode;
  icon: ReactNode;
}

const WELCOME_FEATURES: WelcomeFeature[] = [
  {
    id: 'dashboards',
    tone: 'indigo',
    title: 'Custom dashboards',
    description: 'Start with a template or a blank dashboard. Arrange your charts and pin filters to individual cards.',
    icon: <LayoutDashboard size={18} aria-hidden="true" />,
  },
  {
    id: 'explorer',
    tone: 'blue',
    title: 'Chart Explorer',
    description: 'Build your own charts and tables from presets or from scratch. Download the results as CSV.',
    icon: <ChartNoAxesCombined size={18} aria-hidden="true" />,
  },
  {
    id: 'search',
    tone: 'teal',
    title: 'Search & filter',
    description: 'Search ten filter groups and combine dates, gear, exposure, places, ratings, keywords and collections.',
    icon: <Search size={18} aria-hidden="true" />,
  },
  {
    id: 'gear',
    tone: 'amber',
    title: 'Gear & picks',
    description: 'Compare 35mm-equivalent focal lengths and see which cameras and lenses have the highest pick rates.',
    icon: <Camera size={18} aria-hidden="true" />,
  },
  {
    id: 'develop',
    tone: 'violet',
    title: 'Develop & AI',
    description: 'Check saved masks and Denoise, explore recorded adjustments and estimate editing time.',
    icon: <Wand2 size={18} aria-hidden="true" />,
  },
  {
    id: 'exports',
    tone: 'blue',
    title: 'Export history',
    description: 'Count repeat exports and see how many days passed from capture to the first recorded export.',
    icon: <FileOutput size={18} aria-hidden="true" />,
  },
  {
    id: 'calendar',
    tone: 'indigo',
    title: 'Activity calendar',
    description: 'Find your busiest days for shooting, editing and exporting. Explore dates from decades down to hours.',
    icon: <CalendarDays size={18} aria-hidden="true" />,
  },
  {
    id: 'travel',
    tone: 'cyan',
    title: 'Maps & locations',
    description: 'Browse photo counts by country, zoom into GPS clusters and filter the catalog to the area in view.',
    icon: <Globe size={18} aria-hidden="true" />,
  },
  {
    id: 'cleanup',
    tone: 'rose',
    title: 'Metadata cleanup',
    description: 'Resolve ambiguous lenses and standardize names without changing your Lightroom catalog.',
    icon: <Wrench size={18} aria-hidden="true" />,
  },
  {
    id: 'privacy',
    tone: 'emerald',
    title: 'Privacy',
    description: 'Analyze your catalog in your browser without an account. Your original catalog stays on your device.',
    icon: <ShieldCheck size={18} aria-hidden="true" />,
  },
  {
    id: 'open-source',
    tone: 'teal',
    title: 'Open source',
    description: 'Inspect the code, run LRStat yourself or adapt it under the MIT license.',
    icon: <CodeXml size={18} aria-hidden="true" />,
  },
  {
    id: 'snapshots',
    tone: 'blue',
    title: 'Portable snapshots',
    description: (
      <>
        Save a <code>.lrstat</code> snapshot to Google Drive. Open it on your phone without the
        original <code>.lrcat</code>.
      </>
    ),
    icon: <Smartphone size={18} aria-hidden="true" />,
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
        <p className="welcome-eyebrow">Local Lightroom Classic Analytics</p>
        <h2>From the first shot to the first export</h2>
        <p className="welcome-lead">
          Explore what you shoot, which photos you pick, how you edit and what you export.
          LRStat reads your Lightroom Classic catalog locally without changing it.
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

        <ul className="welcome-trust-strip" aria-label="Catalog processing and storage">
          <li>
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Local &amp; read-only</span>
          </li>
          <li>
            <Database size={15} aria-hidden="true" />
            <span>Multi-GB catalogs</span>
          </li>
          <li>
            <FileArchive size={15} aria-hidden="true" />
            <span>MB-sized snapshots</span>
          </li>
          <li>
            <Cloud size={15} aria-hidden="true" />
            <span>Optional Google Drive saves</span>
          </li>
        </ul>
      </section>

      <section className="welcome-showcase" aria-label="Interactive chart previews" inert={sampleLoading}>
        <div className="welcome-section-header">
          <h3>Interactive sample charts</h3>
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
