import { ACTIVITIES } from '../lib/metrics';
import { ACTIVITY_TYPES, type ActivityType } from '../types/photo';

interface Props {
  value: ActivityType;
  available: Record<ActivityType, boolean>;
  onChange: (type: ActivityType) => void;
  calendar?: boolean;
}

export function ActivitySwitch({ value, available, onChange, calendar }: Props) {
  return (
    <div className={calendar ? 'explorer-mode activity-calendar-measure' : 'segmented explorer-event'}
      role="group" aria-label={calendar ? 'Activity' : 'Event type'}>
      {ACTIVITY_TYPES.map(key => {
        const activity = ACTIVITIES[key];
        return (
          <button type="button" key={key} aria-pressed={value === key}
            disabled={key !== value && !available[key]}
            title={available[key] ? activity.hint : 'Reimport the catalog to include dated activity'}
            onClick={() => key !== value && onChange(key)}>
            {calendar ? activity.label : activity.shortLabel}
          </button>
        );
      })}
    </div>
  );
}
