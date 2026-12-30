import { formatProcessedTimestamp } from '../lib/snapshotMeta';

export function CleanupUpdated({ at }: { at?: string }) {
  return at ? <small>Updated <time dateTime={at}>{formatProcessedTimestamp(at)}</time></small> : null;
}
