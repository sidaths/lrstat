import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Plus } from 'lucide-react';
import {
  addChartView, DEFAULT_VIEW_LABELS, MAX_CHART_VIEWS, removeChartView, renameChartView,
  selectChartView, VIEW_LABEL_LENGTH,
} from '../lib/chartViews';
import type { ExplorerChartConfig } from '../types/photo';
import { CompactChartViews } from './ChartCardHeader';
import { ChartPicker } from './ChartPicker';
import { useChartControlFocus } from './useChartControlFocus';

interface ViewProps {
  config: ExplorerChartConfig;
  onChange: (next: ExplorerChartConfig) => void;
}

interface SwitchProps {
  ariaLabel?: string;
  config: ExplorerChartConfig;
  onSelect: (index: number) => void;
}

export function ChartViewSwitch({ config, ...props }: SwitchProps) {
  const views = config.viewSwitch;
  if (!views || views.labels.length === 1) return null;
  return <ChartViewOptions {...props} views={views} />;
}

export function ChartViewOptions({ views, onSelect, ariaLabel = 'Chart view' }: Omit<SwitchProps, 'config'> & {
  views: { labels: readonly string[]; active: number };
}) {
  const compact = useContext(CompactChartViews);
  const { root: slot, lastFocused, ...focusEvents } = useChartControlFocus();
  const picker = useRef<HTMLButtonElement>(null);
  const previousCompact = useRef(compact);
  // A board save can wait for another tab. Capture focus when React is
  // actually removing this switch, even if Enter was several frames ago.
  const keyboardTarget = useRef<{ button: HTMLButtonElement; index: number } | null>(null);
  // A switch between two plots can reuse the buttons. Its keypress must
  // not cause a later Back or Forward to focus a different view.
  useLayoutEffect(() => { keyboardTarget.current = null; }, [views.active]);
  useLayoutEffect(() => () => {
    const target = keyboardTarget.current;
    if (!target || target.button.ownerDocument.activeElement !== target.button) return;
    const { button, index } = target;
    const owner = button.closest('.explorer-preview, .custom-board-slot, .dashboard-chart-slot, [data-chart-view-owner]');
    const document = button.ownerDocument;
    // The replacement panel is in the DOM when this commit finishes.
    queueMicrotask(() => {
      if (!button.isConnected && document.activeElement === document.body) {
        const replacement = owner?.querySelector(`[data-chart-active-view="${index}"]`);
        replacement?.querySelector<HTMLButtonElement>('.chart-view-picker, .chart-view-switch button[aria-pressed="true"]')
          ?.focus({ preventScroll: true });
      }
    });
  }, []);

  useLayoutEffect(() => {
    if (compact === previousCompact.current) return;
    previousCompact.current = compact;
    const owner = slot.current;
    if (!owner || !lastFocused.current || owner.ownerDocument.activeElement !== owner.ownerDocument.body) return;
    owner.querySelector<HTMLButtonElement>('.chart-view-picker, .chart-view-switch button[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
  }, [compact]);

  const tabs = (
    <div className="segmented chart-view-switch" role="group" aria-label={ariaLabel}>
      {views.labels.map((name, index) => (
        <button
          type="button" key={index} aria-pressed={views.active === index}
          onBlur={() => { keyboardTarget.current = null; }}
          onClick={e => {
            if (index === views.active) return;
            keyboardTarget.current = e.detail === 0 ? { button: e.currentTarget, index } : null;
            onSelect(index);
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
  return (
    <div ref={slot} className="chart-view-control" data-chart-active-view={views.active} {...focusEvents}>
      {compact ? <ChartPicker ref={picker} className="chart-view-picker" label={ariaLabel}
        value={String(views.active)} choices={views.labels.map((label, index) => ({ label, value: String(index) }))}
        onSelect={(value, keyboard) => {
          const index = Number(value);
          if (index === views.active) return;
          const button = picker.current;
          keyboardTarget.current = keyboard && button ? { button, index } : null;
          onSelect(index);
        }} /> : tabs}
      <div className="chart-header-sizes" aria-hidden="true" inert>
        <div className="segmented chart-view-tabs-size">{views.labels.map((name, index) => <span key={index}>{name}</span>)}</div>
        <div className="chart-view-picker-size">{views.labels.map((name, index) => <span key={index}>{name}</span>)}</div>
      </div>
    </div>
  );
}

export function ChartViewEditor({ config, onChange }: ViewProps) {
  const active = config.viewSwitch?.active ?? 0;
  const labels = config.viewSwitch?.labels ?? [DEFAULT_VIEW_LABELS[0]];
  const tabs = useRef<HTMLDivElement>(null);
  const atLimit = labels.length === MAX_CHART_VIEWS;

  function navigate(event: KeyboardEvent) {
    let index: number;
    switch (event.key) {
      case 'ArrowRight': index = (active + 1) % labels.length; break;
      case 'ArrowLeft': index = (active + labels.length - 1) % labels.length; break;
      case 'Home': index = 0; break;
      case 'End': index = labels.length - 1; break;
      default: return;
    }
    event.preventDefault();
    tabs.current?.querySelectorAll('button')[index]?.focus();
    if (index !== active) onChange(selectChartView(config, index));
  }

  function focusSelectedTab() {
    requestAnimationFrame(() => tabs.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus());
  }

  return (
    <>
      <div className="explorer-panel-header">
        <h3>Chart Settings</h3>
        {labels.length > 1 && (
          <button
            type="button" className="btn btn-ghost btn-sm"
            title={`Remove ${labels[active]}`}
            onClick={() => {
              onChange(removeChartView(config));
              focusSelectedTab();
            }}
          >
            Remove view
          </button>
        )}
      </div>
      <div className="explorer-tab-row">
        <div className="segmented" role="tablist" aria-label="Edit view" ref={tabs} onKeyDown={navigate}>
          {labels.map((name, index) => (
            <button
              type="button" role="tab" key={index} id={`exp-view-${index}`}
              aria-selected={active === index} aria-controls="exp-view-panel"
              tabIndex={active === index ? 0 : -1} title={name}
              onClick={() => { if (active !== index) onChange(selectChartView(config, index)); }}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          type="button" className="btn btn-sm add-view" aria-label="Add view" disabled={atLimit}
          title={atLimit ? `Up to ${MAX_CHART_VIEWS} views per card` : `Add a copy of ${labels[active]}`}
          onClick={e => {
            onChange(addChartView(config));
            if (e.detail === 0) {
              requestAnimationFrame(() => {
                const field = tabs.current?.closest('.explorer-settings')?.querySelector<HTMLInputElement>('#exp-view-name');
                field?.focus();
                field?.select();
              });
            } else focusSelectedTab();
          }}
        >
          <Plus size={15} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}

export function ViewName({ config, onChange }: ViewProps) {
  const [warning, setWarning] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const views = config.viewSwitch;
  const name = views ? views.labels[views.active] : DEFAULT_VIEW_LABELS[0];
  const canRename = (views?.labels.length ?? 1) > 1;
  const hasDefaultName = DEFAULT_VIEW_LABELS.includes(name);
  const inputValue = hasDefaultName ? '' : name;

  // Back can restore a different chart with the same tab name. Never
  // commit a pending draft to that chart or discard Forward on blur.
  useEffect(() => {
    function discard() {
      if (field.current) field.current.value = inputValue;
      setWarning('');
    }
    window.addEventListener('popstate', discard);
    window.addEventListener('hashchange', discard);
    return () => {
      window.removeEventListener('popstate', discard);
      window.removeEventListener('hashchange', discard);
    };
  }, [inputValue]);

  return (
    <div className="form-group">
      <div className="explorer-setting-row">
        <label htmlFor="exp-view-name">View name</label>
        <input
          id="exp-view-name" ref={field} type="text" defaultValue={inputValue}
          placeholder={hasDefaultName ? name : undefined} maxLength={VIEW_LABEL_LENGTH} disabled={!canRename}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape') e.currentTarget.value = inputValue;
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
          }}
          onBlur={e => {
            // Commit once per edit so Back never walks through keystrokes.
            const label = e.currentTarget.value.trim() || (hasDefaultName ? name : '');
            const next = renameChartView(config, label);
            e.currentTarget.value = next === config ? inputValue : label;
            if (next === config && label !== name) {
              setWarning('Use a unique, nonempty name. The previous label was kept.');
              return;
            }
            setWarning('');
            if (next !== config) onChange(next);
          }}
        />
      </div>
      {warning && <small role="alert">{warning}</small>}
    </div>
  );
}
