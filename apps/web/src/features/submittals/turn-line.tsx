import type { SubmittalResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useNameList } from './submittal-text';
import { DaysLeft } from './review-due';
import { isInOwnCheck, resubmissionDaysLeft, reviewDaysLeft, waitingOf } from './timing';

/** Whose turn it is, since when, and whether it is late: the first thing a reader asks. */
export function TurnLine({ submittal }: { readonly submittal: SubmittalResponse }) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const user = useSignedInUser();
  const list = useNameList();
  const now = new Date();
  const ours = waitingOf(submittal, now, user.organisationId ?? 'none');
  const waiting = ours ?? waitingOf(submittal, now);
  const again = resubmissionDaysLeft(submittal, now);
  if (again !== undefined && submittal.resubmissionDueOn !== null) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-attention-line bg-surface px-4 py-3">
        <p className="font-medium">
          {t('submittals.review.sendAgainBy', {
            date: format.date(new Date(submittal.resubmissionDueOn)),
          })}
        </p>
        <DaysLeft days={again} />
      </div>
    );
  }
  if (!waiting) return null;
  const left = reviewDaysLeft(submittal, now);
  const date = (iso: string) => format.date(new Date(iso));
  const name = list(
    submittal.reviewSteps
      .filter((step) => step.status === 'open')
      .flatMap((step) => step.organisationName ?? []),
  );

  // While a question waits, the days are stopped and the next move is the submitter's.
  const paused = submittal.reviewSteps.find(
    (step) => step.status === 'open' && step.awaitingSince !== null,
  );
  if (paused?.awaitingSince) {
    return (
      <div className="border-s-4 border-attention-line ps-3">
        <p className="font-medium">
          {t('submittals.turn.question', {
            name: submittal.ownerOrganisationName,
            date: date(paused.awaitingSince),
          })}
        </p>
      </div>
    );
  }

  return (
    <div
      className={`flex flex-wrap content-center items-center gap-x-3 border-s-4 ps-3 ${
        ours ? 'border-now' : 'border-divider-strong'
      }`}
    >
      <p className="font-medium">
        {ours
          ? t('submittals.turn.ours', { date: date(waiting.since) })
          : t('submittals.turn.theirs', { name, date: date(waiting.since) })}
      </p>
      <p className="text-sm">{t('submittals.days', { count: waiting.days })}</p>
      {isInOwnCheck(submittal) ? (
        <p className="text-sm">{t('submittals.review.ownCheck')}</p>
      ) : left !== undefined && submittal.reviewDueOn !== null ? (
        // The review has one date, fixed when it reached the consultant, whoever holds it now.
        <>
          <p className="text-sm">
            {t('submittals.review.dueOn', { date: date(submittal.reviewDueOn) })}
          </p>
          <DaysLeft days={left} />
        </>
      ) : (
        <>
          {waiting.due && (
            <p className="text-sm">{t('submittals.dueOn', { date: date(waiting.due) })}</p>
          )}
          {waiting.lateDays > 0 && (
            <Badge tone="danger">{t('submittals.lateBy', { count: waiting.lateDays })}</Badge>
          )}
        </>
      )}
    </div>
  );
}
