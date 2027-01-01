import type { SnagDetail, StepDecisionBody } from '@pm/contracts';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextArea } from '../../components/ui';

/** The step that is the caller's now: report the repair, check it, or accept it. */
export function DecisionCard({
  status,
  isBusy,
  onDecide,
  children,
}: {
  readonly status: Extract<SnagDetail['status'], 'assigned' | 'rectified' | 'verified'>;
  readonly isBusy: boolean;
  readonly onDecide: (body: StepDecisionBody) => void;
  /** Why the last answer was refused. */
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation('defects');
  const [comment, setComment] = useState('');
  const [isReturning, setReturning] = useState(false);
  const isRepair = status === 'assigned';

  return (
    <Card title={t(`decision.${status}.title`)}>
      <p className="mb-3 text-sm text-text-muted">{t(`decision.${status}.body`)}</p>
      {!isRepair && (
        <TextArea
          className="mb-3"
          label={t('decision.comment')}
          hint={t('decision.commentHint')}
          value={comment}
          error={isReturning && comment.trim() === '' ? t('form.required') : undefined}
          onChange={(event) => {
            setComment(event.target.value);
          }}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={isBusy}
          onClick={() => {
            setReturning(false);
            onDecide({
              outcome: 'approved',
              ...(comment.trim() === '' ? {} : { comment: comment.trim() }),
            });
          }}
        >
          {t(`decision.${status}.pass`)}
        </Button>
        {!isRepair && (
          <Button
            variant="secondary"
            disabled={isBusy}
            onClick={() => {
              setReturning(true);
              if (comment.trim() === '') return;
              onDecide({ outcome: 'revise_and_resubmit', comment: comment.trim() });
            }}
          >
            {t('decision.return')}
          </Button>
        )}
      </div>
      {children}
    </Card>
  );
}
