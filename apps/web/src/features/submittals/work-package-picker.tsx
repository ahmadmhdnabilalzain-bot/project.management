import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isRefusal } from '../document-control/file-access';
import { useWorkPackages, type WorkPackage } from './work-packages';

interface PickerProps {
  readonly projectId: string;
  /** The chosen package, or `''`. */
  readonly value: string;
  readonly onChange: (wbsNodeId: string) => void;
  readonly error?: string | undefined;
}

/**
 * The project's work packages, one list per level: choosing a package that has parts offers them.
 * A package chosen earlier may sit at any depth, so it is offered as it stands, without a name.
 */
export function WorkPackagePicker({ projectId, value, onChange, error }: PickerProps) {
  const [path, setPath] = useState<readonly WorkPackage[]>([]);
  const [initial] = useState(value);
  const choose = (depth: number, chosen: WorkPackage | undefined) => {
    const next = chosen ? [...path.slice(0, depth), chosen] : path.slice(0, depth);
    setPath(next);
    onChange(next.at(-1)?.wbsNodeId ?? '');
  };
  // A list for the top, and one more under each chosen package that has parts.
  const parents = [undefined, ...path.filter((entry) => entry.hasChildren)];

  return (
    <>
      {parents.map((parent, depth) => (
        <Level
          key={parent?.wbsNodeId ?? ''}
          projectId={projectId}
          parent={parent}
          selected={path[depth]?.wbsNodeId ?? (depth === 0 && path.length === 0 ? value : '')}
          kept={depth === 0 ? initial : ''}
          error={depth === 0 ? error : undefined}
          onSelect={(chosen) => {
            choose(depth, chosen);
          }}
          onKeep={() => {
            setPath([]);
            onChange(initial);
          }}
        />
      ))}
    </>
  );
}

function Level({
  projectId,
  parent,
  selected,
  kept,
  error,
  onSelect,
  onKeep,
}: {
  readonly projectId: string;
  readonly parent: WorkPackage | undefined;
  readonly selected: string;
  /** A package already on the record. */
  readonly kept: string;
  readonly error: string | undefined;
  readonly onSelect: (chosen: WorkPackage | undefined) => void;
  readonly onKeep: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const packages = useWorkPackages(user, projectId, parent?.wbsNodeId);
  const rows = packages.data ?? [];
  const isElsewhere = kept !== '' && !rows.some((row) => row.wbsNodeId === kept);

  return (
    <>
      <Select
        label={
          parent
            ? t('submittals.workPackage.partOf', { name: parent.name })
            : t('submittals.field.wbsNodeId')
        }
        value={selected}
        error={error}
        placeholder={t(parent ? 'submittals.workPackage.whole' : 'submittals.workPackage.none')}
        options={[
          ...rows.map((row) => ({ value: row.wbsNodeId, label: `${row.code} · ${row.name}` })),
          ...(isElsewhere ? [{ value: kept, label: t('submittals.workPackage.current') }] : []),
        ]}
        onChange={(event) => {
          const id = event.target.value;
          if (isElsewhere && id === kept) onKeep();
          else onSelect(rows.find((row) => row.wbsNodeId === id));
        }}
      />
      {packages.error &&
        !packages.data &&
        (isRefusal(packages.error) ? (
          // Trying again would not help: someone with the right has to choose it.
          <p className="text-sm text-attention">{t('submittals.workPackage.refused')}</p>
        ) : (
          <ErrorState
            title={t('submittals.workPackage.loadFailed')}
            error={packages.error}
            onRetry={() => void packages.refetch()}
            headingLevel={3}
          />
        ))}
    </>
  );
}
