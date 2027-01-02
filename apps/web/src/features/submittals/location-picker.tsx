import type { SubmittalDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useSubmittalLocations } from './locations';
import { useWorkPackageName } from './work-packages';

/**
 * Chooses a location of the project, or none. A project without locations shows nothing, unless
 * one is already chosen.
 */
export function LocationPicker({
  projectId,
  label,
  isLabelHidden,
  noneText,
  value,
  current,
  onChange,
  error,
  className,
}: {
  readonly projectId: string;
  readonly label: string;
  /** In a toolbar, where the empty choice says what the control is. */
  readonly isLabelHidden?: boolean;
  /** What choosing nothing means here: no location on a form, every location in a filter. */
  readonly noneText: string;
  /** The chosen location, or `''`. */
  readonly value: string;
  /** The names of the location a record holds, which may no longer be offered. */
  readonly current?: SubmittalDetail['location'];
  readonly onChange: (locationNodeId: string) => void;
  readonly error?: string | undefined;
  /** Of the box around the control: where there is no picker, there is no box either. */
  readonly className?: string;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const name = useWorkPackageName();
  const locations = useSubmittalLocations(user, projectId);
  const rows = locations.data ?? [];
  const isElsewhere = value !== '' && !locations.isPending && !rows.some((row) => row.id === value);

  if (locations.data?.length === 0 && value === '') return null;
  return (
    <div className={className}>
      <Select
        label={label}
        isLabelHidden={isLabelHidden}
        value={value}
        error={error}
        disabled={locations.isPending}
        placeholder={locations.isPending ? t('submittals.location.loading') : noneText}
        options={[
          ...rows.map((row) => ({ value: row.id, label: name(row) })),
          ...(isElsewhere
            ? [
                {
                  value,
                  label: current ? name(current) : t('submittals.location.current'),
                },
              ]
            : []),
        ]}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {locations.error && !locations.data && (
        <ErrorState
          title={t('submittals.location.loadFailed')}
          error={locations.error}
          onRetry={() => void locations.refetch()}
          headingLevel={3}
        />
      )}
    </div>
  );
}
