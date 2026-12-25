import { useEffect, useRef, useState } from 'react';
import { Check, FileSpreadsheet, Loader2, ShieldCheck, Upload, X } from 'lucide-react';
import type { IngestProgress } from '../types/photo';
import type { CatalogFile } from '../lib/catalogSources';
import { getImportProgressView, type ImportKind } from '../lib/importProgressSteps';
import { formatBytes, formatEditDuration } from '../lib/snapshotMeta';
import { BrandLogo } from './BrandLogo';

interface ImportDialogProps {
  open: boolean;
  onClose: () => void;
  onSelect: (source: CatalogFile) => Promise<void>;
  progress: IngestProgress | null;
  busy: boolean;
  error: string | null;
  hasOpenCatalog: boolean;
}

const itemCountFormat = new Intl.NumberFormat();
const SCAN_ESTIMATE_STALE_MS = 5000;

export function ImportDialog({
  open,
  onClose,
  onSelect,
  progress,
  busy,
  error,
  hasOpenCatalog,
}: ImportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const errorHeading = useRef<HTMLParagraphElement>(null);
  const [enableOfflineGps, setEnableOfflineGps] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [expiredEstimate, setExpiredEstimate] = useState<IngestProgress | null>(null);
  const [selectedFile, setSelectedFile] = useState<{
    name: string;
    size: number;
    kind: ImportKind;
  } | null>(null);

  useEffect(() => {
    if (error) errorHeading.current?.focus();
  }, [error]);

  useEffect(() => {
    if (!open || (!busy && !progress && !error)) {
      setSelectedFile(null);
    }
  }, [open, busy, progress, error]);

  useEffect(() => {
    if (!open || !busy || !progress?.scanElapsedMs) return;
    const timer = window.setTimeout(() => setExpiredEstimate(progress), SCAN_ESTIMATE_STALE_MS);
    return () => window.clearTimeout(timer);
  }, [open, busy, progress]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light-dismiss for browsers without `closedBy` on HTMLDialogElement
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (!busy && pressedOutside && outside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [busy]);

  const handleFile = async (file: File | undefined) => {
    if (!file || busy) return;
    const lower = file.name.toLowerCase();
    const kind: ImportKind =
      lower.endsWith('.lrstat') || lower.endsWith('.parquet') ? 'snapshot' : 'lightroom';
    setSelectedFile({ name: file.name, size: file.size, kind });
    if (kind === 'snapshot') {
      await onSelect({ kind: 'snapshot', file });
    } else {
      await onSelect({ kind: 'lightroom', file, enableOfflineGps });
    }
  };

  const kind = selectedFile?.kind ?? 'lightroom';
  const progressView = progress ? getImportProgressView(progress, kind) : null;
  const showActiveProgress = open && busy && progress !== null && progressView !== null;
  const isScanning = kind === 'lightroom' && progress?.stage === 'querying_photos';
  const eta = expiredEstimate !== progress ? progressView?.scanEta : null;
  const stats = progress?.scanStats;

  return (
    <dialog
      ref={dialogRef}
      className="import-dialog"
      aria-labelledby="import-dialog-title"
      {...({ closedby: busy ? 'none' : 'any' } as Record<string, string>)}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={() => {
        if (open) onClose();
      }}
    >
      <div className="dialog-body">
        <div className="dialog-header">
          <h1 id="import-dialog-title">Import Lightroom Catalog or Snapshot</h1>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            disabled={busy}
            aria-label="Close dialog"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {showActiveProgress ? (
          <section className="import-progress-panel" aria-labelledby="import-progress-title">
            <BrandLogo size={44} className="boot-logo" />
            <h2 id="import-progress-title">{progressView.title}</h2>

            {selectedFile && (
              <div className="boot-meta-pill import-file">
                <span className="import-file-name" title={selectedFile.name}>{selectedFile.name}</span>
                {Number.isFinite(selectedFile.size) && selectedFile.size >= 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular">{formatBytes(selectedFile.size)}</span>
                  </>
                )}
              </div>
            )}

            <div className="import-meter">
              <p className="import-status" id="import-status" role="status">
                {progress.message}
              </p>

              {(progress.totalRows !== undefined || progressView.roundedPercent !== null) && (
                <div className="boot-progress-row import-meter-summary">
                  {progress.totalRows !== undefined && (
                    <span id="import-item-count" className="tabular">
                      {isScanning && progress.rowsProcessed !== undefined && progress.totalRows > 0
                        ? `${itemCountFormat.format(progress.rowsProcessed)} of ${itemCountFormat.format(progress.totalRows)} items scanned`
                        : `${itemCountFormat.format(progress.totalRows)} catalog items`}
                    </span>
                  )}
                  {progressView.roundedPercent !== null && (
                    <span className="import-estimate">
                      <span className="boot-progress-pct tabular">{progressView.roundedPercent}%</span>
                      {eta && <span id="import-time-remaining">{eta}</span>}
                    </span>
                  )}
                </div>
              )}

              <progress
                className="boot-progress"
                aria-label={isScanning ? 'Catalog scan progress' : 'Import progress'}
                aria-describedby={[
                  'import-status',
                  progress.totalRows !== undefined && 'import-item-count',
                  eta && 'import-time-remaining',
                ].filter(Boolean).join(' ') || undefined}
                value={progressView.roundedPercent ?? undefined}
                max={100}
              />
            </div>

            {stats && (
              <dl className="import-scan-stats" aria-label="Catalog counts so far">
                <div>
                  <dt>Photos</dt>
                  <dd className="tabular">{itemCountFormat.format(stats.photoCount)}</dd>
                </div>
                <div>
                  <dt>Videos</dt>
                  <dd className="tabular">{itemCountFormat.format(stats.videoCount)}</dd>
                </div>
                <div>
                  <dt>Items with GPS</dt>
                  <dd className="tabular">{itemCountFormat.format(stats.withGpsCount)}</dd>
                </div>
              </dl>
            )}

            {isScanning && progress.editEstimate && (
              <p className="import-edit-estimate">
                Estimated editing so far · <strong>{formatEditDuration(progress.editEstimate.seconds)}</strong>
                {' across '}{itemCountFormat.format(progress.editEstimate.photos)}
                {progress.editEstimate.photos === 1 ? ' photo' : ' photos'}
              </p>
            )}

            <ol className="boot-steps">
              {progressView.steps.map((step) => (
                <li
                  key={step.label}
                  className={`boot-step is-${step.status}`}
                  aria-current={step.status === 'active' ? 'step' : undefined}
                >
                  {step.status === 'done' && <Check size={14} aria-hidden="true" />}
                  {step.status === 'active' && (
                    <Loader2 size={14} className="is-spinning" aria-hidden="true" />
                  )}
                  {step.status === 'pending' && <span className="boot-step-dot" aria-hidden="true" />}
                  <span>{step.label}</span>
                </li>
              ))}
            </ol>
          </section>
        ) : (
          <>
            {error && (
              <div className="error-banner import-error">
                <p ref={errorHeading} tabIndex={-1} role="alert">
                  {selectedFile ? <>Couldn’t open <strong>{selectedFile.name}</strong>. </> : 'Couldn’t open the catalog. '}
                  {kind === 'snapshot'
                    ? 'Choose a different snapshot or export the snapshot again.'
                    : 'Choose a Lightroom Classic catalog or a snapshot.'}
                  {hasOpenCatalog && ' Your open catalog is unchanged.'}
                </p>
                <details>
                  <summary>Technical details</summary>
                  <pre>{error}</pre>
                </details>
              </div>
            )}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                fontSize: 12,
                lineHeight: 1.45,
                color: 'var(--text-muted)',
              }}
            >
              <ShieldCheck
                size={32}
                color="var(--success)"
                style={{ flexShrink: 0 }}
                aria-hidden="true"
              />
              <span>
                Runs 100% locally in your browser: your <code>.lrcat</code> never leaves your machine
                or gets modified. Snapshots are cached in your browser for revisits &amp; can be
                downloaded as <code>.lrstat</code> files. A successful import replaces the cached catalog
                for the next visit. Other tabs keep their open catalog until you reload them.
              </span>
            </div>

            <div
              className={`dropzone ${dragging ? 'is-dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void handleFile(e.dataTransfer.files[0]);
              }}
            >
              <Upload size={28} color="var(--accent)" aria-hidden="true" />
              <strong>
                Drop your <code>.lrcat</code> catalog or <code>.lrstat</code> snapshot here
              </strong>
              <p className="card-subtitle">
                Supports multi-GB Lightroom Classic catalogs (reads only metadata B-tree pages).
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".lrcat,.lrstat,.parquet"
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                autoFocus
                onClick={() => fileInputRef.current?.click()}
              >
                <FileSpreadsheet size={16} aria-hidden="true" />
                <span>
                  Choose <code>.lrcat</code> or <code>.lrstat</code> File
                </span>
              </button>
            </div>

            <label
              className="filter-toggle"
              style={{ justifyContent: 'space-between', padding: '10px 12px' }}
            >
              <span>
                <strong>Offline GPS → Country fallback</strong>
                <br />
                <span className="card-subtitle">
                  Fills missing countries locally using GPS and bundled Natural Earth boundaries.
                  Location Source distinguishes polygon matches from nearby coastal estimates.
                </span>
              </span>
              <input
                type="checkbox"
                checked={enableOfflineGps}
                disabled={busy}
                onChange={(e) => setEnableOfflineGps(e.target.checked)}
              />
            </label>
          </>
        )}

      </div>
    </dialog>
  );
}
