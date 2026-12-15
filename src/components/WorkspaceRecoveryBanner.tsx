import type { WorkspaceRecovery } from '../lib/useCatalogSession';
import { exportWorkspaceJson } from '../lib/workspaceStore';

interface Props {
  recovery: WorkspaceRecovery;
  busy: boolean;
  progress?: string;
  onOpen: () => void;
  onSave: () => void;
}

export function WorkspaceRecoveryBanner({ recovery, busy, progress, onOpen, onSave }: Props) {
  const { source, original, invalid, error } = recovery;
  const problems = invalid.problems.map(({ key, group, index, reason }) => (
    <div key={`${key}-${group}-${index}`}>{reason}</div>
  ));

  return (
    <div className="sample-banner" role="alert">
      <div style={{ overflowWrap: 'anywhere' }}>
        {source ? (
          <>
            <strong>Saved cleanup rules stopped the catalog from opening.</strong>
            {problems}
            <div>
              Open {source.kind === 'restore' ? 'your cached catalog'
                : source.kind === 'sample' ? 'the sample catalog' : source.file.name}
              {' '}with only these rules disabled. Your saved workspace stays unchanged.
            </div>
            {progress && <div>{progress}</div>}
          </>
        ) : (
          <>
            <strong>Temporary workspace.</strong> Review disabled rules in Cleanup.
            Save to replace your original workspace or reload to discard these edits.
            <details>
              <summary>Rules disabled on opening</summary>
              {problems}
            </details>
          </>
        )}
        {error && <div className="error-banner">{error}</div>}
      </div>
      <div className="sample-banner-actions">
        <button type="button" className="btn btn-sm" onClick={() => exportWorkspaceJson(original)}>
          Download original workspace
        </button>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy}
          onClick={source ? onOpen : onSave}>
          {source ? 'Open temporarily' : 'Save recovered workspace'}
        </button>
      </div>
    </div>
  );
}
