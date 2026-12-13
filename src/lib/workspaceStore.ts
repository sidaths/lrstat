import type { SavedChart, WorkspaceConfig } from '../types/photo';
import { createDefaultCleanupRules, normalizeCleanupRules } from './defaultCleanupRules';
import { parseThemePreference, WORKSPACE_STORAGE_KEY } from './theme';

export const WORKSPACE_VERSION = 2;

export function createDefaultSavedCharts(): SavedChart[] {
  return [
    {
      id: 'preset-cam-year',
      title: 'Shots per Year by Camera',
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
    savedCharts: createDefaultSavedCharts(),
  };
}

export function loadWorkspace(): WorkspaceConfig {
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return createDefaultWorkspace();
    const parsed = JSON.parse(raw) as Partial<WorkspaceConfig>;
    return {
      version: WORKSPACE_VERSION,
      theme: parseThemePreference(parsed.theme, 'system'),
      cleanupRules: normalizeCleanupRules(
        parsed.cleanupRules,
        (parsed.version ?? 1) < WORKSPACE_VERSION
      ),
      savedCharts: Array.isArray(parsed.savedCharts)
        ? parsed.savedCharts.map((c) => ({
            ...c,
            height: c.height === 'full' ? 'full' : 'half',
          }))
        : createDefaultSavedCharts(),
    };
  } catch {
    return createDefaultWorkspace();
  }
}

export function saveWorkspace(config: WorkspaceConfig): void {
  try {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore quota errors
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
