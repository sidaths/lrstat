import { useEffect, useRef } from 'react';
import { Download, Info, Trash2, X } from 'lucide-react';
import {
  formatBytes,
  formatBytesPerItem,
  formatDurationMs,
  formatPercentSigFigs,
  formatProcessedTimestamp,
} from '../lib/snapshotMeta';
import type { SnapshotMetadata } from '../types/photo';

interface CatalogInfoDialogProps {
  open: boolean;
  onClose: () => void;
  metadata: SnapshotMetadata | null;
  isSampleCatalog?: boolean;
  onDownloadParquet: () => void;
  clearing: boolean;
  onClearSnapshot: () => void;
}

export function CatalogInfoDialog({
  open,
  onClose,
  metadata,
  isSampleCatalog = false,
  onDownloadParquet,
  clearing,
  onClearSnapshot,
}: CatalogInfoDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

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
      if (pressedOutside && outside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  const readPct =
    metadata?.sourceFileSizeBytes && metadata.bytesReadFromDisk !== undefined
      ? `${((metadata.bytesReadFromDisk / metadata.sourceFileSizeBytes) * 100).toFixed(1)}% of file`
      : null;

  const catalogPerItem = formatBytesPerItem(metadata?.sourceFileSizeBytes, metadata?.totalRows);
  const snapshotPct = formatPercentSigFigs(
    metadata?.parquetBytes,
    metadata?.sourceFileSizeBytes,
    2
  );

  const pct = (n: number) =>
    metadata && metadata.totalRows > 0
      ? ((n / metadata.totalRows) * 100).toFixed(1)
      : '0.0';

  const noLocationCount = metadata
    ? Math.max(
        0,
        metadata.totalRows - metadata.lightroomLocationCount - metadata.offlineGpsFilled
      )
    : 0;

  return (
    <dialog
      ref={dialogRef}
      className="import-dialog"
      aria-labelledby="catalog-info-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (open) onClose();
      }}
    >
      <div className="dialog-body">
        <div className="dialog-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Info size={18} color="var(--accent)" aria-hidden="true" />
            <h1 id="catalog-info-title">Catalog &amp; Snapshot Info</h1>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {metadata ? (
          <dl className="catalog-info-grid">
            <div className="catalog-info-item">
              <dt className="catalog-info-label">Catalog File</dt>
              <dd className="catalog-info-value">{metadata.sourceFileName}</dd>
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Lightroom DB Version</dt>
              <dd className="catalog-info-value">{metadata.catalogDbVersion || '—'}</dd>
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Processed</dt>
              <dd className="catalog-info-value">
                {formatProcessedTimestamp(metadata.ingestedAt)}
              </dd>
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Scan Time</dt>
              <dd className="catalog-info-value">{formatDurationMs(metadata.scanDurationMs)}</dd>
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Catalog Size</dt>
              <dd className="catalog-info-value">
                {formatBytes(metadata.sourceFileSizeBytes)}
              </dd>
              {catalogPerItem && <dd className="catalog-info-sub">{catalogPerItem}</dd>}
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Disk Read</dt>
              <dd className="catalog-info-value">{formatBytes(metadata.bytesReadFromDisk)}</dd>
              {readPct && <dd className="catalog-info-sub">{readPct}</dd>}
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Snapshot Size</dt>
              <dd className="catalog-info-value">{formatBytes(metadata.parquetBytes)}</dd>
              {snapshotPct && <dd className="catalog-info-sub">{snapshotPct} of catalog</dd>}
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Items</dt>
              <dd className="catalog-info-value">{metadata.totalRows.toLocaleString()}</dd>
              <dd className="catalog-info-sub">
                {metadata.photoCount.toLocaleString()} photos · {metadata.videoCount.toLocaleString()} videos
              </dd>
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">With GPS</dt>
              <dd className="catalog-info-value">{metadata.withGpsCount.toLocaleString()}</dd>
              <dd className="catalog-info-sub">{pct(metadata.withGpsCount)}% of items</dd>
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Without GPS</dt>
              <dd className="catalog-info-value">{metadata.withoutGpsCount.toLocaleString()}</dd>
              <dd className="catalog-info-sub">{pct(metadata.withoutGpsCount)}% of items</dd>
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Included Locations</dt>
              <dd className="catalog-info-value">
                {metadata.lightroomLocationCount.toLocaleString()}
              </dd>
              <dd className="catalog-info-sub">
                {pct(metadata.lightroomLocationCount)}% from Lightroom
              </dd>
            </div>

            <div className="catalog-info-item">
              <dt className="catalog-info-label">Filled by LRStat</dt>
              <dd className="catalog-info-value">{metadata.offlineGpsFilled.toLocaleString()}</dd>
              <dd className="catalog-info-sub">
                {pct(metadata.offlineGpsFilled)}% via offline GPS · {noLocationCount.toLocaleString()} unnamed
              </dd>
            </div>
          </dl>
        ) : (
          <p className="card-subtitle">No catalog loaded.</p>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            flexWrap: 'wrap',
            gap: 8,
            marginBlockStart: 4,
          }}
        >
          {metadata && (
            <>
              <button
                type="button"
                className="btn btn-danger-ghost"
                style={{ marginInlineEnd: 'auto' }}
                disabled={clearing}
                onClick={onClearSnapshot}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>{isSampleCatalog ? 'Exit Sample Catalog' : 'Clear Cache'}</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  onDownloadParquet();
                }}
              >
                <Download size={15} aria-hidden="true" />
                <span>
                  Download <code>.lrstat</code>
                </span>
              </button>
            </>
          )}
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}
