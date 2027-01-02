import {
  SUBMITTAL_OUTCOMES,
  type SignatureChallengeRequest,
  type SignatureChallengeResponse,
  type StepDecisionBody,
  type SubmittalDetail,
  type SubmittalOutcome,
  type SubmittalReviewStep,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, PHONE_QUERY, useMediaQuery } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { useMarkup } from '../markup/provider';
import { useSigningChallenge, useStepDecision } from '../submittal-queries';
import { clientFacts } from './client-facts';
import { hasMark, markToSend, type MarkDraft } from './mark';
import { SigningDialog } from './signing-dialog';
import { isDraftsChanged, refusalOf, SigningError } from './signing-error';

const INTENTS = {
  approved: 'approve_record',
  approved_with_comments: 'approve_record',
  revise_and_resubmit: 'return_record',
  rejected: 'reject_record',
} as const satisfies Record<SubmittalOutcome, SignatureChallengeRequest['intentCode']>;

export interface SigningStepProps {
  readonly projectId: string;
  readonly submittal: Pick<SubmittalDetail, 'id' | 'kind' | 'rowVersion'>;
  readonly step: SubmittalReviewStep;
  readonly outcome: SubmittalOutcome;
  /** The words of an outcome, for the one the server fixed. */
  readonly labelOf: (outcome: SubmittalOutcome) => string;
  /** While the server is fixing what is signed, the choice and the reason must not change. */
  readonly onBusy: (isBusy: boolean) => void;
  /** In the form the server stores, or undefined when none was written. */
  readonly comment: string | undefined;
  /** The day by which it comes again, when the answer sends it back. */
  readonly resubmissionDueOn: string | undefined;
  /** False while the decision is incomplete: the panel says why. */
  readonly onCheck: () => boolean;
  readonly mark: MarkDraft;
  readonly onMark: (mark: MarkDraft) => void;
  readonly onSent: (body: StepDecisionBody) => void;
  readonly onRecorded: () => void;
}

/**
 * Deciding with a signature: the server fixes what is signed, asking for a fresh sign-in when it
 * needs one, then the person reads it, makes their mark and sends decision and signature at once.
 */
export function SigningStep(props: SigningStepProps) {
  const { projectId, submittal, step, outcome, comment, mark } = props;
  const { t, i18n } = useTranslation('document-control');
  const user = useSignedInUser();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const challenge = useSigningChallenge(projectId);
  const decision = useStepDecision(user, projectId);
  // A decision seals what the server has: the marks go there first, before any new sign-in.
  const markup = useMarkup();
  const [isWaiting, setWaiting] = useState(false);
  const [shown, setShown] = useState<SignatureChallengeResponse>();
  // One body for one request to sign, so that asking again after a lost answer sends the same.
  const [prepared, setPrepared] = useState<{ readonly of: string; body: StepDecisionBody }>();
  const [isMarkMissing, setMarkMissing] = useState(false);

  const ask = async () => {
    if (!props.onCheck()) return;
    setWaiting(false);
    props.onBusy(true);
    if (markup && !(await markup.prepare())) {
      setWaiting(true);
      props.onBusy(false);
      return;
    }
    decision.reset();
    setPrepared(undefined);
    challenge.mutate(
      {
        rowVersion: submittal.rowVersion,
        body: {
          recordType: 'submittal',
          recordId: submittal.id,
          stepId: step.stepId,
          intentCode: INTENTS[outcome],
          outcome,
          ...(comment === undefined ? {} : { comment }),
          ...(props.resubmissionDueOn === undefined
            ? {}
            : { resubmissionDueOn: props.resubmissionDueOn }),
        },
      },
      {
        onSuccess: setShown,
        onSettled: () => {
          props.onBusy(false);
        },
      },
    );
  };
  const close = () => {
    setShown(undefined);
    setMarkMissing(false);
    decision.reset();
  };

  // What is signed is what the server fixed, whatever the screen holds by now.
  const fixed = shown && SUBMITTAL_OUTCOMES.find((known) => known === shown.outcome);

  const sign = async (given: SignatureChallengeResponse, decided: SubmittalOutcome) => {
    if (!hasMark(mark)) {
      setMarkMissing(true);
      return;
    }
    const drafts = markup?.stepDrafts;
    const of = JSON.stringify([given.challengeId, mark, drafts?.digest]);
    let body = prepared?.of === of ? prepared.body : undefined;
    if (body === undefined) {
      body = {
        outcome: decided,
        ...(given.comment === null ? {} : { comment: given.comment }),
        ...(given.resubmissionDueOn === null ? {} : { resubmissionDueOn: given.resubmissionDueOn }),
        ...(drafts ? { reviewDrafts: drafts } : {}),
        signature: {
          challengeId: given.challengeId,
          localeShown: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
          mark: await markToSend(mark),
          client: clientFacts(isPhone),
        },
      };
      setPrepared({ of, body });
    }
    props.onSent(body);
    decision.mutate(
      { stepId: step.stepId, rowVersion: step.rowVersion, body },
      {
        onSuccess: props.onRecorded,
        // The drafts changed since they were shown: show them again before anything is signed.
        onError: (error) => {
          if (isDraftsChanged(error)) void markup?.prepare();
        },
      },
    );
  };

  // These are answered by asking for a new request to sign, not by sending the same one again.
  const isSpent = refusalOf(decision.error) === 'expired';

  return (
    <>
      <Button
        className="mt-3 w-full"
        isLoading={challenge.isPending || markup?.isPreparing === true}
        onClick={() => void ask()}
      >
        {t('submittals.sign.review')}
      </Button>
      {isWaiting && (
        <p role="alert" className="mt-3 font-medium text-attention">
          {t('markup.goingOut.unsaved')}
        </p>
      )}
      {challenge.error && (
        <div className="mt-3">
          <SigningError error={challenge.error} />
        </div>
      )}
      {shown && fixed && (
        <SigningDialog
          shown={shown}
          kind={submittal.kind}
          outcomeLabel={props.labelOf(fixed)}
          mark={mark}
          markError={isMarkMissing ? t('submittals.sign.markNeeded') : undefined}
          onMark={(next) => {
            setMarkMissing(false);
            props.onMark(next);
          }}
          isSending={decision.isPending}
          error={decision.error}
          onClose={close}
          isHeld={markup?.isUnsaved === true || markup?.isPreparing === true}
          onSign={
            isSpent
              ? undefined
              : () => {
                  void sign(shown, fixed);
                }
          }
          onAskAgain={() => void ask()}
        />
      )}
    </>
  );
}
