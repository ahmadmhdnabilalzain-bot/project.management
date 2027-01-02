import type { DeviationDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { formatAmount } from '../contracts/money';
import { CostDialog } from './cost-dialog';
import './locale-types';
import { DEVIATION_PERMISSIONS } from './permissions';
import { useDeviationCost } from './queries';

/**
 * Drawn only from what the cost route answers. To someone outside the two contracting parties it
 * says that there is a cost effect, and nothing else.
 */
export function CostCard({
  projectId,
  deviation,
}: {
  readonly projectId: string;
  readonly deviation: DeviationDetail;
}) {
  const { t } = useTranslation('deviations');
  const format = useFormatters();
  const user = useSignedInUser();
  const can = useCan();
  const address = { contractId: deviation.contractId, deviationId: deviation.id };
  const { data, error, refetch, isFetched } = useDeviationCost(user, projectId, address);
  const [isEditing, setEditing] = useState(false);
  const status = error instanceof ApiError ? error.status : undefined;
  // The server takes a cost from the contractor alone, until the deviation is decided.
  const isOpen = ['raised', 'under_assessment'].includes(deviation.status);
  const canWrite = isOpen && can(DEVIATION_PERMISSIONS.edit);

  // Not `isPending`: reading again after "none entered" is pending too, and would close the dialog.
  if (!isFetched) return null;
  if (status === 403) {
    return deviation.hasCost ? (
      <Card title={t('cost.title')}>
        <p className="text-text-muted">{t('cost.hidden')}</p>
      </Card>
    ) : null;
  }
  const isNotEntered = status === 404;
  const money = (minor: number | null, currency: string) =>
    minor === null ? '–' : <bdi>{formatAmount(minor, currency, format.locale)}</bdi>;

  return (
    <Card title={t('cost.title')}>
      {error && !isNotEntered ? (
        <ErrorState
          title={t('cost.errorTitle')}
          error={error}
          onRetry={() => void refetch()}
          headingLevel={3}
        />
      ) : null}
      {isNotEntered && <p className="text-text-muted">{t('cost.none')}</p>}
      {data && (
        <dl className="flex flex-col gap-2">
          <div>
            <dt className="text-sm text-text-muted">{t('cost.impact')}</dt>
            <dd className="text-xl font-medium">{money(data.costImpactMinor, data.currency)}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">{t('cost.share')}</dt>
            <dd>{money(data.contractorShareMinor, data.currency)}</dd>
          </div>
          {data.notes !== '' && (
            <div>
              <dt className="text-sm text-text-muted">{t('cost.notes')}</dt>
              <dd dir="auto" className="whitespace-pre-wrap">
                {data.notes}
              </dd>
            </div>
          )}
        </dl>
      )}
      <p className="mt-3 text-sm text-text-muted">{t('cost.shownToBoth')}</p>
      {canWrite && (data !== undefined || isNotEntered) && (
        <Button
          variant="secondary"
          className="mt-3"
          onClick={() => {
            setEditing(true);
          }}
        >
          {t(data ? 'cost.change' : 'cost.record')}
        </Button>
      )}
      {isEditing && (
        <CostDialog
          projectId={projectId}
          address={address}
          cost={data}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </Card>
  );
}
