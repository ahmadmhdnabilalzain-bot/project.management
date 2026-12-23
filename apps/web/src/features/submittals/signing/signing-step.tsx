import type {
  SignatureChallengeRequest,
  SignatureChallengeResponse,
  StepDecisionBody,
  SubmittalDetail,
  SubmittalOutcome,
  SubmittalReviewStep,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, PHONE_QUERY, useMediaQuery } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { useSigningChallenge, useStepDecision } from '../submittal-queries';
import { clientFacts } from './client-facts';
import { hasMark, markToSend, type MarkDraft } from './mark';
import { SigningDialog } from './signing-dialog';
import { refusalOf, SigningError } from './signing-error';

const INTENTS = {
  approved: 'approve_record',
  approved_with_comments: 'approve_record',
  revise_and_resubmit: 'reject_record',
  rejected: 'reject_record',
} as const satisfies Record<SubmittalOutcome, SignatureChallengeRequest['intentCode']>;

export interface SigningStepProps {
  readonly projectId: string;
  readonly submittal: Pick<SubmittalDetail, 'id' | 'rowVersion'>;
  readonly step: SubmittalReviewStep;
  readonly outcome: SubmittalOutcome;
  readonly outcomeLabel: string;
  /** In the form the server stores, or undefined when none was written. */
  readonly comment: string | undefined;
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
  const [shown, setShown] = useState<SignatureChallengeResponse>();
  // One body for one request to sign, so that asking again after a lost answer sends the same.
  const [prepared, setPrepared] = useState<{ readonly of: string; body: StepDecisionBody }>();
  const [isMarkMissing, setMarkMissing] = useState(false);

  const ask = () => {
    if (!props.onCheck()) return;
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
        },
      },
      { onSuccess: setShown },
    );
  };
  const close = () => {
    setShown(undefined);
    setMarkMissing(false);
    decision.reset();
  };

  const sign = async (given: SignatureChallengeResponse) => {
    if (!hasMark(mark)) {
      setMarkMissing(true);
      return;
    }
    const of = JSON.stringify([given.challengeId, mark]);
    let body = prepared?.of === of ? prepared.body : undefined;
    if (body === undefined) {
      body = {
        outcome,
        ...(given.comment === null ? {} : { comment: given.comment }),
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
      { onSuccess: props.onRecorded },
    );
  };

  // These are answered by asking for a new request to sign, not by sending the same one again.
  const isSpent = refusalOf(decision.error) === 'expired';

  return (
    <>
      <Button className="mt-3 w-full" isLoading={challenge.isPending} onClick={ask}>
        {t('submittals.sign.review')}
      </Button>
      {challenge.error && (
        <div className="mt-3">
          <SigningError error={challenge.error} />
        </div>
      )}
      {shown && (
        <SigningDialog
          shown={shown}
          outcomeLabel={props.outcomeLabel}
          mark={mark}
          markError={isMarkMissing ? t('submittals.sign.markNeeded') : undefined}
          onMark={(next) => {
            setMarkMissing(false);
            props.onMark(next);
          }}
          isSending={decision.isPending}
          error={decision.error}
          onClose={close}
          onSign={
            isSpent
              ? undefined
              : () => {
                  void sign(shown);
                }
          }
          onAskAgain={ask}
        />
      )}
    </>
  );
}
