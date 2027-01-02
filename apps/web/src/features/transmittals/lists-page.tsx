import type { DistributionList } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Heading,
  PageHeader,
  Skeleton,
} from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { useCompanyName } from './company-name';
import { ListDialog } from './list-dialog';
import { REGISTER_PATH } from './paths';
import { useDistributionLists, useRetireList } from './queries';

/** Whom the caller's company sends what. No other company sees these. */
export function ListsPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('transmittals.lists'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const nameOf = useCompanyName();
  const { data, error, refetch, isPending } = useDistributionLists(user, projectId);
  const retire = useRetireList(user, projectId);
  /** `null`: closed. Without a list: a new one. */
  const [editing, setEditing] = useState<{ list?: DistributionList } | null>(null);
  const [retiring, setRetiring] = useState<DistributionList | null>(null);

  return (
    <>
      <PageHeader
        title={t('transmittals.lists')}
        breadcrumbs={[
          { label: t('transmittals.title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: t('transmittals.lists') },
        ]}
        actions={
          <Button
            onClick={() => {
              setEditing({});
            }}
          >
            {t('transmittals.newList')}
          </Button>
        }
      />
      {error && (
        <ErrorState
          title={t('transmittals.errorTitle')}
          error={error}
          onRetry={() => void refetch()}
        />
      )}
      {retire.error && <CommandError error={retire.error} />}
      {isPending && <Skeleton />}
      {data?.length === 0 && <EmptyState headingLevel={2} title={t('transmittals.noLists')} />}
      <ul className="flex flex-col gap-3">
        {data?.map((list) => (
          <li key={list.id}>
            <Card className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <Heading level={2} className="text-lg">
                  <bdi>{list.name}</bdi>
                </Heading>
                <p>{t(`transmittals.purpose.${list.purposeDefault}`)}</p>
                <p className="text-sm text-text-muted">
                  {list.members.map((member, index) => (
                    <span key={member.participantId}>
                      {index > 0 && ' · '}
                      <bdi>{nameOf(member)}</bdi> ({t(`transmittals.kind.${member.kind}`)})
                    </span>
                  ))}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={t('transmittals.editNamed', { name: list.name })}
                  onClick={() => {
                    setEditing({ list });
                  }}
                >
                  {t('transmittals.edit')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={t('transmittals.retireNamed', { name: list.name })}
                  onClick={() => {
                    setRetiring(list);
                  }}
                >
                  {t('transmittals.retire')}
                </Button>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {editing !== null && (
        <ListDialog
          projectId={projectId}
          list={editing.list}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {retiring !== null && (
        <Dialog
          isOpen
          title={t('transmittals.retireTitle')}
          onClose={() => {
            setRetiring(null);
          }}
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setRetiring(null);
                }}
              >
                {t('submittals.cancel')}
              </Button>
              <Button
                onClick={() => {
                  retire.mutate(retiring);
                  setRetiring(null);
                }}
              >
                {t('transmittals.retire')}
              </Button>
            </>
          }
        >
          <p>{t('transmittals.retireBody', { name: retiring.name })}</p>
        </Dialog>
      )}
    </>
  );
}
