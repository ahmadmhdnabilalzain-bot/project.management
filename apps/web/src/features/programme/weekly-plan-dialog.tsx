import type { Commitment, Programme, WeeklyPlan } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Dialog, ErrorState, Skeleton, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useName } from './names';
import { PROGRAMME_PERMISSIONS } from './permissions';
import { shiftDays } from './timeline';
import { CommitForm } from './weekly-plan-commit';
import { useRecordResult, useRemoveCommitment, useWeeklyPlan } from './weekly-plan-queries';

const WEEK_DAYS = 7;

/** One week at a time: who committed to what, what was kept, and the score. */
export function WeeklyPlanDialog({
  programme,
  onClose,
}: {
  readonly programme: Programme;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('programme');
  const format = useFormatters();
  const can = useCan();
  const user = useSignedInUser();
  const [week, setWeek] = useState<string>();
  const plan = useWeeklyPlan(user, programme.projectId, week);
  const heading = useId();
  const data = plan.data;
  const mayEdit = can(PROGRAMME_PERMISSIONS.commit);
  return (
    <Dialog isOpen onClose={onClose} title={t('weeklyPlan.title')}>
      <div className="grid gap-4">
        {plan.error && (
          <ErrorState
            title={t('weeklyPlan.loadFailed')}
            error={plan.error}
            onRetry={() => void plan.refetch()}
            headingLevel={3}
          />
        )}
        {plan.isPending && <Skeleton />}
        {data !== undefined && (
          <>
            <h3 id={heading} className="font-semibold">
              {t('weeklyPlan.window', {
                from: format.date(new Date(data.weekStart)),
                to: format.date(new Date(data.weekEnd)),
              })}
            </h3>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setWeek(shiftDays(data.weekStart, -WEEK_DAYS));
                }}
              >
                {t('weeklyPlan.previous')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setWeek(shiftDays(data.weekStart, WEEK_DAYS));
                }}
              >
                {t('weeklyPlan.next')}
              </Button>
            </div>
            <Score plan={data} />
            {data.commitments.length > 0 && (
              <ul aria-labelledby={heading} className="grid gap-4">
                {data.commitments.map((commitment) => (
                  <Item
                    key={commitment.id}
                    projectId={programme.projectId}
                    plan={data}
                    commitment={commitment}
                    mayEdit={mayEdit}
                  />
                ))}
              </ul>
            )}
            {mayEdit && data.isOpenForCommitments && (
              // Another week is another form: what was chosen does not follow.
              <CommitForm key={data.weekStart} programme={programme} plan={data} />
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function Score({ plan }: { readonly plan: WeeklyPlan }) {
  const { t } = useTranslation('programme');
  const format = useFormatters();
  const name = useName();
  const words = (score: { committed: number; done: number; percent: number | null }) =>
    t('weeklyPlan.score', {
      done: format.number(score.done),
      committed: format.number(score.committed),
      percent: format.number(score.percent ?? 0),
    });
  if (plan.total.committed === 0) return <p className="text-sm">{t('weeklyPlan.none')}</p>;
  return (
    <div className="grid gap-1">
      <p className="font-semibold">{words(plan.total)}</p>
      {plan.companies.map((company) => (
        <p key={company.orgId} className="text-sm break-words">
          {t('weeklyPlan.companyScore', { company: name(company), score: words(company) })}
        </p>
      ))}
    </div>
  );
}

function Item({
  projectId,
  plan,
  commitment,
  mayEdit,
}: {
  readonly projectId: string;
  readonly plan: WeeklyPlan;
  readonly commitment: Commitment;
  readonly mayEdit: boolean;
}) {
  const { t } = useTranslation('programme');
  const name = useName();
  const user = useSignedInUser();
  const record = useRecordResult(user, projectId);
  const remove = useRemoveCommitment(user, projectId);
  const [isSayingWhy, setSayingWhy] = useState(false);
  const [reason, setReason] = useState('');
  const { id, isDone } = commitment;
  const about = { activity: commitment.code, company: name(commitment.company) };
  const mayAnswer = mayEdit && plan.isOpenForResults;
  const mayRemove =
    mayEdit && plan.isOpenForCommitments && isDone === null && commitment.isRemovable;
  const failed = record.error ?? remove.error;
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (reason.trim() === '') return;
    record.mutate(
      { id, result: { isDone: false, reason: reason.trim() } },
      {
        onSuccess: () => {
          setSayingWhy(false);
          setReason('');
        },
      },
    );
  };
  return (
    <li className="grid gap-1 border-s-2 border-border ps-3">
      <p className="break-words">
        <span className="font-semibold">{commitment.code}</span> {name(commitment)}
      </p>
      <p className="text-sm break-words text-text-muted">{name(commitment.company)}</p>
      {commitment.note !== null && <p className="text-sm break-words">{commitment.note}</p>}
      <p>
        {isDone === null && <Badge>{t('weeklyPlan.unanswered')}</Badge>}
        {isDone === true && <Badge tone="success">{t('weeklyPlan.done')}</Badge>}
        {isDone === false && <Badge tone="danger">{t('weeklyPlan.notDone')}</Badge>}
      </p>
      {commitment.reason !== null && <p className="text-sm break-words">{commitment.reason}</p>}
      {failed && <ErrorState title={t('weeklyPlan.saveFailed')} error={failed} headingLevel={4} />}
      {(mayAnswer || mayRemove) && (
        <div className="flex flex-wrap gap-2">
          {mayAnswer && isDone !== true && (
            <Button
              variant="secondary"
              aria-label={t('weeklyPlan.markDoneOf', about)}
              isLoading={record.isPending}
              onClick={() => {
                record.mutate({ id, result: { isDone: true } });
              }}
            >
              {t('weeklyPlan.markDone')}
            </Button>
          )}
          {mayAnswer && isDone !== false && !isSayingWhy && (
            <Button
              variant="secondary"
              aria-label={t('weeklyPlan.markNotDoneOf', about)}
              onClick={() => {
                setSayingWhy(true);
              }}
            >
              {t('weeklyPlan.markNotDone')}
            </Button>
          )}
          {mayRemove && (
            <Button
              variant="secondary"
              aria-label={t('weeklyPlan.removeOf', about)}
              isLoading={remove.isPending}
              onClick={() => {
                remove.mutate(id);
              }}
            >
              {t('weeklyPlan.remove')}
            </Button>
          )}
        </div>
      )}
      {isSayingWhy && (
        <form onSubmit={submit} className="grid gap-2">
          <TextField
            required
            maxLength={200}
            label={t('weeklyPlan.reason')}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
          <Button type="submit" isLoading={record.isPending} className="justify-self-start">
            {t('weeklyPlan.record')}
          </Button>
        </form>
      )}
    </li>
  );
}
