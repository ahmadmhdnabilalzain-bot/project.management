import type { CloseoutItemDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCompanyName, useDay } from './text';

/** Every round, request and move of an item, as the record keeps them. */
export function ItemHistory({ item }: { readonly item: CloseoutItemDetail }) {
  const { t } = useTranslation('handover');
  const format = useFormatters();
  const companyName = useCompanyName();
  const day = useDay();
  const when = (at: string) => format.date(new Date(at));
  const dayOrNone = (value: string | null) => (value === null ? t('noDate') : day(value));
  return (
    <>
      {item.rounds.length > 0 && (
        <Card title={t('rounds')}>
          <ol className="divide-y divide-divider">
            {item.rounds.map((round) => (
              <li key={round.roundNo} className="py-3">
                <p className="font-medium">
                  {t('round', { number: format.number(round.roundNo) })}
                  {' · '}
                  {t(`roundOutcome.${round.outcome}`)}
                </p>
                <p className="text-sm text-text-muted">
                  <bdi>{companyName(round.submittedBy)}</bdi> · {when(round.submittedAt)}
                </p>
                {round.note !== null && (
                  <p>
                    <bdi>{round.note}</bdi>
                  </p>
                )}
                {round.comment !== null && (
                  <p>
                    {t('reviewerSays')} <bdi>{round.comment}</bdi>
                  </p>
                )}
                <ul className="list-disc ps-5 text-sm">
                  {round.files.map((file) => (
                    <li key={file.attachmentId ?? file.drawingRevisionId ?? file.name}>
                      <bdi>{file.name}</bdi>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </Card>
      )}
      {item.waivers.length > 0 && (
        <Card title={t('waivers')}>
          <ul className="divide-y divide-divider">
            {item.waivers.map((waiver) => (
              <li key={waiver.requestedAt} className="py-3">
                <p className="font-medium">{t(`requestOutcome.${waiver.outcome}`)}</p>
                <p className="text-sm text-text-muted">
                  <bdi>{companyName(waiver.requestedBy)}</bdi> · {when(waiver.requestedAt)}
                </p>
                <p>
                  <bdi>{waiver.reason}</bdi>
                </p>
                {waiver.comment !== null && (
                  <p>
                    {t('answer')} <bdi>{waiver.comment}</bdi>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {item.dueRequests.length > 0 && (
        <Card title={t('dueRequests')}>
          <ul className="divide-y divide-divider">
            {item.dueRequests.map((request) => (
              <li key={request.requestedAt} className="py-3">
                <p className="font-medium">
                  {t('askedFor', { day: day(request.dueOn) })}
                  {' · '}
                  {t(`requestOutcome.${request.outcome}`)}
                </p>
                <p className="text-sm text-text-muted">
                  <bdi>{companyName(request.requestedBy)}</bdi> · {when(request.requestedAt)}
                </p>
                <p>
                  <bdi>{request.reason}</bdi>
                </p>
                {request.comment !== null && (
                  <p>
                    {t('answer')} <bdi>{request.comment}</bdi>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {item.dueChanges.length > 0 && (
        <Card title={t('dueChanges')}>
          <ul className="list-disc ps-5">
            {item.dueChanges.map((change) => (
              <li key={change.changedAt}>
                {t('moved', { from: dayOrNone(change.from), to: dayOrNone(change.to) })}
                {' · '}
                <bdi>{companyName(change.changedBy)}</bdi>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {item.reopenings.length > 0 && (
        <Card title={t('reopenings')}>
          <ul className="divide-y divide-divider">
            {item.reopenings.map((reopening) => (
              <li key={reopening.reopenedAt} className="py-3">
                <p className="text-sm text-text-muted">
                  <bdi>{companyName(reopening.reopenedBy)}</bdi> · {when(reopening.reopenedAt)}
                </p>
                <p>
                  <bdi>{reopening.reason}</bdi>
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
