import { useEffect, useMemo, useState } from 'react';
import { Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { createDefaultCleanupRules } from '../lib/defaultCleanupRules';
import { duckdbEngine, type RawAuditRow } from '../lib/duckdbEngine';
import type { CleanupRules } from '../types/photo';

type CleanupField = 'camera' | 'lens' | 'country';

interface CleanupManagerViewProps {
  rules: CleanupRules;
  onChangeRules: (next: CleanupRules) => Promise<void>;
}

export function CleanupManagerView({ rules, onChangeRules }: CleanupManagerViewProps) {
  const [field, setField] = useState<CleanupField>('camera');
  const [auditRows, setAuditRows] = useState<RawAuditRow[]>([]);
  const [search, setSearch] = useState('');
  const [rxPattern, setRxPattern] = useState('');
  const [rxReplace, setRxReplace] = useState('');
  const [aliasFrom, setAliasFrom] = useState('');
  const [aliasTo, setAliasTo] = useState('');
  const [applying, setApplying] = useState(false);

  const fieldRules = rules[field];

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await duckdbEngine.queryRawValueAudit(field);
      if (!cancelled) setAuditRows(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [field, rules]);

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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">EXIF &amp; Location Cleanup Rules</h2>
            <p className="card-subtitle">
              Pre-seeded with all regexes and aliases from <code>proc_lr_db.py</code>.
              Changes apply live in DuckDB without re-ingesting your <code>.lrcat</code> catalog.
            </p>
          </div>
          <div className="card-actions">
            <div className="segmented" role="group" aria-label="Rule category">
              {(['camera', 'lens', 'country'] as CleanupField[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={field === f}
                  onClick={() => setField(f)}
                >
                  {f === 'camera' ? 'Cameras' : f === 'lens' ? 'Lenses' : 'Countries'}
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
        <section className="card col-6">
          <div className="card-header">
            <div>
              <h3 className="card-title">Regex Rules ({fieldRules.regexes.length})</h3>
              <p className="card-subtitle">Applied first in order to raw values.</p>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleAddRegex(e)}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
          >
            <input
              className="input"
              type="text"
              placeholder="Regex pattern (e.g. @\d+$)"
              value={rxPattern}
              onChange={(e) => setRxPattern(e.target.value)}
              style={{ flex: '1 1 160px' }}
            />
            <input
              className="input"
              type="text"
              placeholder="Replacement (empty to strip)"
              value={rxReplace}
              onChange={(e) => setRxReplace(e.target.value)}
              style={{ flex: '1 1 140px' }}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={applying}>
              <Plus size={14} aria-hidden="true" />
              <span>Add Regex</span>
            </button>
          </form>

          <div className="table-wrap" style={{ maxBlockSize: 220 }}>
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
                {fieldRules.regexes.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ color: 'var(--text-muted)' }}>
                      No regex rules for {field}.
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

          <div className="card-header" style={{ marginBlockStart: 8 }}>
            <div>
              <h3 className="card-title">Exact Aliases ({fieldRules.aliases.length})</h3>
              <p className="card-subtitle">Matched after regex normalization.</p>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleAddAlias(e)}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
          >
            <input
              className="input"
              type="text"
              placeholder="Raw / post-regex value"
              value={aliasFrom}
              onChange={(e) => setAliasFrom(e.target.value)}
              style={{ flex: '1 1 160px' }}
            />
            <input
              className="input"
              type="text"
              placeholder="Clean display name"
              value={aliasTo}
              onChange={(e) => setAliasTo(e.target.value)}
              style={{ flex: '1 1 160px' }}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={applying}>
              <Plus size={14} aria-hidden="true" />
              <span>Add Alias</span>
            </button>
          </form>

          <div className="table-wrap" style={{ maxBlockSize: 360 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>On</th>
                  <th>From</th>
                  <th>To</th>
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
        </section>

        <section className="card col-6">
          <div className="card-header">
            <div>
              <h3 className="card-title">Live Catalog Audit ({auditRows.length})</h3>
              <p className="card-subtitle">
                Every raw {field} value in your loaded catalog. Click “Alias” to prefill a mapping.
              </p>
            </div>
            <label className="filter-field">
              <Search size={14} aria-hidden="true" />
              <input
                type="text"
                placeholder={`Search raw ${field}...`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          </div>

          <div className="table-wrap" style={{ maxBlockSize: 660 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Raw Value</th>
                  <th>Cleaned Value</th>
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
                        Alias
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
