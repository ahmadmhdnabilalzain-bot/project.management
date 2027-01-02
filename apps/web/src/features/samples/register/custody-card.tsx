import type { ApprovedSampleDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, ErrorState, Heading, Skeleton } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { useSignedInUser } from '../../auth/session-context';
import { useLocalName } from '../names';
import { CustodyDialog } from './custody-dialog';
import { useCustody } from './queries';

/** Where the physical sample has been, the latest first. */
export function CustodyCard({
  projectId,
  entry,
}: {
  readonly projectId: string;
  readonly entry: ApprovedSampleDetail;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const { data, error, refetch } = useCustody(user, projectId, entry.id);
  const name = useLocalName();
  const format = useFormatters();
  const [isRecording, setRecording] = useState(false);

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Heading level={2} className="text-lg">
          {t('approved.custody.title')}
        </Heading>
        {entry.actions.includes('custody') && (
          <Button
            variant="secondary"
            onClick={() => {
              setRecording(true);
            }}
          >
            {t('approved.custody.record')}
          </Button>
        )}
      </div>
      {!data && !error && <Skeleton />}
      {error && !data && (
        <ErrorState
          title={t('approved.errorTitle')}
          error={error}
          headingLevel={3}
          onRetry={() => void refetch()}
        />
      )}
      {data?.data.length === 0 && (
        <p className="text-sm text-text-muted">{t('approved.custody.none')}</p>
      )}
      {data && data.data.length > 0 && (
        <ol className="flex flex-col gap-3">
          {data.data.toReversed().map((event) => (
            <li key={event.id}>
              <span className="block font-medium">
                {t(`approved.event.${event.eventKind}`)}
                {event.placeText !== null && (
                  <>
                    {' · '}
                    <bdi>{event.placeText}</bdi>
                  </>
                )}
              </span>
              <span className="block text-sm text-text-muted">
                <bdi>{name(event.holder)}</bdi> · {format.dateMinute(new Date(event.recordedAt))}
              </span>
              {event.note !== null && (
                <span className="block text-sm">
                  <bdi>{event.note}</bdi>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {isRecording && (
        <CustodyDialog
          projectId={projectId}
          entryId={entry.id}
          onClose={() => {
            setRecording(false);
          }}
        />
      )}
    </Card>
  );
}
