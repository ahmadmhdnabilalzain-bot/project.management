import './locale-types';
import type { RunningDelegation } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useDelegations, useEndDelegation } from './delegation-queries';
import { HandOverDialog } from './hand-over-dialog';

/** A person's own hand-over of review steps to a colleague of the same company, with an end date. */
export function DelegationPage() {
  const { t } = useTranslation('delegation');
  useDocumentTitle(t('title'));
  const can = useCan();
  if (!can('approval_step:delegate')) {
    return <EmptyState headingLevel={1} title={t('notAllowed')} />;
  }
  return <Delegations />;
}

function Delegations() {
  const { t } = useTranslation('delegation');
  const user = useSignedInUser();
  const projectId = useProjectId() ?? '';
  const delegations = useDelegations(user, projectId);
  const [isHandingOver, setHandingOver] = useState(false);
  const [ending, setEnding] = useState<RunningDelegation>();
  const { data } = delegations;

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          data &&
          data.colleagues.length > 0 && (
            <Button
              onClick={() => {
                setHandingOver(true);
              }}
            >
              {t('handOver')}
            </Button>
          )
        }
      />
      {delegations.error && (
        <ErrorState
          title={t('failed')}
          error={delegations.error}
          onRetry={() => void delegations.refetch()}
        />
      )}
      {!data && !delegations.error && <Skeleton />}
      {data && (
        <div className="flex flex-col gap-6">
          {data.colleagues.length === 0 && <p className="text-text-muted">{t('noColleague')}</p>}
          {data.given.length === 0 ? (
            <EmptyState headingLevel={2} title={t('none')} />
          ) : (
            <Card title={t('given')}>
              <DelegationList rows={data.given} onEnd={setEnding} />
            </Card>
          )}
          {data.received.length > 0 && (
            <Card title={t('received')}>
              <DelegationList rows={data.received} />
            </Card>
          )}
        </div>
      )}
      {data && isHandingOver && (
        <HandOverDialog
          projectId={projectId}
          colleagues={data.colleagues}
          onClose={() => {
            setHandingOver(false);
          }}
        />
      )}
      {ending && (
        <EndDialog
          projectId={projectId}
          delegation={ending}
          onClose={() => {
            setEnding(undefined);
          }}
        />
      )}
    </>
  );
}

/** One line per hand-over; only one's own can be ended. */
function DelegationList({
  rows,
  onEnd,
}: {
  readonly rows: readonly RunningDelegation[];
  readonly onEnd?: (row: RunningDelegation) => void;
}) {
  const { t } = useTranslation('delegation');
  const format = useFormatters();
  const date = (day: string) => format.date(new Date(day));
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
          <div>
            <p className="font-medium">
              <bdi>{row.otherName}</bdi>
            </p>
            <p className="text-sm text-text-muted">
              {t('period', { from: date(row.startsOn), to: date(row.endsOn) })}
            </p>
          </div>
          {onEnd && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onEnd(row);
              }}
            >
              {t('end')}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function EndDialog({
  projectId,
  delegation,
  onClose,
}: {
  readonly projectId: string;
  readonly delegation: RunningDelegation;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('delegation');
  const user = useSignedInUser();
  const end = useEndDelegation(user, projectId);
  return (
    <Dialog
      isOpen
      title={t('endTitle')}
      description={t('endExplain', { name: delegation.otherName })}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            isLoading={end.isPending}
            onClick={() => {
              end.mutate(delegation.id, { onSuccess: onClose });
            }}
          >
            {t('end')}
          </Button>
        </>
      }
    >
      {end.error && <ErrorState title={t('failed')} error={end.error} headingLevel={3} />}
    </Dialog>
  );
}
