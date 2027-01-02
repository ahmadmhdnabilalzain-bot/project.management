import type { VariationDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../contracts/command-error';
import './locale-types';
import { useDecideVariation } from './queries';

const OUTCOMES = [
  ['approved', 'primary', 'decide.sendApproved'],
  ['revise_and_resubmit', 'secondary', 'decide.sendBack'],
  ['rejected', 'danger', 'decide.sendRejected'],
] as const;

/**
 * The step offered to this person. The owner's step needs a signature, which a variation cannot
 * have yet, so it says so and offers nothing.
 */
export function DecisionCard({
  projectId,
  variation,
}: {
  readonly projectId: string;
  readonly variation: VariationDetail;
}) {
  const { t } = useTranslation('variations');
  const user = useSignedInUser();
  const decide = useDecideVariation(user, projectId);
  const [comment, setComment] = useState('');
  const [isMissing, setMissing] = useState(false);
  const step = variation.openStep;
  if (step === null) return null;
  if (variation.status === 'awaiting_owner') {
    return (
      <Card title={t('decide.title')}>
        <p>{t('decide.ownerWaits')}</p>
      </Card>
    );
  }
  // A consultant reads no price, so only the owner rejects a priced variation (L-086).
  const outcomes = OUTCOMES.filter(([outcome]) => outcome !== 'rejected' || !variation.hasCost);
  const send = (outcome: (typeof OUTCOMES)[number][0]) => {
    const text = comment.trim();
    // Sending back and rejecting say why.
    if (outcome !== 'approved' && text === '') {
      setMissing(true);
      return;
    }
    decide.mutate({ step, body: { outcome, ...(text === '' ? {} : { comment: text }) } });
  };
  return (
    <Card title={t('decide.title')}>
      <div className="flex flex-col gap-3">
        {decide.error && <CommandError error={decide.error} />}
        <TextArea
          label={t('decide.comment')}
          hint={t('noMoney')}
          rows={3}
          maxLength={4000}
          value={comment}
          error={isMissing && comment.trim() === '' ? t('formError.required') : undefined}
          onChange={(event) => {
            setComment(event.target.value);
          }}
        />
        <div className="flex flex-wrap gap-2">
          {outcomes.map(([outcome, variant, label]) => (
            <Button
              key={outcome}
              variant={variant}
              disabled={decide.isPending || (decide.error !== null && isOvertaken(decide.error))}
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
