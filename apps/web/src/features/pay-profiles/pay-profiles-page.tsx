import type { PayPerson } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { formatDirhams } from '../pay-runs/pay-lines';
import { usePayProfiles } from './queries';
import { TermsDialog } from './terms-dialog';

export function PayProfilesPage() {
  const { t, i18n } = useTranslation('pay-profiles');
  useDocumentTitle(t('title'));
  const profiles = usePayProfiles();
  const [editing, setEditing] = useState<PayPerson | null>(null);

  if (!profiles.mayView) return <NotFoundPage />;

  const money = (fils: number) => <bdi>{formatDirhams(fils, i18n.language)}</bdi>;
  const wage = ({ profile }: PayPerson) => {
    if (profile === null) return <Badge tone="warning">{t('list.none')}</Badge>;
    if (profile.wage === null) return <Badge tone="info">{t('list.unreadable')}</Badge>;
    return money(profile.wage.basicFils);
  };
  const allowances = ({ profile }: PayPerson) =>
    profile?.wage
      ? money(Object.values(profile.wage.allowancesFils).reduce((sum, fils) => sum + fils, 0))
      : '—';

  return (
    <div className="flex flex-col gap-4">
      <PageHeader isMain title={t('title')} description={t('description')} />
      {profiles.isPending ? (
        <Skeleton />
      ) : profiles.data === undefined ? (
        <ErrorState
          title={t('loadFailed')}
          error={profiles.error}
          onRetry={() => void profiles.refetch()}
        />
      ) : (
        <DataTable
          caption={t('title')}
          isCaptionHidden
          rows={profiles.people}
          getRowId={(person) => person.workerId}
          emptyState={
            <EmptyState headingLevel={2} title={t('empty')} description={t('emptyBody')} />
          }
          columns={[
            { key: 'name', header: t('list.name'), cell: (person) => <bdi>{person.fullName}</bdi> },
            { key: 'basic', header: t('list.basic'), cell: wage },
            { key: 'allowances', header: t('list.allowances'), cell: allowances },
            {
              key: 'since',
              header: t('list.since'),
              cell: (person) => <bdi>{person.profile?.effectiveMonth ?? '—'}</bdi>,
            },
            ...(profiles.mayEdit
              ? [
                  {
                    key: 'edit',
                    header: t('list.actions'),
                    cell: (person: PayPerson) => (
                      <Button
                        variant="secondary"
                        aria-label={t(person.profile === null ? 'list.addFor' : 'list.changeFor', {
                          name: person.fullName,
                        })}
                        onClick={() => {
                          setEditing(person);
                        }}
                      >
                        {t(person.profile === null ? 'list.add' : 'list.change')}
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
          footer={
            profiles.hasNextPage && (
              <Button
                variant="secondary"
                disabled={profiles.isFetchingNextPage}
                onClick={() => void profiles.fetchNextPage()}
              >
                {t('more')}
              </Button>
            )
          }
        />
      )}
      {editing !== null && (
        <TermsDialog
          person={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
