import {
  DECISION_COMMENT_MAX_LENGTH,
  decisionCommentSchema,
  type StepDecisionBody,
  type SubmittalDetail,
  type SubmittalOutcome,
  type SubmittalReviewStep,
} from '@pm/contracts';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { problemTextKey } from '../../api/problem-text';
import { Button, Card, Dialog, Heading, TextArea } from '../../components/ui';
import { useAuthPlatform } from '../auth/platform';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { DecisionRecorded } from './decision-recorded';
import { GoingOut } from './markup/going-out';
import { useMarkup } from './markup/provider';
import { EMPTY_MARK } from './signing/mark';
import { readDraft, removeDraft, writeDraft, type DraftOwner } from './signing/signing-draft';
import { isDraftsChanged } from './signing/signing-error';
import { asksResubmissionDate, RESUBMISSION_LIMIT_DAYS, uaeDateIn } from './resubmission';
import { ResubmissionField } from './resubmission-field';
import { SigningStep } from './signing/signing-step';
import { useStepDecision } from './submittal-queries';

/**
 * One panel for each step the caller could decide while this page has been open. A step stays in
 * the list after it closes, so that nothing the person typed disappears with it.
 */
export function DecisionArea({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const steps = submittal.reviewSteps;
  const owner = useDraftOwner();
  const { storage } = useAuthPlatform();
  const [seen, setSeen] = useState<readonly SubmittalReviewStep[]>([]);
  const unseen = steps.filter(
    (step) =>
      // A step a colleague decided while this person was signing in still shows their words.
      (step.choices.length > 0 || readDraft(storage, owner, step.stepId) !== null) &&
      !seen.some((known) => known.stepId === step.stepId),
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
            submittal={submittal}
            step={now && now.choices.length > 0 ? now : known}
            isOpen={now !== undefined && now.choices.length > 0}
            recorded={{ outcome: now?.outcome ?? null, comment: now?.comment ?? null }}
          />
        );
      })}
    </>
  );
}

function useDraftOwner(): DraftOwner {
  const { identityId, organisationId } = useSignedInUser();
  return { identityId, organisationId };
}

/**
 * The review codes the caller may record on an open step, with the reason in their words. The
 * reason is required where the server says so, and stays written if the request fails.
 */
function DecisionPanel({
  projectId,
  submittal,
  step,
  isOpen,
  recorded,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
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
  const owner = useDraftOwner();
  const { storage } = useAuthPlatform();
  // What was entered before a sign-in, if this is the way back from one.
  const [kept] = useState(() => readDraft(storage, owner, step.stepId));
  const [outcome, setOutcome] = useState<SubmittalOutcome | undefined>(kept?.outcome);
  const [isAsking, setAsking] = useState(false);
  const [isFixing, setFixing] = useState(false);
  const [comment, setComment] = useState(kept?.comment ?? '');
  const [mark, setMark] = useState(kept?.mark ?? EMPTY_MARK);
  // The server's proposal skips weekends and the project's holidays.
  const [sendAgainBy, setSendAgainBy] = useState(
    () => kept?.resubmissionDueOn ?? submittal.proposedResubmissionOn ?? uaeDateIn(7),
  );
  const [dateProblem, setDateProblem] = useState<'sendAgainTooSoon' | 'sendAgainTooFar'>();
  const [problem, setProblem] = useState<'needed' | 'invalid'>();
  // What was last sent, kept so that a lost answer can be told from a colleague's decision.
  const [sent, setSent] = useState<StepDecisionBody>();
  const [isAnswered, setAnswered] = useState(false);
  const name = useId();
  const hintId = useId();
  const chosen = step.choices.find((choice) => choice.outcome === outcome);
  const isRequired = chosen?.commentRequired === true;
  // An approval with comments asks for the comments, the other answers for their reason.
  const asked = outcome === 'approved_with_comments' ? 'remarks' : 'reason';
  const isDated = asksResubmissionDate(step.stepKey, chosen?.outcome);
  // A proposal that has passed is the date the other review fixed, which stays.
  const offered = submittal.proposedResubmissionOn;
  const earliest = offered && offered < uaeDateIn(1) ? offered : uaeDateIn(1);
  const terms = isDated ? { resubmissionDueOn: sendAgainBy } : {};
  // Blank is no comment; anything else is kept in the one form the server stores.
  const written = comment.trim() === '' ? undefined : decisionCommentSchema.safeParse(comment);
  const isComplete = (): boolean => {
    if (isDated && sendAgainBy < earliest) setDateProblem('sendAgainTooSoon');
    else if (isDated && sendAgainBy > uaeDateIn(RESUBMISSION_LIMIT_DAYS))
      setDateProblem('sendAgainTooFar');
    else if (written === undefined && isRequired) setProblem('needed');
    else if (written && !written.success) setProblem('invalid');
    else return true;
    return false;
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
  const isRecorded = mine !== undefined && (isAnswered || (isOnRecord && !decision.isPending));
  const isSigned = step.signatureRequired;
  useEffect(() => {
    if (!isSigned) return;
    if (isRecorded || outcome === undefined) removeDraft(storage, step.stepId);
    else writeDraft(storage, step.stepId, { ...owner, outcome, comment, mark, ...terms });
  });
  if (isRecorded) {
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
            removeDraft(storage, step.stepId);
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
    <Card className="border-accent-line">
      {kept && (
        <p role="status" className="mb-3 text-sm font-medium">
          {t('submittals.sign.kept')}
        </p>
      )}
      <fieldset className="flex flex-col gap-2" disabled={isFixing}>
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
            isRequired ? `submittals.decision.${asked}` : 'submittals.decision.reasonOptional',
          )}
          required={isRequired}
          maxLength={DECISION_COMMENT_MAX_LENGTH}
          value={comment}
          disabled={isFixing}
          error={
            problem && t(`submittals.decision.problem.${problem === 'needed' ? asked : problem}`)
          }
          onChange={(event) => {
            setComment(event.target.value);
            setProblem(undefined);
          }}
        />
      )}
      {isDated && (
        <ResubmissionField
          value={sendAgainBy}
          earliest={earliest}
          problem={dateProblem}
          isDisabled={isFixing}
          onChange={(value) => {
            setSendAgainBy(value);
            setDateProblem(undefined);
          }}
        />
      )}
      {isSigned && chosen ? (
        <SigningStep
          projectId={projectId}
          submittal={submittal}
          step={step}
          outcome={chosen.outcome}
          labelOf={(fixed) => {
            const choice = step.choices.find((entry) => entry.outcome === fixed);
            return choice ? label(choice) : t(`submittals.outcome.${fixed}`);
          }}
          onBusy={setFixing}
          comment={written?.success ? written.data : undefined}
          resubmissionDueOn={isDated ? sendAgainBy : undefined}
          onCheck={isComplete}
          mark={mark}
          onMark={setMark}
          onSent={setSent}
          onRecorded={() => {
            setAnswered(true);
          }}
        />
      ) : (
        <Button
          className="mt-3 w-full"
          disabled={!chosen}
          aria-describedby={chosen ? undefined : hintId}
          onClick={() => {
            if (!isComplete()) return;
            void markup?.prepare();
            setAsking(true);
          }}
        >
          {t(isSigned ? 'submittals.sign.review' : 'submittals.decision.record')}
        </Button>
      )}
      {!chosen && (
        <p id={hintId} className="mt-2 text-sm text-text-muted">
          {t('submittals.decision.chooseFirst')}
        </p>
      )}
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
                  ...terms,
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
