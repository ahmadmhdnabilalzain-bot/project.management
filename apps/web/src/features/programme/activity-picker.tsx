import type { ProgrammeActivity } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { matchingActivities, OPTIONS_SHOWN } from './activity-search';
import { useName } from './names';

/** One activity out of thousands: words typed narrow the list, which holds only a few at once. */
export function ActivityPicker({
  label,
  activities,
  value,
  onChange,
}: {
  readonly label: string;
  readonly activities: readonly ProgrammeActivity[];
  /** The chosen activity, or `''`. */
  readonly value: string;
  readonly onChange: (id: string) => void;
}) {
  const { t } = useTranslation('programme');
  const name = useName();
  const [text, setText] = useState('');
  const { shown, count } = matchingActivities(activities, text, value);
  return (
    <div className="grid min-w-48 flex-1 gap-2">
      {activities.length > OPTIONS_SHOWN && (
        <TextField
          type="search"
          label={t('activity.find', { label })}
          value={text}
          hint={t('activity.found', { shown: shown.length, count })}
          onChange={(event) => {
            setText(event.target.value);
          }}
          // Enter narrows the list; it does not save the activity.
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
      )}
      <Select
        label={label}
        placeholder={t('activity.choose')}
        options={shown.map((a) => ({ value: a.id, label: `${a.code} ${name(a)}` }))}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}
