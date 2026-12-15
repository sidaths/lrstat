import type { CleanupRules } from '../types/photo';
import { lookupCameraMetadata, type CameraSensorDb } from './cameraSensors';
import { applyExactAlias, matchCropPattern } from './defaultCleanupRules';
import { buildCameraInputsSql, buildCameraNamesSql, sqlQuote } from './sqlQueryBuilder';
import { projectCameraAttributes, type CameraValue } from './cameraPreview';

type CameraInput = Pick<CameraValue, 'raw' | 'key' | 'count'>;
type CameraName = { raw: string; name: string; brandIndex: number | null };

// Apply and preview share this pipeline. Both replacement stages run in
// DuckDB so a capture group means exactly the same thing to display names,
// sensor lookup, brand rules and overrides.
export async function resolveCameras(
  rules: CleanupRules, sensorDb: Promise<CameraSensorDb | null>,
  query: <T>(sql: string, label: string) => Promise<T[]>,
  recorded?: readonly CameraInput[]
): Promise<CameraValue[]> {
  // An exact rename never changes the first replacement pass. A draft
  // can reuse all committed match keys and counts without scanning photos.
  const [db, inputs] = await Promise.all([
    sensorDb, recorded ?? query<CameraInput>(buildCameraInputsSql(rules), 'distinct:camera_raw'),
  ]);
  if (!inputs.length) return [];
  const cameras = inputs.map(({ raw, key, count }) => {
    const alias = applyExactAlias(key, rules.camera.aliases);
    const normalized = key !== (raw.trim() || 'Unknown');
    const replacement = alias ?? (normalized ? key : undefined);
    const known = !!raw && raw !== 'Unknown';
    const reported = known ? lookupCameraMetadata(db, raw) : null;
    // A replacement can supply missing sensor details. It cannot tell us
    // which name the database would have offered for the recorded spelling.
    const meta = reported ?? (known && replacement ? lookupCameraMetadata(db, replacement) : null);
    const databaseName = reported?.displayName ?? null;
    const mid = replacement ?? databaseName ?? key;
    let nameSource: CameraValue['nameSource'];
    if (alias !== null) nameSource = 'alias';
    else if (normalized) nameSource = 'normalized';
    else if (databaseName) nameSource = 'database';
    else nameSource = key === 'Unknown' ? 'missing' : 'recorded';
    return { raw, key, count, databaseName, mid, nameSource, known, meta };
  });
  const names = await query<CameraName>(buildCameraNamesSql(rules, cameras),
    recorded ? 'camera:preview' : 'camera:names');
  const byRaw = new Map(names.map(row => [row.raw, row]));
  const evidence = cameras.map(({ raw, key, count, databaseName, mid, nameSource, known, meta }) => {
    const resolved = byRaw.get(raw);
    if (!resolved) throw new Error('Could not resolve a recorded camera name.');
    const { name, brandIndex } = resolved;
    const phone = known && !meta && /^(iPhone|iPad)/i.test(name);
    const brandRule = brandIndex === null ? null : rules.cameraBrand.regexes[brandIndex];
    const label = brandRule?.replacement.trim();
    // Empty and Unknown pattern results defer to the sensor database.
    const brandPattern = label && label !== 'Unknown' ? label : null;
    const cropMatch = known ? matchCropPattern(raw, name, rules.cropFactor) : null;
    return {
      raw, key, count, databaseName, mid, nameSource, name,
      brandPattern, brandPatternId: brandPattern && brandRule ? brandRule.id : null,
      databaseBrand: meta?.brand || null,
      cropPattern: cropMatch?.value ?? null, cropPatternId: cropMatch?.id ?? null,
      databaseCrop: meta?.cropFactor ?? null,
      mount: meta?.mount ?? (phone ? 'Fixed Lens' : 'Unknown'),
      type: meta?.type ?? (phone ? 'Smartphone' : 'Unknown'),
    };
  });
  return projectCameraAttributes(rules, evidence);
}

export function cameraMetadataValues(cameras: readonly CameraValue[]): string {
  const optional = (value: string | null) => value === null ? 'NULL' : sqlQuote(value);
  return cameras.map(v => `(${sqlQuote(v.raw)}, ${sqlQuote(v.key)}, ${v.count}, ` +
    `${optional(v.databaseName)}, ` +
    `${sqlQuote(v.mid)}, ${sqlQuote(v.nameSource)}, ` +
    `${sqlQuote(v.name)}, ${sqlQuote(v.brand)}, ${sqlQuote(v.mount)}, ${sqlQuote(v.type)}, ` +
    `${v.crop ?? 'NULL'}, ${sqlQuote(v.source)}, ` +
    `${optional(v.brandAliasId)}, ${optional(v.brandPattern)}, ${optional(v.brandPatternId)}, ${optional(v.databaseBrand)}, ` +
    `${optional(v.cropKey)}, ${optional(v.cropAliasId)}, ${v.cropPattern ?? 'NULL'}, ` +
    `${optional(v.cropPatternId)}, ${v.databaseCrop ?? 'NULL'})`).join(', ');
}
