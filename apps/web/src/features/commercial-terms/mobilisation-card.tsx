import type { MobilisationItem } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { AddMobilisationDialog } from './add-mobilisation-dialog';
import { MoveMobilisationDialog } from './move-mobilisation-dialog';
import { useMobilisation } from './queries';

/** The temporary facilities and permits to start, with what is late said in words. */
export function MobilisationCard({
  projectId,
  contractId,
}: {
  readonly projectId: string;
  readonly contractId: string;
}) {
  const { t } = useTranslation('commercial-terms');
  const format = useFormatters();
  const checklist = useMobilisation(useSignedInUser(), projectId, contractId);
  const [isAdding, setAdding] = useState(false);
  const [moving, setMoving] = useState<MobilisationItem | null>(null);
  const day = (value: string) => format.date(new Date(value));
  const canEdit = checklist.data?.canEdit ?? false;

  return (
    <Card title={t('mobilisation.title')}>
      {checklist.error && !checklist.data ? (
        <ErrorState
          title={t('mobilisation.errorTitle')}
          error={checklist.error}
          onRetry={() => void checklist.refetch()}
          headingLevel={3}
        />
      ) : null}
      {checklist.isPending && <Skeleton />}
      {checklist.data?.items.length === 0 && (
        <p className="text-text-muted">{t('mobilisation.empty')}</p>
      )}
      <ul className="divide-y divide-divider">
        {checklist.data?.items.map((item) => (
          <li key={item.id} className="py-2">
            <p className="flex flex-wrap items-baseline justify-between gap-x-4">
              <span className="font-medium">
                <bdi>{item.title}</bdi>
              </span>
              <span>
                {t('field.due')}: {day(item.dueOn)}
              </span>
            </p>
            <p className="flex flex-wrap items-center gap-x-4 text-sm text-text-muted">
              <span>{t(`facility.${item.kind}`)}</span>
              {item.firstDueOn !== item.dueOn && (
                <span>
                  {t('mobilisation.firstDue')}: {day(item.firstDueOn)}
                </span>
              )}
              {item.doneOn !== null && (
                <span>
                  {t('field.doneOn')}: {day(item.doneOn)}
                </span>
              )}
              <ItemState item={item} />
              {canEdit && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('mobilisation.updateNamed', { title: item.title })}
                  onClick={() => {
                    setMoving(item);
                  }}
                >
                  {t('mobilisation.update')}
                </Button>
              )}
            </p>
          </li>
        ))}
      </ul>
      {checklist.data?.canAdd && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('mobilisation.add')}
        </Button>
      )}
      {isAdding && (
        <AddMobilisationDialog
          projectId={projectId}
          contractId={contractId}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
      {moving && (
        <MoveMobilisationDialog
          projectId={projectId}
          contractId={contractId}
          item={moving}
          onClose={() => {
            setMoving(null);
          }}
        />
      )}
    </Card>
  );
}

/** One word for where the item stands; the colour only repeats it. */
function ItemState({ item }: { readonly item: MobilisationItem }) {
  const { t } = useTranslation('commercial-terms');
  if (item.withdrawn) return <Badge>{t('mobilisation.withdrawn')}</Badge>;
  if (item.late) return <Badge tone="danger">{t('mobilisation.late')}</Badge>;
  if (item.doneLate) return <Badge tone="warning">{t('mobilisation.doneLate')}</Badge>;
  if (item.doneOn !== null) return <Badge tone="success">{t('mobilisation.done')}</Badge>;
  return <Badge>{t('mobilisation.open')}</Badge>;
}
