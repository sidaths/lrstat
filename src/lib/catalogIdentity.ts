export function isFingerprint(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

// A failed digest must leave profiles detached, even on an insecure origin.
export async function digestHex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) return '';
  try {
    const view = bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : bytes.slice();
    const digest = await crypto.subtle.digest('SHA-256', view);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

const providerUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

// Keep the provider UUID inside the reader. Count malformed rows towards
// ambiguity and bound text in both UTF-8 and UTF-16 before SQLite transfers it.
export async function readCatalogId(query: (sql: string) => Promise<unknown[][]>): Promise<string | undefined> {
  const rows = await query(`
    SELECT CASE WHEN typeof(value) = 'text' AND octet_length(value) IN (36, 72)
      THEN CASE WHEN instr(value, char(0)) = 0 THEN value END END
    FROM Adobe_variablesTable WHERE name = 'Adobe_storeProviderID' LIMIT 2
  `);
  const value = rows[0]?.[0];
  if (rows.length !== 1 || typeof value !== 'string' || !providerUuid.test(value)) return undefined;
  const bytes = new TextEncoder().encode(`lrstat:Adobe_storeProviderID:v1:${value.toLowerCase()}`);
  return (await digestHex(bytes)) || undefined;
}
