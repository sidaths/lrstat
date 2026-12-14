import type {
  SavedChart,
  SavedChartWidth,
  WorkspaceConfig,
} from '../types/photo';
import { checkCleanupInput } from './cleanupValidation';
import { createDefaultCleanupRules, normalizeCleanupRules } from './defaultCleanupRules';
import { normalizeLensProfiles } from './lensProfiles';
import { parseThemePreference, WORKSPACE_STORAGE_KEY } from './theme';

export const WORKSPACE_VERSION = 4;

export function createDefaultSavedCharts(): SavedChart[] {
  return [
    {
      id: 'preset-cam-year',
      title: 'Shots per Year by Camera Model',
      width: 'full',
      height: 'half',
      createdAt: new Date().toISOString(),
      config: {
        chartType: 'stacked_bar',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'camera',
        metric: 'count',
        topN: 8,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
    },
    {
      id: 'preset-focal-buckets',
      title: 'Focal Length (35mm) Distribution',
      width: 'half',
      height: 'half',
      createdAt: new Date().toISOString(),
      config: {
        chartType: 'bar',
        xDim: 'focal_length_35mm_bucket',
        yDim: 'aperture_bucket',
        breakdownDim: 'none',
        metric: 'count',
        topN: 12,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
    },
  ];
}

export function createDefaultWorkspace(): WorkspaceConfig {
  return {
    version: WORKSPACE_VERSION,
    theme: 'system',
    cleanupRules: createDefaultCleanupRules(),
    lensProfiles: [],
    savedCharts: createDefaultSavedCharts(),
  };
}

export function loadWorkspace(): WorkspaceConfig {
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return createDefaultWorkspace();
    const parsed = JSON.parse(raw) as Partial<WorkspaceConfig>;
    const sourceVersion = parsed.version ?? 0;
    return {
      version: WORKSPACE_VERSION,
      theme: parseThemePreference(parsed.theme, 'system'),
      lensProfiles: normalizeLensProfiles(parsed.lensProfiles, 'restore'),
      cleanupRules:
        sourceVersion < WORKSPACE_VERSION
          ? createDefaultCleanupRules()
          : normalizeCleanupRules(parsed.cleanupRules),
      savedCharts: Array.isArray(parsed.savedCharts)
        ? parsed.savedCharts.map((c) => {
            const migrated =
              sourceVersion < 3 &&
              c.id === 'preset-focal-buckets' &&
              c.config?.xDim === 'focal_length_bucket' &&
              c.title === 'Focal Length Distribution'
                ? {
                    ...c,
                    title: 'Focal Length (35mm) Distribution',
                    config: { ...c.config, xDim: 'focal_length_35mm_bucket' as const },
                  }
                : c;
            const width: SavedChartWidth =
              migrated.width === 'third' ||
              migrated.width === 'half' ||
              migrated.width === 'two_thirds' ||
              migrated.width === 'full'
                ? migrated.width
                : 'half';
            const row =
              typeof migrated.row === 'number' &&
              Number.isInteger(migrated.row) &&
              migrated.row >= 0
                ? migrated.row
                : undefined;
            return {
              ...migrated,
              width,
              height: migrated.height === 'full' ? 'full' : 'half',
              ...(row !== undefined ? { row } : {}),
            };
          })
        : createDefaultSavedCharts(),
    };
  } catch {
    return createDefaultWorkspace();
  }
}

// Imports must be validated before normalization. A missing section
// keeps current settings, whereas a malformed one rejects the whole edit.
export function parseWorkspaceImport(json: string, current: WorkspaceConfig): WorkspaceConfig {
  const parsed = JSON.parse(json) as Partial<WorkspaceConfig>;
  if (parsed.cleanupRules !== undefined) {
    if (parsed.version !== WORKSPACE_VERSION) throw new Error('Unsupported cleanup rules version.');
    checkCleanupInput(parsed.cleanupRules);
  }
  return {
    ...current,
    lensProfiles: parsed.lensProfiles === undefined
      ? current.lensProfiles : normalizeLensProfiles(parsed.lensProfiles),
    theme: parseThemePreference(parsed.theme, current.theme),
    cleanupRules: parsed.cleanupRules ? normalizeCleanupRules(parsed.cleanupRules) : current.cleanupRules,
    savedCharts: Array.isArray(parsed.savedCharts) ? parsed.savedCharts : current.savedCharts,
  };
}

export function saveWorkspace(config: WorkspaceConfig): boolean {
  try {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(config));
    return true;
  } catch {
    return false;
  }
}

export function exportWorkspaceJson(config: WorkspaceConfig): void {
  const blob = new Blob([JSON.stringify(config, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'lrstat-workspace.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
