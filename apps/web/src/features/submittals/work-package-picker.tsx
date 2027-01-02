import type { SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useWorkPackageName, useWorkPackages } from './work-packages';

export function WorkPackagePicker({
  projectId,
  nodeType = 'package',
  value,
  current,
  onChange,
  error,
}: {
  readonly projectId: string;
  /** What is picked: a work package, or the activity a method statement is written for. */
  readonly nodeType?: 'package' | 'activity';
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
  const packages = useWorkPackages(user, projectId, nodeType);
  const [kept] = useState(value);
  const words = nodeType === 'package' ? 'workPackage' : 'activity';
  const rows = packages.data ?? [];
  const isElsewhere = kept !== '' && !rows.some((row) => row.id === kept);

  return (
    <>
      <Select
        label={t(`submittals.field.${nodeType === 'package' ? 'wbsNodeId' : 'activityNodeId'}`)}
        value={value}
        error={error}
        disabled={packages.isPending}
        placeholder={t(`submittals.${words}.${packages.isPending ? 'loading' : 'none'}`)}
        options={[
          ...rows.map((row) => ({ value: row.id, label: name(row) })),
          // While loading, only the words that say so are shown.
          ...(isElsewhere && !packages.isPending
            ? [
                {
                  value: kept,
                  label: current ? name(current) : t(`submittals.${words}.current`),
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
          title={t(`submittals.${words}.loadFailed`)}
          error={packages.error}
          onRetry={() => void packages.refetch()}
          headingLevel={3}
        />
      )}
    </>
  );
}
