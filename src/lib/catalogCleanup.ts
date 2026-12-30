import type { LensProfile, WorkspaceConfig } from '../types/photo';
import type { Catalog } from './catalogSources';
import { compactLensProfiles } from './compactLensProfiles';
import type { DuckDbEngine } from './duckdbEngine';

// Before catalog IDs, a profile stored a user-editable name and a hash of
// one scan. A matching name alone, or one familiar camera, is weak evidence.
// Test the actual saved scopes once against the candidate's unfiltered rows.
export async function migrateCatalogCleanup(
  engine: Pick<DuckDbEngine, 'previewLensDecisions'>, catalog: Catalog, workspace: WorkspaceConfig,
): Promise<WorkspaceConfig> {
  const { catalogId, sourceFileName, totalRows } = catalog.metadata;
  const profiles = workspace.lensProfiles;
  if (!catalog.id || catalog.sample || !catalogId || !profiles?.length) return workspace;

  // Once linked, a later scan must never revive a previously ambiguous
  // profile just because photos from another body have appeared.
  const linked = profiles.find(p => p.catalogId === catalogId);
  const exact = profiles.find(p => p.snapshotId === catalog.id);
  if (exact?.catalogId && exact.catalogId !== catalogId) return workspace;
  const canInfer = !linked && /\.lrcat$/i.test(sourceFileName) && !profiles.some(p =>
    p.catalogId && p.name === sourceFileName);
  const candidates = canInfer ? profiles.filter(p => p !== exact && !p.catalogId &&
    p.name === sourceFileName && p.decisions.some(d => d.body)) : [];

  const promote = new Map<LensProfile, LensProfile>();
  if (exact && !exact.catalogId) promote.set(exact, { ...exact, catalogId });
  if (candidates.length) {
    const counts = await engine.previewLensDecisions(candidates.flatMap(p => p.decisions));
    let offset = 0;
    for (const profile of candidates) {
      const matching = profile.decisions.filter((_, i) => counts[offset + i] > 0);
      offset += profile.decisions.length;
      const bodies = new Set(matching.map(d => d.body?.trim().toLowerCase())
        .filter(body => body && !/^(?:unknown|0+|-+|n\/a|none|null)$/.test(body)));
      if (bodies.size >= 2) promote.set(profile, { ...profile, catalogId, decisions: matching });
    }
  }
  if (!promote.size) return workspace;

  // Attach the consolidated profile to this scan. Later scans only read it.
  const lensProfiles = compactLensProfiles(profiles.map(p => promote.get(p) ?? p)).map(p =>
    p.catalogId === catalogId
      ? { ...p, name: linked?.name ?? p.name, snapshotId: catalog.id, scanAt: catalog.scanAt, itemCount: totalRows }
      : p);
  return { ...workspace, lensProfiles };
}
