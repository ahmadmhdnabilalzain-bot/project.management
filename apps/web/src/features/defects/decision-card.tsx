import type { StepDecisionBody } from '@pm/contracts';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextArea } from '../../components/ui';

/** The step that is the caller's now: pass it, or give it back with the reason. */
export function DecisionCard({
  title,
  body,
  passLabel,
  commentHint,
  canReturn,
  isBusy,
  onDecide,
  children,
}: {
  readonly title: string;
  readonly body: string;
  readonly passLabel: string;
  /** When the comment is needed, in the words of the record. */
  readonly commentHint: string;
  readonly canReturn: boolean;
  readonly isBusy: boolean;
  readonly onDecide: (body: StepDecisionBody) => void;
  /** Why the last answer was refused. */
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation('defects');
  const [comment, setComment] = useState('');
  const [isReturning, setReturning] = useState(false);

  return (
    <Card title={title}>
      <p className="mb-3 text-sm text-text-muted">{body}</p>
      {canReturn && (
        <TextArea
          className="mb-3"
          label={t('decision.comment')}
          hint={commentHint}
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
          {passLabel}
        </Button>
        {canReturn && (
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
