import {
  DECISION_COMMENT_MAX_LENGTH,
  decisionCommentSchema,
  type SubmittalOutcome,
  type SubmittalReviewStep,
} from '@pm/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Dialog, Heading, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useStepDecision } from './submittal-queries';

/**
 * The review codes the caller may record on an open step, with the reason in their words. The
 * reason is required where the server says so, and stays written if the request fails.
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
  const [comment, setComment] = useState('');
  const [problem, setProblem] = useState<'needed' | 'invalid'>();
  const name = useId();
  const chosen = step.choices.find((choice) => choice.outcome === outcome);
  const isRequired = chosen?.commentRequired === true;
  // Blank is no comment; anything else is kept in the one form the server stores.
  const written = comment.trim() === '' ? undefined : decisionCommentSchema.safeParse(comment);
  const ask = () => {
    if (written === undefined && isRequired) setProblem('needed');
    else if (written && !written.success) setProblem('invalid');
    else setAsking(true);
  };
  const label = (choice: SubmittalReviewStep['choices'][number]) =>
    `${choice.outcomeCode} · ${t(`submittals.outcome.${choice.outcome}`)}`;
  const close = () => {
    setAsking(false);
    decision.reset();
  };

  return (
    <Card>
      <fieldset className="flex flex-col gap-1">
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
              onChange={() => {
                setOutcome(choice.outcome);
                setProblem(undefined);
              }}
              className="size-5 accent-accent"
            />
            <span>{label(choice)}</span>
          </label>
        ))}
      </fieldset>
      {chosen && (
        <TextArea
          className="mt-3"
          label={t(
            isRequired ? 'submittals.decision.reason' : 'submittals.decision.reasonOptional',
          )}
          required={isRequired}
          maxLength={DECISION_COMMENT_MAX_LENGTH}
          value={comment}
          error={problem ? t(`submittals.decision.problem.${problem}`) : undefined}
          onChange={(event) => {
            setComment(event.target.value);
            setProblem(undefined);
          }}
        />
      )}
      <Button className="mt-3" disabled={!chosen} onClick={ask}>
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
                    body: {
                      outcome: chosen.outcome,
                      ...(written?.success ? { comment: written.data } : {}),
                    },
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
        {written?.success && (
          <blockquote
            dir="auto"
            className="border-s-4 border-divider-strong ps-3 whitespace-pre-wrap"
          >
            {written.data}
          </blockquote>
        )}
        {decision.error && <CommandError error={decision.error} />}
      </Dialog>
    </Card>
  );
}
