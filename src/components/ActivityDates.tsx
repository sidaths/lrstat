import { useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { formatDateRange } from '../lib/dateFilters';
import { getDateDraftError, type DateRangeSectionValue } from '../lib/filterDropdownState';
import { ACTIVITIES } from '../lib/metrics';
import type { ActivityDateRange, ActivityType } from '../types/photo';
import { DateRangeFields } from './DateRangeFields';
import { FilterSelectionModal } from './FilterSelectionModal';
import './ActivityDates.css';

interface Props {
  activity: Exclude<ActivityType, 'captures'>;
  range?: ActivityDateRange;
  onChange: (range?: ActivityDateRange) => void;
}

export function ActivityDates({ activity, range, onChange }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<DateRangeSectionValue>();
  const label = ACTIVITIES[activity].axis + ' dates';
  const summary = formatDateRange(range?.from ?? null, range?.to ?? null);
  const error = draft && getDateDraftError(draft);

  function apply(next?: ActivityDateRange) {
    dialog.current?.close();
    onChange(next);
  }

  return (
    <div className="explorer-setting-row activity-dates">
      <span>{label}</span>
      <button type="button" className="btn btn-sm" aria-haspopup="dialog" data-active={!!range}
        aria-label={label + ', ' + summary}
        onClick={() => setDraft({ kind: 'date-range', from: range?.from ?? null, to: range?.to ?? null })}>
        <CalendarDays size={14} aria-hidden="true" />
        {summary}
      </button>
      {draft && (
        <FilterSelectionModal dialog={dialog} className="activity-dates-dialog" title={label + ' (UTC)'}
          onClose={() => setDraft(undefined)}>
          <p>Limit {activity === 'develop' ? 'recorded adjustments' : 'exports'} in this view.
            The Dates filter still selects photos by capture date.</p>
          <DateRangeFields initiallyOpen section={{ id: 'activity', label, kind: 'date-range', availableYears: [] }}
            range={draft} onChange={setDraft} />
          <div className="activity-dates-actions">
            <button type="button" className="btn btn-ghost" disabled={!range} onClick={() => apply()}>Clear</button>
            <span role="status">{error}</span>
            <button type="button" className="btn btn-primary" disabled={!!error}
              onClick={() => apply(draft.from || draft.to ? { from: draft.from, to: draft.to } : undefined)}>
              Apply
            </button>
          </div>
        </FilterSelectionModal>
      )}
    </div>
  );
}
