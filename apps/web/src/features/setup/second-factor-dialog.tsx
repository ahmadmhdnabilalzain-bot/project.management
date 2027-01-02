import type { Member, SecondFactorReset } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { API_CLIENT_ERROR, ApiError } from '../../api/errors';
import { Button, Dialog, ErrorState, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { isWaiting, useSecondFactorReset } from './second-factor-queries';

/** How the last reset of this person ended, or that one is being made. */
function LastReset({ reset }: { readonly reset: SecondFactorReset }) {
  const { t } = useTranslation('setup');
  const format = useFormatters();
  if (isWaiting(reset)) return <p>{t('secondFactor.waiting')}</p>;
  const date = format.date(new Date(reset.completedAt ?? reset.requestedAt));
  if (reset.status === 'succeeded') return <p>{t('secondFactor.done', { date })}</p>;
  const key = reset.removalStarted ? 'secondFactor.partlyDone' : 'secondFactor.notDone';
  return <p>{t(key, { date, code: reset.failureCode })}</p>;
}

/** For somebody who lost their phone and recovery codes: says what it does, then how it went. */
/** No answer came back: the request may still have been taken. */
const isAnswerLost = (error: Error) =>
  error instanceof ApiError &&
  (error.code === API_CLIENT_ERROR.network || error.code === API_CLIENT_ERROR.timeout);

export function SecondFactorDialog({
  companyId,
  member,
  onClose,
}: {
  readonly companyId: string;
  readonly member: Member;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('setup');
  const { latest, request } = useSecondFactorReset(
    useSignedInUser(),
    companyId,
    member.membershipId,
  );
  const waiting = isWaiting(latest.data);

  return (
    <Dialog
      isOpen
      title={t('secondFactor.title', { name: member.displayName })}
      description={t('secondFactor.body')}
      onClose={onClose}
      isDismissible={!request.isPending}
      footer={
        <>
          {/* Focus starts on the way out. */}
          <Button variant="secondary" data-autofocus onClick={onClose} disabled={request.isPending}>
            {t(waiting ? 'actions.done' : 'actions.cancel')}
          </Button>
          {!waiting && (
            <Button
              variant="danger"
              isLoading={request.isPending}
              disabled={latest.isPending}
              onClick={() => {
                request.mutate();
              }}
            >
              {t('actions.resetSecondFactor')}
            </Button>
          )}
        </>
      }
    >
      <div role="status">
        {latest.isPending ? <Skeleton /> : latest.data && <LastReset reset={latest.data} />}
      </div>
      {request.error !== null && (
        <ErrorState
          title={t(isAnswerLost(request.error) ? 'secondFactor.requestUnknown' : 'failed')}
          error={request.error}
          headingLevel={3}
        />
      )}
      {latest.error !== null && (
        <ErrorState
          title={t('secondFactor.statusUnread')}
          error={latest.error}
          headingLevel={3}
          onRetry={() => {
            void latest.refetch();
          }}
        />
      )}
    </Dialog>
  );
}
