import { useTranslation } from 'react-i18next';
import { ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useSubcontractors } from './subcontractors';

/**
 * Chooses who does the work, or nobody. A company that appointed no subcontractor is shown
 * nothing, unless the draft already names one.
 */
export function SubcontractorPicker({
  projectId,
  value,
  currentName,
  onChange,
  error,
}: {
  readonly projectId: string;
  /** The chosen company, or `''`. */
  readonly value: string;
  /** The name of the company the record holds, which may no longer be offered. */
  readonly currentName: string | null;
  readonly onChange: (organisationId: string) => void;
  readonly error?: string | undefined;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const subcontractors = useSubcontractors(user, projectId);
  const rows = subcontractors.data ?? [];
  const isElsewhere =
    value !== '' && !subcontractors.isPending && !rows.some((row) => row.organisationId === value);

  if (subcontractors.data?.length === 0 && value === '') return null;
  return (
    <>
      <Select
        label={t('submittals.field.subcontractorOrganisationId')}
        value={value}
        error={error}
        disabled={subcontractors.isPending}
        placeholder={t(
          subcontractors.isPending
            ? 'submittals.subcontractor.loading'
            : 'submittals.subcontractor.none',
        )}
        options={[
          ...rows.map((row) => ({ value: row.organisationId, label: row.name })),
          ...(isElsewhere
            ? [{ value, label: currentName ?? t('submittals.subcontractor.current') }]
            : []),
        ]}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {subcontractors.error && !subcontractors.data && (
        <ErrorState
          title={t('submittals.subcontractor.loadFailed')}
          error={subcontractors.error}
          onRetry={() => void subcontractors.refetch()}
          headingLevel={3}
        />
      )}
    </>
  );
}
