import { ACTIVITIES } from '../lib/metrics';
import { ACTIVITY_TYPES, type ActivityType } from '../types/photo';

interface Props {
  value: ActivityType;
  available: Record<ActivityType, boolean>;
  onChange: (type: ActivityType) => void;
}

export function ActivitySwitch({ value, available, onChange }: Props) {
  return (
    <div className="explorer-mode activity-calendar-measure" role="group" aria-label="Activity">
      {ACTIVITY_TYPES.map(key => {
        const activity = ACTIVITIES[key];
        return (
          <button type="button" key={key} aria-pressed={value === key}
            disabled={key !== value && !available[key]}
            title={available[key] ? activity.hint : 'Reimport the catalog to include dated activity'}
            onClick={() => key !== value && onChange(key)}>
            {key === 'develop' ? 'Edits' : activity.label}
          </button>
        );
      })}
    </div>
  );
}
