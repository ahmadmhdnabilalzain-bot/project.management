import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { AddEventDialog } from './add-event-dialog';
import { useContractEvents } from './queries';

export function EventsCard({
  projectId,
  contractId,
}: {
  readonly projectId: string;
  readonly contractId: string;
}) {
  const { t } = useTranslation('commercial-terms');
  const format = useFormatters();
  const events = useContractEvents(useSignedInUser(), projectId, contractId);
  const [isAdding, setAdding] = useState(false);
  const day = (value: string) => format.date(new Date(value));

  return (
    <Card title={t('events.title')}>
      {events.error && !events.data ? (
        <ErrorState
          title={t('events.errorTitle')}
          error={events.error}
          onRetry={() => void events.refetch()}
          headingLevel={3}
        />
      ) : null}
      {events.isPending && <Skeleton />}
      {events.data?.items.length === 0 && <p className="text-text-muted">{t('events.empty')}</p>}
      <ul className="divide-y divide-divider">
        {events.data?.items.map((event) => (
          <li key={event.id} className="py-2">
            <p className="flex flex-wrap items-baseline justify-between gap-x-4">
              <span className="font-medium">{t(`event.${event.kind}`)}</span>
              <span>{day(event.on)}</span>
            </p>
            {event.note !== null && (
              <p>
                <bdi>{event.note}</bdi>
              </p>
            )}
            <p className="flex flex-wrap items-center gap-x-4 text-sm text-text-muted">
              <span>
                {t('field.recordedOn')}: {day(event.recordedOn)}
              </span>
              {!event.current && <Badge>{t('events.replaced')}</Badge>}
            </p>
          </li>
        ))}
      </ul>
      {events.data?.canAdd && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('events.add')}
        </Button>
      )}
      {isAdding && (
        <AddEventDialog
          projectId={projectId}
          contractId={contractId}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </Card>
  );
}
