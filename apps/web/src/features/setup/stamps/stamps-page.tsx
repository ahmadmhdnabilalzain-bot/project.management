import { STAMP_PURPOSES } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../../components/ui';
import { useCompanyCan } from '../../../shell/company-permissions';
import { useDocumentTitle } from '../../../shell/use-document-title';
import { useSignedInUser } from '../../auth/session-context';
import { SetupTabs } from '../setup-tabs';
import { useCreateStamp, useStamps } from './queries';
import { StampCard } from './stamp-card';
import { StampDialog } from './stamp-dialog';

export function StampsPage() {
  const { t } = useTranslation(['stamps', 'setup']);
  useDocumentTitle(t('title'));
  const can = useCompanyCan();
  const user = useSignedInUser();
  const stamps = useStamps(user);
  const create = useCreateStamp(user);
  const [isAdding, setAdding] = useState(false);

  // A company holds one stamp of a purpose until it is revoked.
  const free = STAMP_PURPOSES.filter(
    (purpose) => !stamps.data?.some((s) => s.purpose === purpose && s.status !== 'revoked'),
  );
  const mayAdd = can('stamp:manage') && stamps.data !== undefined && free.length > 0;
  const addButton = mayAdd && (
    <Button
      onClick={() => {
        setAdding(true);
      }}
    >
      {t('add')}
    </Button>
  );
  const close = () => {
    setAdding(false);
    create.reset();
  };

  return (
    <>
      <SetupTabs />
      <PageHeader title={t('title')} isMain actions={addButton} />
      <p className="mb-4 max-w-prose text-sm text-text-muted">{t('intro')}</p>
      {stamps.error && stamps.data === undefined ? (
        <ErrorState error={stamps.error} onRetry={() => void stamps.refetch()} />
      ) : stamps.data === undefined ? (
        <Skeleton />
      ) : stamps.data.length === 0 ? (
        <EmptyState
          title={t('empty')}
          headingLevel={2}
          {...(mayAdd ? { description: t('emptyNext'), action: addButton } : {})}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {stamps.data.map((stamp) => (
            <li key={stamp.id} className="min-w-0">
              <StampCard stamp={stamp} />
            </li>
          ))}
        </ul>
      )}
      {isAdding && (
        <StampDialog
          title={t('form.title')}
          purposes={free}
          error={create.error}
          isPending={create.isPending}
          onSave={(entry) => {
            create.mutate(entry, { onSuccess: close });
          }}
          onClose={close}
        />
      )}
    </>
  );
}
