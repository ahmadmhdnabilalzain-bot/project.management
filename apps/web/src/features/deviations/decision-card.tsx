import type { DeviationDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../contracts/command-error';
import { RecordSigningCard } from '../submittals/signing/record-signing-card';
import './locale-types';
import { useDecideDeviation } from './queries';

/** The step offered to this person: accept or reject. The owner's decision is signed. */
export function DecisionCard({
  projectId,
  deviation,
}: {
  readonly projectId: string;
  readonly deviation: DeviationDetail;
}) {
  const { t } = useTranslation('deviations');
  const user = useSignedInUser();
  const decide = useDecideDeviation(user, projectId);
  const [comment, setComment] = useState('');
  const [isMissing, setMissing] = useState(false);
  const step = deviation.openStep;
  if (step === null) return null;
  if (deviation.status === 'awaiting_owner') {
    return (
      <RecordSigningCard
        key={step.stepId}
        projectId={projectId}
        recordType="deviation"
        record={deviation}
        step={step}
        decide={decide}
        choices={[
          {
            outcome: 'approved',
            variant: 'primary',
            label: t('decide.accept'),
            needsComment: false,
          },
          { outcome: 'rejected', variant: 'danger', label: t('decide.reject'), needsComment: true },
        ]}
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
  const send = (outcome: 'approved' | 'rejected') => {
    const text = comment.trim();
    // A rejection says why.
    if (outcome === 'rejected' && text === '') {
      setMissing(true);
      return;
    }
    decide.mutate({ step, body: { outcome, ...(text === '' ? {} : { comment: text }) } });
  };
  const isBusy = decide.isPending || (decide.error !== null && isOvertaken(decide.error));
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
          <Button
            disabled={isBusy}
            onClick={() => {
              send('approved');
            }}
          >
            {t('decide.accept')}
          </Button>
          <Button
            variant="danger"
            disabled={isBusy}
            onClick={() => {
              send('rejected');
            }}
          >
            {t('decide.reject')}
          </Button>
        </div>
      </div>
    </Card>
  );
}
