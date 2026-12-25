import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, Info, Trash2, X } from 'lucide-react';
import {
  formatBytes,
  formatBytesPerItem,
  formatDurationMs,
  formatEditDuration,
  formatPercentSigFigs,
  formatPixelCount,
  formatProcessedTimestamp,
} from '../lib/snapshotMeta';
import type { SnapshotMetadata } from '../types/photo';
import type { Catalog } from '../lib/catalogSources';
import { duckdbEngine, type CatalogDiagnostics } from '../lib/duckdbEngine';

const SOURCE_NAMES: Record<Catalog['source'], string> = {
  lightroom: 'Lightroom import',
  snapshot: 'Snapshot file',
  restore: 'Loaded from browser cache',
  sample: 'Sample catalog',
  googleDrive: 'Google Drive',
};

function InfoItem({ label, value, valueTitle, children }: {
  label: string; value: ReactNode; valueTitle?: string; children?: ReactNode;
}) {
  return (
    <div className="catalog-info-item">
      <dt className="catalog-info-label">{label}</dt>
      <dd className="catalog-info-value" title={valueTitle}>{value}</dd>
      {children && <dd className="catalog-info-sub">{children}</dd>}
    </div>
  );
}

function scanRate(amount: number | undefined, ms: number | undefined): number | null {
  if (amount === undefined || !Number.isFinite(amount) || amount < 0 ||
      ms === undefined || !Number.isFinite(ms) || ms <= 0) return null;
  const rate = amount / (ms / 1000);
  return Number.isFinite(rate) ? rate : null;
}

interface CatalogInfoDialogProps {
  open: boolean;
  onClose: () => void;
  metadata: SnapshotMetadata | null;
  catalog?: Pick<Catalog, 'source' | 'scanAt'>;
  isSampleCatalog?: boolean;
  onDownloadParquet: () => void;
  clearing: boolean;
  onClearSnapshot: () => void;
}

export function CatalogInfoDialog({
  open,
  onClose,
  metadata,
  catalog,
  isSampleCatalog = false,
  onDownloadParquet,
  clearing,
  onClearSnapshot,
}: CatalogInfoDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [details, setDetails] = useState<{
    metadata: SnapshotMetadata;
    diagnostics: CatalogDiagnostics | null;
  } | null>(null);
  const [detailsError, setDetailsError] = useState<SnapshotMetadata | null>(null);

  useEffect(() => {
    if (!open || !metadata || details?.metadata === metadata) return;
    let cancelled = false;
    duckdbEngine.queryCatalogDiagnostics()
      .then(diagnostics => {
        if (!cancelled) setDetails({ metadata, diagnostics });
      })
      .catch(() => {
        if (!cancelled) setDetailsError(metadata);
      });
    return () => { cancelled = true; };
  }, [details, metadata, open]);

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

  const scanAt = formatProcessedTimestamp(catalog?.scanAt);
  const loaded = details?.metadata === metadata ? details : null;
  const diagnostics = loaded?.diagnostics;
  const detailsStatus = loaded || (metadata && detailsError === metadata)
    ? 'Unavailable'
    : 'Loading…';
  const photoVideoCount = metadata
    ? `${metadata.photoCount.toLocaleString()} photos · ${metadata.videoCount.toLocaleString()} videos`
    : '';
  const catalogPerItem = formatBytesPerItem(metadata?.sourceFileSizeBytes, metadata?.totalRows);
  const snapshotPct = formatPercentSigFigs(metadata?.parquetBytes, metadata?.sourceFileSizeBytes);
  const gpsPct = formatPercentSigFigs(metadata?.withGpsCount, metadata?.totalRows, 3);
  const altitudePct = formatPercentSigFigs(diagnostics?.altitudeCount ?? undefined, metadata?.withGpsCount, 3);
  const gpsDetail = [
    gpsPct && `${gpsPct} of items`,
    metadata?.withGpsCount && (altitudePct ? `${altitudePct} with altitude` :
      detailsStatus === 'Loading…' ? 'Loading altitude…' : 'Altitude unavailable'),
  ].filter(Boolean).join(' · ');
  const lightroomCount = metadata?.lightroomLocationCount;
  const lrstatCount = metadata?.offlineGpsFilled;
  const locationSources = lightroomCount !== undefined && Number.isInteger(lightroomCount) && lightroomCount >= 0 &&
    lrstatCount !== undefined && Number.isInteger(lrstatCount) && lrstatCount >= 0 &&
    metadata && lightroomCount + lrstatCount <= metadata.totalRows
    ? { lrstatCount, total: lightroomCount + lrstatCount }
    : null;
  const lrstatPct = formatPercentSigFigs(locationSources?.lrstatCount, locationSources?.total, 3);
  const readMegabytes = metadata?.bytesReadFromDisk === undefined
    ? undefined
    : metadata.bytesReadFromDisk / 1_000_000;
  const itemsPerSecond = scanRate(metadata?.totalRows, metadata?.scanDurationMs);
  const megabytesPerSecond = scanRate(readMegabytes, metadata?.scanDurationMs);
  const videoDetail = metadata?.videoCount && diagnostics?.videoSeconds != null
    ? `${formatEditDuration(diagnostics.videoSeconds)} of video`
    : metadata?.videoCount && detailsStatus === 'Unavailable' ? 'Video duration unavailable' : null;
  const editSeconds = diagnostics?.editSeconds;
  const toolActions = diagnostics?.toolActions;

  return (
    <dialog
      ref={dialogRef}
      className="import-dialog catalog-info-dialog"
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
          <>
            <dl className="catalog-info-grid">
              <InfoItem label="Catalog File" value={metadata.sourceFileName}>
                {metadata.catalogDbVersion && `Database version ${metadata.catalogDbVersion}`}
              </InfoItem>

              <InfoItem label="Catalog Scan Date" value={scanAt === '—' ? 'Unavailable' : (
                <time dateTime={catalog?.scanAt}>{scanAt}</time>
              )}>
                {catalog && SOURCE_NAMES[catalog.source]}
              </InfoItem>

              <InfoItem label="Catalog Size" value={formatBytes(metadata.sourceFileSizeBytes)}>
                {catalogPerItem}
              </InfoItem>

              <InfoItem label="Snapshot Size" value={formatBytes(metadata.parquetBytes)}>
                {snapshotPct && `${snapshotPct} of catalog`}
              </InfoItem>

              <InfoItem label="Items" value={metadata.totalRows.toLocaleString()}>
                {photoVideoCount}
              </InfoItem>

              <InfoItem label="Recorded Source Size" value={diagnostics?.recordedSourceBytes == null
                ? detailsStatus
                : formatBytes(diagnostics.recordedSourceBytes)}>
                {diagnostics?.medianSourceBytes != null && `Median ${formatBytes(diagnostics.medianSourceBytes)} per file`}
              </InfoItem>

              <InfoItem label="Scan Time" value={formatDurationMs(metadata.scanDurationMs)}>
                {itemsPerSecond !== null &&
                  `${itemsPerSecond.toLocaleString(undefined, { maximumFractionDigits: 0 })} items/s`}
              </InfoItem>

              <InfoItem label="File-reader Bytes" value={formatBytes(metadata.bytesReadFromDisk)}>
                {megabytesPerSecond !== null &&
                  `${megabytesPerSecond.toLocaleString(undefined, { maximumSignificantDigits: 3 })} MB/s scan rate`}
              </InfoItem>

              <InfoItem label="With GPS" value={metadata.withGpsCount.toLocaleString()}>
                {gpsDetail}
              </InfoItem>

              <InfoItem label="Included Locations" value={locationSources?.total.toLocaleString() ?? 'Unavailable'}>
                {locationSources === null ? 'Location sources unavailable'
                  : <>{lrstatPct ? `${lrstatPct} filled by LRStat` : 'No named locations'}
                    {' · '}{(metadata.totalRows - locationSources.total).toLocaleString()} unnamed</>}
              </InfoItem>

              <InfoItem label="Item Stats" value={diagnostics?.totalMegapixels == null
                ? detailsStatus
                : formatPixelCount(diagnostics.totalMegapixels)}>
                {videoDetail}
              </InfoItem>

              <InfoItem
                label="Editing Time"
                value={editSeconds == null ? detailsStatus : formatEditDuration(editSeconds)}
                valueTitle={editSeconds == null ? undefined : 'Estimated from Develop history with a 2-minute maximum gap'}
              >
                {toolActions != null && `${toolActions.toLocaleString()} ${toolActions === 1 ? 'action' : 'actions'} in Develop`}
              </InfoItem>
            </dl>
            {metadata.videoCount > 0 && <p className="card-subtitle">
              Item counts cover the full snapshot. Media filters can exclude copies, invalid dates and possible video clock resets.
            </p>}
            <p className="card-subtitle catalog-provenance">
              The .lrstat download contains the full catalog snapshot and can include file paths.
            </p>
          </>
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
