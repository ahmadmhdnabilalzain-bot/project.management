import type { SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useWorkPackageName, useWorkPackages } from './work-packages';

export function WorkPackagePicker({
  projectId,
  value,
  current,
  onChange,
  error,
}: {
  readonly projectId: string;
  /** The chosen package, or `''`. */
  readonly value: string;
  /** The names of the package the record holds, which may no longer be offered. */
  readonly current: SubmittalDetail['workPackage'];
  readonly onChange: (wbsNodeId: string) => void;
  readonly error?: string | undefined;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const name = useWorkPackageName();
  const packages = useWorkPackages(user, projectId);
  const [kept] = useState(value);
  const rows = packages.data ?? [];
  const isElsewhere = kept !== '' && !rows.some((row) => row.id === kept);

  return (
    <>
      <Select
        label={t('submittals.field.wbsNodeId')}
        value={value}
        error={error}
        disabled={packages.isPending}
        placeholder={t(`submittals.workPackage.${packages.isPending ? 'loading' : 'none'}`)}
        options={[
          ...rows.map((row) => ({ value: row.id, label: name(row) })),
          // While loading, only the words that say so are shown.
          ...(isElsewhere && !packages.isPending
            ? [
                {
                  value: kept,
                  label: current ? name(current) : t('submittals.workPackage.current'),
                },
              ]
            : []),
        ]}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {packages.error && !packages.data && (
        <ErrorState
          title={t('submittals.workPackage.loadFailed')}
          error={packages.error}
          onRetry={() => void packages.refetch()}
          headingLevel={3}
        />
      )}
    </>
  );
}
