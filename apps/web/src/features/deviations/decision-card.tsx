import type { DeviationDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../contracts/command-error';
import './locale-types';
import { useDecideDeviation } from './queries';

/**
 * The step offered to this person: accept or reject. The owner's step needs a signature, which a
 * deviation cannot have yet, so it says so and offers nothing.
 */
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
      <Card title={t('decide.title')}>
        <p>{t('decide.ownerWaits')}</p>
      </Card>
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
