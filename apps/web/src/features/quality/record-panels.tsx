import type { InspectionDetail } from '@pm/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { attemptRef } from './names';
import type { Command } from './queries';
import { useSlotTime } from './slot-time';

interface Panel {
  readonly record: InspectionDetail;
}
interface Acting extends Panel {
  readonly isBusy: boolean;
  readonly onRun: (command: Command) => void;
  /** Why the last change asked here was refused. */
  readonly children?: ReactNode;
}

/** The inspector's words with the result, or the reason, of the current attempt. */
export function ResultWords({ record }: Panel) {
  const { t } = useTranslation('quality');
  const decision = record.decisions.find((one) => one.attemptNo === record.attemptNo);
  if (!decision) return null;
  return (
    <Card title={t('inspection.inspectorWords')}>
      {decision.comment && (
        <p>
          <bdi>{decision.comment}</bdi>
        </p>
      )}
      <Decided at={decision.at} agreedFor={decision.agreedFor} />
    </Card>
  );
}

/** When it was decided, beside the time that was agreed: an inspector may come early. */
function Decided({ at, agreedFor }: { readonly at: string; readonly agreedFor: string | null }) {
  const { t } = useTranslation('quality');
  const slotTime = useSlotTime();
  return (
    <p className="text-sm text-text-muted">
      {t('inspection.decidedAt', { time: slotTime(at) })}
      {agreedFor !== null && ` · ${t('inspection.agreedFor', { time: slotTime(agreedFor) })}`}
    </p>
  );
}

/** What has to be done after an approval with comments. */
export function FollowUps({ record, isBusy, onRun, children }: Acting) {
  const { t } = useTranslation('quality');
  const format = useFormatters();
  if (record.commentActions.length === 0) return null;
  return (
    <Card title={t('inspection.actionsToDo')}>
      <ul>
        {record.commentActions.map((action) => (
          <li key={action.id} className="border-b border-divider py-2 last:border-b-0">
            <p>
              <bdi>{action.text}</bdi>
            </p>
            <p className="text-sm text-text-muted">
              {t('inspection.due', { date: format.date(new Date(action.dueOn)) })}
              {' · '}
              {t(`inspection.actionState.${action.status}`)}
            </p>
            {action.actions.map((does) => (
              <Button
                key={does}
                variant="secondary"
                className="mt-1"
                disabled={isBusy}
                onClick={() => {
                  onRun({ kind: does, actionId: action.id });
                }}
              >
                {t(`inspection.${does === 'done' ? 'reportDone' : 'acceptDone'}`)}
              </Button>
            ))}
          </li>
        ))}
      </ul>
      {children}
    </Card>
  );
}

/** The times asked for and offered, and what the caller may answer. */
export function BookingCard({
  record,
  isBusy,
  onRun,
  onAsk,
  children,
}: Acting & { readonly onAsk: (asking: 'propose' | 'request') => void }) {
  const { t } = useTranslation('quality');
  const slotTime = useSlotTime();
  const can = (action: InspectionDetail['actions'][number]) => record.actions.includes(action);
  return (
    <Card title={t('inspection.booking')}>
      {record.slots.length === 0 ? (
        <p className="text-text-muted">{t('inspection.noBooking')}</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {record.slots.map((slot) => (
            <li key={`${slot.kind}-${slot.at}`} className="flex flex-wrap gap-x-2">
              <span className="font-medium">{t(`inspection.slot.${slot.kind}`)}</span>
              <span>{slotTime(slot.startsAt, slot.endsAt)}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {(['accept', 'confirm'] as const).filter(can).map((action) => (
          <Button
            key={action}
            disabled={isBusy}
            onClick={() => {
              onRun({ kind: 'slot', body: { action } });
            }}
          >
            {t(`inspection.${action === 'accept' ? 'acceptTime' : 'confirmTime'}`)}
          </Button>
        ))}
        {(['propose', 'request'] as const).filter(can).map((action) => (
          <Button
            key={action}
            variant="secondary"
            onClick={() => {
              onAsk(action);
            }}
          >
            {t(`inspection.${action === 'propose' ? 'proposeTime' : 'requestTime'}`)}
          </Button>
        ))}
      </div>
      {children}
    </Card>
  );
}

export function EarlierAttempts({ record }: Panel) {
  const { t } = useTranslation('quality');
  const earlier = record.decisions.filter((one) => one.attemptNo < record.attemptNo);
  if (earlier.length === 0) return null;
  return (
    <Card title={t('inspection.earlier')}>
      <ul>
        {earlier.map((attempt) => (
          <li key={attempt.attemptNo} className="py-1">
            <p className="font-medium">
              <bdi>{attemptRef(record.ref, attempt.attemptNo)}</bdi>
              {' · '}
              {attempt.outcome === 'returned'
                ? t('inspection.state.returned')
                : t(`inspection.outcome.${attempt.outcome}`)}
            </p>
            {attempt.comment && (
              <p className="text-sm text-text-muted">
                <bdi>{attempt.comment}</bdi>
              </p>
            )}
            <Decided at={attempt.at} agreedFor={attempt.agreedFor} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
