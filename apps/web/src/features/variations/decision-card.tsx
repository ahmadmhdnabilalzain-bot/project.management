import type { VariationDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../contracts/command-error';
import { RecordSigningCard } from '../submittals/signing/record-signing-card';
import './locale-types';
import { useDecideVariation } from './queries';

const OUTCOMES = [
  ['approved', 'primary', 'decide.sendApproved'],
  ['revise_and_resubmit', 'secondary', 'decide.sendBack'],
  ['rejected', 'danger', 'decide.sendRejected'],
] as const;

/** The step offered to this person. The owner's decision is signed. */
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
      <RecordSigningCard
        key={step.stepId}
        projectId={projectId}
        recordType="variation"
        record={variation}
        step={step}
        decide={decide}
        choices={OUTCOMES.map(([outcome, variant]) => ({
          outcome,
          variant,
          // The owner's words: nothing goes on to anyone after them.
          label: t(`decide.${outcome}`),
          // Sending back and rejecting say why.
          needsComment: outcome !== 'approved',
        }))}
        words={{
          title: t('decide.title'),
          hint: t('decide.signed'),
          comment: t('decide.comment'),
          commentHint: t('noMoney'),
          commentNeeded: t('formError.required'),
        }}
      />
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
