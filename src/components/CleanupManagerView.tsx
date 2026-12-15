import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { PanelCard } from './PanelCard';
import { LensReview, type LensReviewProps } from './LensReview';
import { ResetArrowIcon } from './SearchableFilterDropdown';
import {
  applyRegexList,
  createDefaultCleanupRules,
  hasCleanupModifications,
  parseCropFactorValue,
} from '../lib/defaultCleanupRules';
import { duckdbEngine, type RawAuditRow } from '../lib/duckdbEngine';
import type { CleanupRules, FieldCleanupRules } from '../types/photo';

type CleanupField =
  | 'camera'
  | 'lens'
  | 'cameraBrand'
  | 'lensBrand'
  | 'cropFactor'
  | 'country';

const FIELD_META: Record<
  CleanupField,
  { tabLabel: string; searchLabel: string; auditInputCol: string; auditOutputCol: string }
> = {
  camera: {
    tabLabel: 'Camera Models',
    searchLabel: 'camera model',
    auditInputCol: 'Raw Value',
    auditOutputCol: 'Cleaned Value',
  },
  cameraBrand: {
    tabLabel: 'Camera Brands',
    searchLabel: 'cleaned camera model',
    auditInputCol: 'Cleaned Camera Model',
    auditOutputCol: 'Brand',
  },
  cropFactor: {
    tabLabel: 'Crop Factors',
    searchLabel: 'cleaned camera model',
    auditInputCol: 'Cleaned Camera Model',
    auditOutputCol: 'Crop Factor',
  },
  lens: {
    tabLabel: 'Lenses',
    searchLabel: 'lens',
    auditInputCol: 'Raw Value',
    auditOutputCol: 'Cleaned Value',
  },
  lensBrand: {
    tabLabel: 'Lens Brands',
    searchLabel: 'cleaned lens',
    auditInputCol: 'Cleaned Lens',
    auditOutputCol: 'Brand',
  },
  country: {
    tabLabel: 'Countries',
    searchLabel: 'country',
    auditInputCol: 'Raw Value',
    auditOutputCol: 'Cleaned Value',
  },
};

type RuleSection = keyof FieldCleanupRules | 'reset';

const emptyRows: RawAuditRow[] = [];

function useCatalogAudit(field: CleanupField, cleanupVersion: number) {
  const [attempt, setAttempt] = useState(0);
  const query = useMemo(() => ({ field, cleanupVersion, attempt }), [field, cleanupVersion, attempt]);
  const [result, setResult] = useState<{ query: typeof query; rows?: RawAuditRow[]; error?: string }>();

  useEffect(() => {
    let cancelled = false;
    duckdbEngine.queryRawValueAudit(query.field).then(
      rows => { if (!cancelled) setResult({ query, rows }); },
      error => {
        const message = error instanceof Error ? error.message : String(error);
        if (!cancelled) setResult({ query, error: message || 'Please try again.' });
      }
    );
    return () => { cancelled = true; };
  }, [query]);

  // The heading and action buttons change before the replacement query runs.
  // Never offer to alias a row returned for another field or revision.
  const current = result?.query === query ? result : undefined;
  return {
    rows: current?.rows ?? emptyRows,
    error: current?.error,
    loading: !current,
    retry: () => setAttempt(n => n + 1),
  };
}

interface CleanupManagerViewProps {
  rules: CleanupRules;
  lensReview: Omit<LensReviewProps, 'cleanupVersion'>;
  cleanupVersion?: number;
  onChangeRules: (next: CleanupRules) => Promise<void>;
}

export function CleanupManagerView({
  rules,
  lensReview,
  cleanupVersion = 0,
  onChangeRules,
}: CleanupManagerViewProps) {
  const [field, setField] = useState<CleanupField>('camera');
  const { rows: auditRows, error: auditError, loading, retry } = useCatalogAudit(field, cleanupVersion);
  const [search, setSearch] = useState('');
  const [rxPattern, setRxPattern] = useState('');
  const [rxReplace, setRxReplace] = useState('');
  const [postRxPattern, setPostRxPattern] = useState('');
  const [postRxReplace, setPostRxReplace] = useState('');
  const [aliasFrom, setAliasFrom] = useState('');
  const [aliasTo, setAliasTo] = useState('');
  const [issue, setIssue] = useState<{ section: RuleSection; message: string } | null>(null);
  const [applying, setApplying] = useState(false);

  const fieldRules = rules[field];
  const isBrandField = field === 'cameraBrand' || field === 'lensBrand';
  const isCropField = field === 'cropFactor';
  const isMappingFirst = isBrandField || isCropField;
  const hasPostRegexes = field === 'camera' || field === 'lens';
  const postRegexes = fieldRules.postRegexes ?? [];
  const hasModifications = useMemo(() => hasCleanupModifications(rules), [rules]);
  const meta = FIELD_META[field];

  const handleSelectField = (nextField: CleanupField) => {
    setField(nextField);
    setSearch('');
    setRxPattern('');
    setRxReplace('');
    setPostRxPattern('');
    setPostRxReplace('');
    setAliasFrom('');
    setAliasTo('');
    setIssue(null);
  };

  const filteredAudit = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return auditRows;
    return auditRows.filter(
      (r) =>
        r.raw_value.toLowerCase().includes(q) ||
        r.camera_raw?.toLowerCase().includes(q) ||
        r.cleaned_value.toLowerCase().includes(q)
    );
  }, [auditRows, search]);

  const applyRules = async (section: RuleSection, next: CleanupRules) => {
    if (applying) return false;
    setApplying(true);
    setIssue(null);
    try {
      await onChangeRules(next);
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setIssue({ section, message: `Could not apply cleanup rules. ${detail}` });
      return false;
    } finally {
      setApplying(false);
    }
  };

  const updateField = (section: keyof FieldCleanupRules, next: FieldCleanupRules) =>
    applyRules(section, { ...rules, [field]: next });

  const ruleError = (section: RuleSection) => issue?.section === section && (
    <div className="error-banner" role="alert" style={{ overflowWrap: 'anywhere' }}>
      {issue.message}
    </div>
  );

  const handleAddRegex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rxPattern.trim()) return;
    let replacement = rxReplace;
    if (isCropField) {
      const parsed = parseCropFactorValue(rxReplace);
      if (parsed === null) {
        setIssue({
          section: 'regexes',
          message: 'Enter a valid crop factor between 0.1 and 30 (e.g. 1.0, 1.5, 2.73).',
        });
        return;
      }
      replacement = String(parsed);
    }
    const applied = await updateField('regexes', {
      ...fieldRules,
      regexes: [
        ...fieldRules.regexes,
        {
          id: `${field}-rx-${Date.now()}`,
          pattern: rxPattern,
          replacement,
          enabled: true,
        },
      ],
    });
    if (!applied) return;
    setRxPattern('');
    setRxReplace('');
  };

  const handleAddPostRegex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postRxPattern.trim()) return;
    const applied = await updateField('postRegexes', {
      ...fieldRules,
      postRegexes: [
        ...postRegexes,
        {
          id: `${field}-post-rx-${Date.now()}`,
          pattern: postRxPattern,
          replacement: postRxReplace,
          enabled: true,
        },
      ],
    });
    if (!applied) return;
    setPostRxPattern('');
    setPostRxReplace('');
  };

  const handleAddAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aliasFrom.trim() || !aliasTo.trim()) return;
    let targetVal = aliasTo.trim();
    if (isCropField) {
      const parsed = parseCropFactorValue(aliasTo);
      if (parsed === null) {
        setIssue({
          section: 'aliases',
          message: 'Enter a valid crop factor between 0.1 and 30 (e.g. 1.0, 1.5, 2.73).',
        });
        return;
      }
      targetVal = String(parsed);
    }
    const existingIdx = fieldRules.aliases.findIndex((a) => a.from === aliasFrom.trim());
    const nextAliases = [...fieldRules.aliases];
    if (existingIdx >= 0) {
      nextAliases[existingIdx] = {
        ...nextAliases[existingIdx],
        to: targetVal,
        enabled: true,
      };
    } else {
      nextAliases.unshift({
        id: `${field}-alias-${Date.now()}`,
        from: aliasFrom.trim(),
        to: targetVal,
        enabled: true,
      });
    }
    const applied = await updateField('aliases', { ...fieldRules, aliases: nextAliases });
    if (!applied) return;
    setAliasFrom('');
    setAliasTo('');
  };

  const regexSection = (
    <div key="regex-section" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {isMappingFirst && (
        <div className="card-header">
          <div>
            <h3 className="card-title">
              {isCropField
                ? `Fallback Crop Factor Patterns (${fieldRules.regexes.length})`
                : `Fallback Brand Patterns (${fieldRules.regexes.length})`}
            </h3>
            <p className="card-subtitle">
              {isCropField
                ? 'Without an exact override, LRStat checks case-insensitive regexes, then the bundled sensor database for the camera model.'
                : 'Case-insensitive regexes checked in order if no exact mapping matches; unmatched values default to Unknown.'}
            </p>
          </div>
        </div>
      )}

      {ruleError('regexes')}
      <form
        onChange={() => setIssue(null)}
        onSubmit={(e) => void handleAddRegex(e)}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
      >
        <input
          className="input"
          type="text"
          placeholder={
            isCropField
              ? 'Regex pattern (e.g. ^Canon EOS R)'
              : isBrandField
                ? 'Regex pattern (e.g. ^Sigma\\b)'
                : 'Regex pattern (e.g. @\\d+$)'
          }
          disabled={applying}
          value={rxPattern}
          onChange={(e) => setRxPattern(e.target.value)}
          style={{ flex: '1 1 160px' }}
        />
        <input
          className="input"
          type="text"
          placeholder={
            isCropField
              ? 'Crop factor (e.g. 1.0)'
              : isBrandField
                ? 'Brand name (e.g. Sigma)'
                : 'Replacement (empty to strip)'
          }
          disabled={applying}
          value={rxReplace}
          onChange={(e) => setRxReplace(e.target.value)}
          style={{ flex: '1 1 140px' }}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={applying}>
          <Plus size={14} aria-hidden="true" />
          <span>{isMappingFirst ? 'Add Pattern' : 'Add Regex'}</span>
        </button>
      </form>

      <div className="table-wrap" style={{ maxBlockSize: 220 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>On</th>
              <th>Pattern</th>
              <th>{isCropField ? 'Crop Factor' : isBrandField ? 'Brand' : 'Replacement'}</th>
              <th className="num">Action</th>
            </tr>
          </thead>
          <tbody>
            {fieldRules.regexes.length === 0 ? (
              <tr>
                <td colSpan={4} style={{ color: 'var(--text-muted)' }}>
                  No regex rules for {meta.tabLabel.toLowerCase()}.
                </td>
              </tr>
            ) : (
              fieldRules.regexes.map((rx) => (
                <tr key={rx.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={rx.enabled}
                      disabled={applying}
                      aria-label={`Toggle regex ${rx.pattern}`}
                      onChange={() =>
                        void updateField('regexes', {
                          ...fieldRules,
                          regexes: fieldRules.regexes.map((x) =>
                            x.id === rx.id ? { ...x, enabled: !x.enabled } : x
                          ),
                        })
                      }
                    />
                  </td>
                  <td>
                    <code>{rx.pattern}</code>
                  </td>
                  <td>
                    <code>{rx.replacement || '""'}</code>
                  </td>
                  <td className="num">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={applying}
                      aria-label={`Delete regex ${rx.pattern}`}
                      onClick={() =>
                        void updateField('regexes', {
                          ...fieldRules,
                          regexes: fieldRules.regexes.filter((x) => x.id !== rx.id),
                        })
                      }
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  const aliasSection = (
    <div key="alias-section" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {!isMappingFirst && (
        <div className="card-header" style={{ marginBlockStart: 8 }}>
          <div>
            <h3 className="card-title">Exact Aliases ({fieldRules.aliases.length})</h3>
            <p className="card-subtitle">Matched after regex normalization.</p>
          </div>
        </div>
      )}

      {ruleError('aliases')}
      <form
        onChange={() => setIssue(null)}
        onSubmit={(e) => void handleAddAlias(e)}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
      >
        <input
          className="input"
          type="text"
          placeholder={
            isCropField
              ? 'Cleaned camera model'
              : isBrandField
                ? `${meta.auditInputCol} name`
                : 'Raw / post-regex value'
          }
          disabled={applying}
          value={aliasFrom}
          onChange={(e) => setAliasFrom(e.target.value)}
          style={{ flex: '1 1 160px' }}
        />
        <input
          className="input"
          type="text"
          placeholder={
            isCropField
              ? 'Crop factor (e.g. 1.5, 2.73)'
              : isBrandField
                ? 'Brand name (e.g. Tamron)'
                : 'Clean display name'
          }
          disabled={applying}
          value={aliasTo}
          onChange={(e) => setAliasTo(e.target.value)}
          style={{ flex: '1 1 160px' }}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={applying}>
          <Plus size={14} aria-hidden="true" />
          <span>
            {isCropField ? 'Add Override' : isBrandField ? 'Add Mapping' : 'Add Alias'}
          </span>
        </button>
      </form>

      <div className="table-wrap" style={{ maxBlockSize: hasPostRegexes ? 280 : 360 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>On</th>
              <th>{isMappingFirst ? meta.auditInputCol : 'From'}</th>
              <th>{isCropField ? 'Crop Factor' : isBrandField ? 'Brand' : 'To'}</th>
              <th className="num">Action</th>
            </tr>
          </thead>
          <tbody>
            {fieldRules.aliases.map((al) => (
              <tr key={al.id}>
                <td>
                  <input
                    type="checkbox"
                    checked={al.enabled}
                    disabled={applying}
                    aria-label={`Toggle alias ${al.from}`}
                    onChange={() =>
                      void updateField('aliases', {
                        ...fieldRules,
                        aliases: fieldRules.aliases.map((x) =>
                          x.id === al.id ? { ...x, enabled: !x.enabled } : x
                        ),
                      })
                    }
                  />
                </td>
                <td>{al.from}</td>
                <td>
                  <strong>{al.to}</strong>
                </td>
                <td className="num">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={applying}
                    aria-label={`Delete alias ${al.from}`}
                    onClick={() =>
                      void updateField('aliases', {
                        ...fieldRules,
                        aliases: fieldRules.aliases.filter((x) => x.id !== al.id),
                      })
                    }
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  const postRegexSection = (
    <div key="post-regex-section" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="card-header" style={{ marginBlockStart: 8 }}>
        <div>
          <h3 className="card-title">
            Post-Cleanup Regex Rules ({postRegexes.length})
          </h3>
          <p className="card-subtitle">
            {field === 'camera'
              ? 'Applied last to cleaned values (after aliases and bundled camera DB names).'
              : 'Applied last to cleaned values (after exact aliases).'}
          </p>
        </div>
      </div>

      {ruleError('postRegexes')}
      <form
        onChange={() => setIssue(null)}
        onSubmit={(e) => void handleAddPostRegex(e)}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
      >
        <input
          className="input"
          type="text"
          placeholder={
            field === 'camera'
              ? 'Regex pattern (e.g. ^Sony Alpha\\s+)'
              : 'Regex pattern (e.g. \\s+USM$)'
          }
          disabled={applying}
          value={postRxPattern}
          onChange={(e) => setPostRxPattern(e.target.value)}
          style={{ flex: '1 1 160px' }}
        />
        <input
          className="input"
          type="text"
          placeholder={
            field === 'camera'
              ? 'Replacement (e.g. Sony α)'
              : 'Replacement (empty to strip)'
          }
          disabled={applying}
          value={postRxReplace}
          onChange={(e) => setPostRxReplace(e.target.value)}
          style={{ flex: '1 1 140px' }}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={applying}>
          <Plus size={14} aria-hidden="true" />
          <span>Add Post-Regex</span>
        </button>
      </form>

      <div className="table-wrap" style={{ maxBlockSize: 200 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>On</th>
              <th>Pattern</th>
              <th>Replacement</th>
              <th className="num">Action</th>
            </tr>
          </thead>
          <tbody>
            {postRegexes.length === 0 ? (
              <tr>
                <td colSpan={4} style={{ color: 'var(--text-muted)' }}>
                  No post-cleanup regex rules for {meta.tabLabel.toLowerCase()}.
                </td>
              </tr>
            ) : (
              postRegexes.map((rx) => (
                <tr key={rx.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={rx.enabled}
                      disabled={applying}
                      aria-label={`Toggle post-regex ${rx.pattern}`}
                      onChange={() =>
                        void updateField('postRegexes', {
                          ...fieldRules,
                          postRegexes: postRegexes.map((x) =>
                            x.id === rx.id ? { ...x, enabled: !x.enabled } : x
                          ),
                        })
                      }
                    />
                  </td>
                  <td>
                    <code>{rx.pattern}</code>
                  </td>
                  <td>
                    <code>{rx.replacement || '""'}</code>
                  </td>
                  <td className="num">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={applying}
                      aria-label={`Delete post-regex ${rx.pattern}`}
                      onClick={() =>
                        void updateField('postRegexes', {
                          ...fieldRules,
                          postRegexes: postRegexes.filter((x) => x.id !== rx.id),
                        })
                      }
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="card">
        <div
          className="panel-corner-row"
          style={{ gridTemplateColumns: '25px minmax(0, 1fr) 25px' }}
        >
          <div
            className="panel-corner-main"
            style={{
              gridColumn: 2,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
              textAlign: 'center',
            }}
          >
            <div>
              <h2 className="card-title">EXIF, Brand &amp; Location Cleanup Rules</h2>
              <p className="card-subtitle">
                Cleanup rules apply across catalogs. Lens review decisions apply to one snapshot
                and take priority over global rules.
              </p>
            </div>
            <div className="segmented" role="group" aria-label="Rule category">
              {(
                [
                  'camera',
                  'lens',
                  'cameraBrand',
                  'lensBrand',
                  'cropFactor',
                  'country',
                ] as CleanupField[]
              ).map((f) => (
                <button
                  key={f}
                  type="button"
                  disabled={applying}
                  aria-pressed={field === f}
                  onClick={() => handleSelectField(f)}
                >
                  {FIELD_META[f].tabLabel}
                </button>
              ))}
            </div>
          </div>
          <div className="panel-corner-actions" style={{ gridColumn: 3 }}>
            {hasModifications && (
              <button
                type="button"
                className="filter-reset-btn"
                aria-label="Reset cleanup rules to defaults"
                title="Reset cleanup rules to defaults"
                disabled={applying}
                onClick={() => void applyRules('reset', createDefaultCleanupRules())}
              >
                <ResetArrowIcon size={17} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
        {ruleError('reset')}
      </section>

      {field === 'lens' && <LensReview key={lensReview.snapshotId} {...lensReview} cleanupVersion={cleanupVersion} />}

      <div className="dashboard-grid">
        <PanelCard
          className="col-6"
          title={
            isCropField
              ? `Exact Crop Factor Overrides (${fieldRules.aliases.length})`
              : isBrandField
                ? `Exact Brand Mappings (${fieldRules.aliases.length})`
                : hasPostRegexes
                  ? `Pre-Cleanup Regex Rules (${fieldRules.regexes.length})`
                  : `Regex Rules (${fieldRules.regexes.length})`
          }
          subtitle={
            isCropField
              ? 'Checked before the bundled sensor database (overrides lensfun/LSC/AliceVision values).'
              : isBrandField
                ? 'Checked first against the cleaned model name (overrides fallback patterns).'
                : hasPostRegexes
                  ? field === 'camera'
                    ? 'Applied first to raw values before aliases and camera DB lookup.'
                    : 'Applied first to raw values before exact aliases.'
                  : 'Applied first in order to raw values.'
          }
        >
          {isMappingFirst ? (
            <>
              {aliasSection}
              {regexSection}
            </>
          ) : (
            <>
              {regexSection}
              {aliasSection}
              {hasPostRegexes && postRegexSection}
            </>
          )}
        </PanelCard>

        <PanelCard
          className="col-6"
          title={loading || auditError ? 'Live Catalog Audit' : `Live Catalog Audit (${auditRows.length})`}
          subtitle={
            isCropField ? (
              <>
                Resolved crop factor for every camera model in your catalog (from overrides or
                bundled sensor database). Click “Override” to customize.
              </>
            ) : isBrandField ? (
              <>
                Every cleaned {field === 'cameraBrand' ? 'camera model' : 'lens'} in your loaded
                catalog. Click “Map” to prefill a brand override.
              </>
            ) : (
              <>
                Every raw {meta.searchLabel} value in your loaded catalog. Click “Alias” to prefill
                a mapping.
              </>
            )
          }
          headerRight={
            <label className="filter-field">
              <Search size={14} aria-hidden="true" />
              <input
                type="text"
                placeholder={`Search ${meta.searchLabel}...`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          }
        >
          {loading && <p role="status">Loading catalog audit…</p>}
          {auditError && (
            <div role="alert" className="error-banner">
              Could not load the catalog audit. {auditError}{' '}
              <button type="button" className="btn btn-sm" onClick={retry}>Retry</button>
            </div>
          )}
          <div className="table-wrap" hidden={loading || !!auditError} style={{ maxBlockSize: 660 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{meta.auditInputCol}</th>
                  <th>{meta.auditOutputCol}</th>
                  {isCropField && <th>Source</th>}
                  <th className="num">Items</th>
                  <th className="num">Global rule</th>
                </tr>
              </thead>
              <tbody>
                {filteredAudit.map((row) => (
                  <tr key={JSON.stringify([row.raw_value, row.camera_raw, row.cleaned_value])}>
                    <td>{row.raw_value}{row.camera_raw && <div className="card-subtitle">{row.camera_raw}</div>}</td>
                    <td>
                      {isCropField ? (
                        row.source === 'override' ? (
                          <span className="badge" style={{ color: 'var(--accent)' }}>
                            {row.cleaned_value}
                          </span>
                        ) : (
                          row.cleaned_value
                        )
                      ) : row.cleaned_value !== row.raw_value ? (
                        <span className="badge" style={{ color: 'var(--accent)' }}>
                          {row.cleaned_value}
                        </span>
                      ) : (
                        row.cleaned_value
                      )}
                    </td>
                    {isCropField && (
                      <td>
                        {row.source === 'override' ? (
                          <span className="badge" style={{ color: 'var(--accent)' }}>
                            Override
                          </span>
                        ) : row.source === 'database' ? (
                          <span className="badge">Sensor DB</span>
                        ) : (
                          <span className="badge" style={{ color: 'var(--text-muted)' }}>
                            Unmatched
                          </span>
                        )}
                      </td>
                    )}
                    <td className="num">{row.photo_count.toLocaleString()}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={applying}
                        onClick={() => {
                          setAliasFrom(field === 'lens' ? applyRegexList(row.raw_value, rules.lens.regexes) : row.raw_value);
                          setAliasTo(
                            isCropField
                              ? row.crop_factor !== null && row.crop_factor !== undefined
                                ? String(row.crop_factor)
                                : ''
                              : row.cleaned_value
                          );
                          setIssue(null);
                        }}
                      >
                        {isCropField ? 'Override' : isBrandField ? 'Map' : 'Alias'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </PanelCard>
      </div>
    </div>
  );
}
