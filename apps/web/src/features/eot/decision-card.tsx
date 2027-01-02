import type { EotClaimDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../contracts/command-error';
import { dayCount } from './draft-form';
import './locale-types';
import { useDecideClaim, useDetermine } from './queries';

const OUTCOMES = [
  ['approved', 'primary', 'decide.approve'],
  ['revise_and_resubmit', 'secondary', 'decide.sendBack'],
  ['rejected', 'danger', 'decide.reject'],
] as const;

/**
 * The step offered to this person. The consultant states the days, then approves. The owner's step
 * needs a signature, which a claim cannot have yet, so it says so and offers nothing.
 */
export function DecisionCard({
  projectId,
  claim,
}: {
  readonly projectId: string;
  readonly claim: EotClaimDetail;
}) {
  const { t } = useTranslation('eot');
  const user = useSignedInUser();
  const decide = useDecideClaim(user, projectId);
  const determine = useDetermine(user, projectId);
  const [days, setDays] = useState(claim.daysDetermined?.toString() ?? '');
  const [comment, setComment] = useState('');
  const [missing, setMissing] = useState<'days' | 'comment'>();
  const step = claim.openStep;
  if (step === null) return null;
  if (claim.status === 'awaiting_owner') {
    return (
      <Card title={t('decide.title')}>
        <p>{t('decide.ownerWaits')}</p>
      </Card>
    );
  }
  const error = decide.error ?? determine.error;
  const isBusy = decide.isPending || determine.isPending || (error !== null && isOvertaken(error));
  const record = () => {
    const daysDetermined = dayCount(days);
    if (daysDetermined === undefined || daysDetermined === null) {
      setMissing('days');
      return;
    }
    setMissing(undefined);
    determine.mutate({ claim, daysDetermined });
  };
  const send = (outcome: (typeof OUTCOMES)[number][0]) => {
    const text = comment.trim();
    // Approval rests on the recorded figure; sending back and rejecting say why.
    const lacks =
      outcome === 'approved'
        ? claim.daysDetermined === null
          ? 'days'
          : undefined
        : text === ''
          ? 'comment'
          : undefined;
    setMissing(lacks);
    if (lacks) return;
    decide.mutate({ step, body: { outcome, ...(text === '' ? {} : { comment: text }) } });
  };
  return (
    <Card title={t('decide.title')}>
      <div className="flex flex-col gap-3">
        {error && <CommandError error={error} />}
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            label={t('field.daysDetermined')}
            dir="ltr"
            inputMode="numeric"
            maxLength={5}
            value={days}
            error={missing === 'days' ? t('decide.recordFirst') : undefined}
            onChange={(event) => {
              setDays(event.target.value);
            }}
          />
          <Button variant="secondary" disabled={isBusy} onClick={record}>
            {t('decide.record')}
          </Button>
        </div>
        <TextArea
          label={t('decide.comment')}
          hint={t('noMoney')}
          rows={3}
          maxLength={4000}
          value={comment}
          error={
            missing === 'comment' && comment.trim() === '' ? t('formError.required') : undefined
          }
          onChange={(event) => {
            setComment(event.target.value);
          }}
        />
        <div className="flex flex-wrap gap-2">
          {OUTCOMES.map(([outcome, variant, label]) => (
            <Button
              key={outcome}
              variant={variant}
              disabled={isBusy}
              onClick={() => {
                send(outcome);
              }}
            >
              {t(label)}
            </Button>
          ))}
        </div>
      </div>
    </Card>
  );
}
