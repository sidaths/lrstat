import { useEffect, useMemo, useState } from 'react';
import { Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { PanelCard } from './PanelCard';
import { createDefaultCleanupRules } from '../lib/defaultCleanupRules';
import { duckdbEngine, type RawAuditRow } from '../lib/duckdbEngine';
import type { CleanupRules } from '../types/photo';

type CleanupField = 'camera' | 'cameraBrand' | 'lens' | 'lensBrand' | 'country';

const FIELD_META: Record<
  CleanupField,
  { tabLabel: string; searchLabel: string; auditInputCol: string; auditOutputCol: string }
> = {
  camera: {
    tabLabel: 'Cameras',
    searchLabel: 'camera',
    auditInputCol: 'Raw Value',
    auditOutputCol: 'Cleaned Value',
  },
  cameraBrand: {
    tabLabel: 'Body Brands',
    searchLabel: 'cleaned camera',
    auditInputCol: 'Cleaned Camera',
    auditOutputCol: 'Brand',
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

interface CleanupManagerViewProps {
  rules: CleanupRules;
  cleanupVersion?: number;
  onChangeRules: (next: CleanupRules) => Promise<void>;
}

export function CleanupManagerView({
  rules,
  cleanupVersion = 0,
  onChangeRules,
}: CleanupManagerViewProps) {
  const [field, setField] = useState<CleanupField>('camera');
  const [auditRows, setAuditRows] = useState<RawAuditRow[]>([]);
  const [search, setSearch] = useState('');
  const [rxPattern, setRxPattern] = useState('');
  const [rxReplace, setRxReplace] = useState('');
  const [aliasFrom, setAliasFrom] = useState('');
  const [aliasTo, setAliasTo] = useState('');
  const [applying, setApplying] = useState(false);

  const fieldRules = rules[field];
  const isBrandField = field === 'cameraBrand' || field === 'lensBrand';
  const meta = FIELD_META[field];

  const handleSelectField = (nextField: CleanupField) => {
    setField(nextField);
    setSearch('');
    setRxPattern('');
    setRxReplace('');
    setAliasFrom('');
    setAliasTo('');
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await duckdbEngine.queryRawValueAudit(field);
      if (!cancelled) setAuditRows(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [field, cleanupVersion]);

  const filteredAudit = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return auditRows;
    return auditRows.filter(
      (r) =>
        r.raw_value.toLowerCase().includes(q) ||
        r.cleaned_value.toLowerCase().includes(q)
    );
  }, [auditRows, search]);

  const updateField = async (nextField: CleanupRules[CleanupField]) => {
    setApplying(true);
    try {
      await onChangeRules({ ...rules, [field]: nextField });
    } finally {
      setApplying(false);
    }
  };

  const handleAddRegex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rxPattern.trim()) return;
    await updateField({
      ...fieldRules,
      regexes: [
        ...fieldRules.regexes,
        {
          id: `${field}-rx-${Date.now()}`,
          pattern: rxPattern,
          replacement: rxReplace,
          enabled: true,
        },
      ],
    });
    setRxPattern('');
    setRxReplace('');
  };

  const handleAddAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aliasFrom.trim() || !aliasTo.trim()) return;
    const existingIdx = fieldRules.aliases.findIndex((a) => a.from === aliasFrom.trim());
    const nextAliases = [...fieldRules.aliases];
    if (existingIdx >= 0) {
      nextAliases[existingIdx] = {
        ...nextAliases[existingIdx],
        to: aliasTo.trim(),
        enabled: true,
      };
    } else {
      nextAliases.unshift({
        id: `${field}-alias-${Date.now()}`,
        from: aliasFrom.trim(),
        to: aliasTo.trim(),
        enabled: true,
      });
    }
    await updateField({ ...fieldRules, aliases: nextAliases });
    setAliasFrom('');
    setAliasTo('');
  };

  const handleResetDefaults = async () => {
    setApplying(true);
    try {
      await onChangeRules(createDefaultCleanupRules());
    } finally {
      setApplying(false);
    }
  };

  const regexSection = (
    <div key="regex-section" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {isBrandField && (
        <div className="card-header">
          <div>
            <h3 className="card-title">
              Fallback Brand Patterns ({fieldRules.regexes.length})
            </h3>
            <p className="card-subtitle">
              Case-insensitive regexes checked in order if no exact mapping matches; unmatched
              values default to <code>Unknown</code>.
            </p>
          </div>
        </div>
      )}

      <form
        onSubmit={(e) => void handleAddRegex(e)}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
      >
        <input
          className="input"
          type="text"
          placeholder={isBrandField ? 'Regex pattern (e.g. ^Sigma\\b)' : 'Regex pattern (e.g. @\\d+$)'}
          value={rxPattern}
          onChange={(e) => setRxPattern(e.target.value)}
          style={{ flex: '1 1 160px' }}
        />
        <input
          className="input"
          type="text"
          placeholder={isBrandField ? 'Brand name (e.g. Sigma)' : 'Replacement (empty to strip)'}
          value={rxReplace}
          onChange={(e) => setRxReplace(e.target.value)}
          style={{ flex: '1 1 140px' }}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={applying}>
          <Plus size={14} aria-hidden="true" />
          <span>{isBrandField ? 'Add Pattern' : 'Add Regex'}</span>
        </button>
      </form>

      <div className="table-wrap" style={{ maxBlockSize: 220 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>On</th>
              <th>Pattern</th>
              <th>{isBrandField ? 'Brand' : 'Replacement'}</th>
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
                      aria-label={`Toggle regex ${rx.pattern}`}
                      onChange={() =>
                        void updateField({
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
                      aria-label={`Delete regex ${rx.pattern}`}
                      onClick={() =>
                        void updateField({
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
      {!isBrandField && (
        <div className="card-header" style={{ marginBlockStart: 8 }}>
          <div>
            <h3 className="card-title">Exact Aliases ({fieldRules.aliases.length})</h3>
            <p className="card-subtitle">Matched after regex normalization.</p>
          </div>
        </div>
      )}

      <form
        onSubmit={(e) => void handleAddAlias(e)}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
      >
        <input
          className="input"
          type="text"
          placeholder={isBrandField ? `${meta.auditInputCol} name` : 'Raw / post-regex value'}
          value={aliasFrom}
          onChange={(e) => setAliasFrom(e.target.value)}
          style={{ flex: '1 1 160px' }}
        />
        <input
          className="input"
          type="text"
          placeholder={isBrandField ? 'Brand name (e.g. Tamron)' : 'Clean display name'}
          value={aliasTo}
          onChange={(e) => setAliasTo(e.target.value)}
          style={{ flex: '1 1 160px' }}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={applying}>
          <Plus size={14} aria-hidden="true" />
          <span>{isBrandField ? 'Add Mapping' : 'Add Alias'}</span>
        </button>
      </form>

      <div className="table-wrap" style={{ maxBlockSize: 360 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>On</th>
              <th>{isBrandField ? meta.auditInputCol : 'From'}</th>
              <th>{isBrandField ? 'Brand' : 'To'}</th>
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
                    aria-label={`Toggle alias ${al.from}`}
                    onChange={() =>
                      void updateField({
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
                    aria-label={`Delete alias ${al.from}`}
                    onClick={() =>
                      void updateField({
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">EXIF, Brand &amp; Location Cleanup Rules</h2>
            <p className="card-subtitle">
              Pre-seeded with all regexes, aliases, and brand groupings from{' '}
              <code>proc_lr_db.py</code> and <code>ss.lrcat</code>. Changes apply live in DuckDB
              without re-ingesting your <code>.lrcat</code> catalog.
            </p>
          </div>
          <div className="card-actions">
            <div className="segmented" role="group" aria-label="Rule category">
              {(
                ['camera', 'cameraBrand', 'lens', 'lensBrand', 'country'] as CleanupField[]
              ).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={field === f}
                  onClick={() => handleSelectField(f)}
                >
                  {FIELD_META[f].tabLabel}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={applying}
              onClick={() => void handleResetDefaults()}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>Reset Defaults</span>
            </button>
          </div>
        </div>
      </section>

      <div className="dashboard-grid">
        <PanelCard
          className="col-6"
          title={
            isBrandField
              ? `Exact Brand Mappings (${fieldRules.aliases.length})`
              : `Regex Rules (${fieldRules.regexes.length})`
          }
          subtitle={
            isBrandField
              ? 'Checked first against the cleaned model name (overrides fallback patterns).'
              : 'Applied first in order to raw values.'
          }
        >
          {isBrandField ? (
            <>
              {aliasSection}
              {regexSection}
            </>
          ) : (
            <>
              {regexSection}
              {aliasSection}
            </>
          )}
        </PanelCard>

        <PanelCard
          className="col-6"
          title={`Live Catalog Audit (${auditRows.length})`}
          subtitle={
            isBrandField ? (
              <>
                Every cleaned {field === 'cameraBrand' ? 'camera body' : 'lens'} in your loaded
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
          <div className="table-wrap" style={{ maxBlockSize: 660 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{meta.auditInputCol}</th>
                  <th>{meta.auditOutputCol}</th>
                  <th className="num">Photos</th>
                  <th className="num">Quick Map</th>
                </tr>
              </thead>
              <tbody>
                {filteredAudit.map((row) => (
                  <tr key={row.raw_value}>
                    <td>{row.raw_value}</td>
                    <td>
                      {row.cleaned_value !== row.raw_value ? (
                        <span className="badge" style={{ color: 'var(--accent)' }}>
                          {row.cleaned_value}
                        </span>
                      ) : (
                        row.cleaned_value
                      )}
                    </td>
                    <td className="num">{row.photo_count.toLocaleString()}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setAliasFrom(row.raw_value);
                          setAliasTo(row.cleaned_value);
                        }}
                      >
                        {isBrandField ? 'Map' : 'Alias'}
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
