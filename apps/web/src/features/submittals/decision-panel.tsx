import type { SubmittalOutcome, SubmittalReviewStep } from '@pm/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Dialog, Heading } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useStepDecision } from './submittal-queries';

/**
 * The review codes the caller may record on an open step. A code that needs a comment cannot be
 * chosen yet: the engine stores no comment with a decision, so it would be refused.
 */
export function DecisionPanel({
  projectId,
  step,
}: {
  readonly projectId: string;
  readonly step: SubmittalReviewStep;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const decision = useStepDecision(user, projectId);
  const [outcome, setOutcome] = useState<SubmittalOutcome>();
  const [isAsking, setAsking] = useState(false);
  const name = useId();
  const chosen = step.choices.find((choice) => choice.outcome === outcome);
  const needsComment = step.choices.some((choice) => choice.commentRequired);
  const hint = `${name}-hint`;
  const label = (choice: SubmittalReviewStep['choices'][number]) =>
    `${choice.outcomeCode} · ${t(`submittals.outcome.${choice.outcome}`)}`;
  const close = () => {
    setAsking(false);
    decision.reset();
  };

  return (
    <Card>
      <fieldset aria-describedby={needsComment ? hint : undefined} className="flex flex-col gap-1">
        <legend className="mb-2">
          <Heading level={2} className="text-lg">
            {t('submittals.decision.title')}
          </Heading>
        </legend>
        {step.choices.map((choice) => (
          <label key={choice.outcome} className="flex min-h-11 items-center gap-2">
            <input
              type="radio"
              name={name}
              value={choice.outcome}
              checked={outcome === choice.outcome}
              disabled={choice.commentRequired}
              onChange={() => {
                setOutcome(choice.outcome);
              }}
              className="size-5 accent-accent"
            />
            <span className={choice.commentRequired ? 'text-text-muted' : undefined}>
              {label(choice)}
            </span>
          </label>
        ))}
      </fieldset>
      {needsComment && (
        <p id={hint} className="mt-2 text-sm text-text-muted">
          {t('submittals.decision.commentNotYet')}
        </p>
      )}
      <Button
        className="mt-3"
        disabled={!chosen}
        onClick={() => {
          setAsking(true);
        }}
      >
        {t('submittals.decision.record')}
      </Button>
      <Dialog
        isOpen={isAsking}
        title={t('submittals.decision.record')}
        description={chosen ? t('submittals.decision.confirm', { decision: label(chosen) }) : ''}
        onClose={close}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              {t('submittals.cancel')}
            </Button>
            <Button
              isLoading={decision.isPending}
              onClick={() => {
                if (!chosen) return;
                decision.mutate(
                  {
                    stepId: step.stepId,
                    rowVersion: step.rowVersion,
                    body: { outcome: chosen.outcome },
                  },
                  { onSuccess: close },
                );
              }}
            >
              {t('submittals.decision.record')}
            </Button>
          </>
        }
      >
        {decision.error && <CommandError error={decision.error} />}
      </Dialog>
    </Card>
  );
}
