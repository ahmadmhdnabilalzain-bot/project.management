import {
  DECISION_COMMENT_MAX_LENGTH,
  decisionCommentSchema,
  PROBLEM_CODES,
  type StepDecisionBody,
  type SubmittalDetail,
  type SubmittalOutcome,
  type SubmittalReviewStep,
} from '@pm/contracts';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { problemTextKey } from '../../api/problem-text';
import { Button, Card, Dialog, Heading, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { GoingOut } from './markup/going-out';
import { useMarkup } from './markup/provider';
import { useStepDecision } from './submittal-queries';

/**
 * One panel for each step the caller could decide while this page has been open. A step stays in
 * the list after it closes, so that nothing the person typed disappears with it.
 */
export function DecisionArea({
  projectId,
  steps,
}: {
  readonly projectId: string;
  readonly steps: SubmittalDetail['reviewSteps'];
}) {
  const [seen, setSeen] = useState<readonly SubmittalReviewStep[]>([]);
  const unseen = steps.filter(
    (step) => step.choices.length > 0 && !seen.some((known) => known.stepId === step.stepId),
  );
  if (unseen.length > 0) setSeen([...seen, ...unseen]);

  return (
    <>
      {seen.map((known) => {
        const now = steps.find((step) => step.stepId === known.stepId);
        return (
          <DecisionPanel
            key={known.stepId}
            projectId={projectId}
            step={now && now.choices.length > 0 ? now : known}
            isOpen={now !== undefined && now.choices.length > 0}
            recorded={{ outcome: now?.outcome ?? null, comment: now?.comment ?? null }}
          />
        );
      })}
    </>
  );
}

/** Said aloud, and given the focus that the button it replaces had. */
function DecisionRecorded({ decision }: { readonly decision: string }) {
  const { t } = useTranslation('document-control');
  const said = useRef<HTMLDivElement>(null);
  useEffect(() => {
    said.current?.focus();
  }, []);
  return (
    <Card className="border-t-4 border-t-positive-line">
      <div ref={said} role="status" tabIndex={-1} className="font-medium">
        {t('submittals.decision.recorded', { decision })}
      </div>
    </Card>
  );
}

const isDraftsChanged = (error: unknown): boolean =>
  error instanceof ApiError && error.code === PROBLEM_CODES.reviewDraftsChanged;

/**
 * The review codes the caller may record on an open step, with the reason in their words. The
 * reason is required where the server says so, and stays written if the request fails.
 */
function DecisionPanel({
  projectId,
  step,
  isOpen,
  recorded,
}: {
  readonly projectId: string;
  readonly step: SubmittalReviewStep;
  readonly isOpen: boolean;
  /** What the step now holds, if it is closed and the caller may read it. */
  readonly recorded: Pick<SubmittalReviewStep, 'outcome'> & { readonly comment: string | null };
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const decision = useStepDecision(user, projectId);
  // A decision seals what the server has, so it waits for what is still on the way there.
  const markup = useMarkup();
  const [outcome, setOutcome] = useState<SubmittalOutcome>();
  const [isAsking, setAsking] = useState(false);
  const [comment, setComment] = useState('');
  const [problem, setProblem] = useState<'needed' | 'invalid'>();
  // What was last sent, kept so that a lost answer can be told from a colleague's decision.
  const [sent, setSent] = useState<StepDecisionBody>();
  const [isAnswered, setAnswered] = useState(false);
  const name = useId();
  const chosen = step.choices.find((choice) => choice.outcome === outcome);
  const isRequired = chosen?.commentRequired === true;
  // Blank is no comment; anything else is kept in the one form the server stores.
  const written = comment.trim() === '' ? undefined : decisionCommentSchema.safeParse(comment);
  const ask = () => {
    if (written === undefined && isRequired) setProblem('needed');
    else if (written && !written.success) setProblem('invalid');
    else {
      void markup?.prepare();
      setAsking(true);
    }
  };
  const label = (choice: SubmittalReviewStep['choices'][number]) =>
    `${choice.outcomeCode} · ${t(`submittals.outcome.${choice.outcome}`)}`;
  const close = () => {
    setAsking(false);
    decision.reset();
  };

  const isOnRecord =
    !isOpen && sent?.outcome === recorded.outcome && (sent.comment ?? null) === recorded.comment;
  const mine = step.choices.find((choice) => choice.outcome === sent?.outcome);
  if (mine && (isAnswered || (isOnRecord && !decision.isPending))) {
    return <DecisionRecorded decision={label(mine)} />;
  }
  // While a request is under way the step may close because of that very request.
  if (!isOpen && !decision.isPending) {
    const isKept = written !== undefined && !(written.success && written.data === recorded.comment);
    if (!isKept && sent === undefined) return null;
    return (
      <Card className="flex flex-col gap-3 border-attention-line">
        <Heading level={2} className="text-lg">
          {t('submittals.decision.title')}
        </Heading>
        <p role="alert" className="font-medium text-attention">
          {t('submittals.decision.closed')}
        </p>
        {isKept && <TextArea label={t('submittals.decision.yours')} value={comment} readOnly />}
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => {
            setComment('');
            setSent(undefined);
            setOutcome(undefined);
            close();
          }}
        >
          {t('submittals.decision.discard')}
        </Button>
      </Card>
    );
  }

  return (
    <Card className="border-t-4 border-t-accent">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-3">
          <Heading level={2} className="text-lg">
            {t('submittals.decision.title')}
          </Heading>
        </legend>
        {step.choices.map((choice) => (
          <label
            key={choice.outcome}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-divider-strong px-3 py-2 has-checked:border-accent has-checked:bg-accent-soft"
          >
            <input
              type="radio"
              name={name}
              value={choice.outcome}
              checked={outcome === choice.outcome}
              onChange={() => {
                setOutcome(choice.outcome);
                setProblem(undefined);
              }}
              className="size-5 shrink-0 accent-accent"
            />
            <span className="font-medium">{label(choice)}</span>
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
      <Button className="mt-3 w-full" disabled={!chosen} onClick={ask}>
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
              disabled={markup?.isUnsaved === true || markup?.isPreparing === true}
              onClick={() => {
                if (!chosen) return;
                const body = {
                  outcome: chosen.outcome,
                  ...(written?.success ? { comment: written.data } : {}),
                  ...(markup?.stepDrafts ? { reviewDrafts: markup.stepDrafts } : {}),
                };
                setSent(body);
                decision.mutate(
                  { stepId: step.stepId, rowVersion: step.rowVersion, body },
                  {
                    onSuccess: () => {
                      close();
                      setAnswered(true);
                    },
                    onError: (error) => {
                      // The drafts changed since they were shown: show them again, then decide.
                      if (isDraftsChanged(error)) void markup?.prepare();
                    },
                  },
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
        <GoingOut />
        {decision.error &&
          (isDraftsChanged(decision.error) ? (
            <p role="alert" className="font-medium text-attention">
              {t(problemTextKey(decision.error) ?? 'network', { ns: 'errors' })}
            </p>
          ) : (
            <CommandError error={decision.error} />
          ))}
      </Dialog>
    </Card>
  );
}
