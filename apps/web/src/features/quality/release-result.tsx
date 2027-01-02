/**
 * The result of an inspection on a hold point, which releases the point and so is signed: the
 * inspector writes it in the usual form, reads what the server fixed, makes their mark and sends
 * decision and signature at once.
 */
import type {
  InspectionDetail,
  InspectionOutcome,
  PutCommentActionsRequest,
  SignatureChallengeRequest,
  SignatureChallengeResponse,
  StepDecisionBody,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PHONE_QUERY, useMediaQuery } from '../../components/ui';
import { useAuthPlatform } from '../auth/platform';
import { useSignedInUser } from '../auth/session-context';
import { clientFacts } from '../submittals/signing/client-facts';
import { EMPTY_MARK, hasMark, markToSend } from '../submittals/signing/mark';
import { SigningDialog } from '../submittals/signing/signing-dialog';
import { refusalOf, SigningError } from '../submittals/signing/signing-error';
import { readReleaseDraft, removeReleaseDraft, writeReleaseDraft } from './release-draft';
import { useReleaseRequest, useSignedDecision } from './release-queries';
import { ResultForm } from './result-form';

const INTENTS = {
  approved: 'approve_record',
  approved_with_comments: 'approve_record',
  revise_and_resubmit: 'return_record',
  rejected: 'reject_record',
} as const satisfies Record<InspectionOutcome, SignatureChallengeRequest['intentCode']>;

export function ReleaseResult({
  record,
  step,
  projectId,
  hasUnsavedAnswers,
}: {
  readonly record: InspectionDetail;
  readonly step: NonNullable<InspectionDetail['openStep']>;
  readonly projectId: string;
  readonly hasUnsavedAnswers: boolean;
}) {
  const { t, i18n } = useTranslation(['quality', 'document-control']);
  const user = useSignedInUser();
  const { storage } = useAuthPlatform();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const owner = { identityId: user.identityId, organisationId: user.organisationId };
  const [kept] = useState(() => readReleaseDraft(storage, owner, step.stepId));
  const request = useReleaseRequest(user, projectId);
  const decision = useSignedDecision(user, projectId);
  const [shown, setShown] = useState<SignatureChallengeResponse>();
  const [mark, setMark] = useState(EMPTY_MARK);
  const [isMarkMissing, setMarkMissing] = useState(false);

  const ask = (body: StepDecisionBody, actions: PutCommentActionsRequest['actions']) => {
    const outcome = body.outcome as InspectionOutcome;
    writeReleaseDraft(storage, step.stepId, {
      ...owner,
      outcome,
      comment: body.comment ?? '',
      actions: actions.map(({ text, dueOn }) => ({ text, dueOn })),
    });
    decision.reset();
    setShown(undefined);
    request.mutate(
      { record, body, actions, intentCode: INTENTS[outcome] },
      { onSuccess: setShown },
    );
  };

  // What is signed is what the server fixed, whatever the form holds by now.
  const fixed = shown && step.outcomes.find((known) => known === shown.outcome);

  const sign = async (given: SignatureChallengeResponse, outcome: InspectionOutcome) => {
    if (!hasMark(mark)) {
      setMarkMissing(true);
      return;
    }
    const body: StepDecisionBody = {
      outcome,
      ...(given.comment === null ? {} : { comment: given.comment }),
      signature: {
        challengeId: given.challengeId,
        localeShown: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
        mark: await markToSend(mark),
        client: clientFacts(isPhone),
      },
    };
    decision.mutate(
      { step, body },
      {
        onSuccess: () => {
          removeReleaseDraft(storage, step.stepId);
          setShown(undefined);
        },
      },
    );
  };

  const close = () => {
    setShown(undefined);
    setMarkMissing(false);
    decision.reset();
  };
  // A spent request is answered by asking for a new one, not by sending the same one again.
  const isSpent = refusalOf(decision.error) === 'expired';
  const again = () => {
    close();
    const draft = readReleaseDraft(storage, owner, step.stepId);
    if (draft === null) return;
    const lang = i18n.resolvedLanguage === 'ar' ? 'ar' : 'en';
    ask(
      { outcome: draft.outcome, ...(draft.comment === '' ? {} : { comment: draft.comment }) },
      draft.actions.map((action) => ({ ...action, lang })),
    );
  };

  return (
    <ResultForm
      step={step}
      {...(kept === null ? {} : { initial: kept })}
      submitLabel={t('document-control:submittals.sign.review')}
      isBusy={request.isPending}
      hasUnsavedAnswers={hasUnsavedAnswers}
      onSave={ask}
    >
      <p className="text-sm text-text-muted">{t('inspection.releaseNote')}</p>
      {request.error && <SigningError error={request.error} />}
      {shown && fixed && (
        <SigningDialog
          shown={shown}
          outcomeLabel={t(`inspection.outcome.${fixed}`)}
          mark={mark}
          markError={isMarkMissing ? t('document-control:submittals.sign.markNeeded') : undefined}
          onMark={(next) => {
            setMarkMissing(false);
            setMark(next);
          }}
          isSending={decision.isPending}
          isHeld={false}
          error={decision.error}
          onClose={close}
          onSign={
            isSpent
              ? undefined
              : () => {
                  void sign(shown, fixed);
                }
          }
          onAskAgain={again}
        />
      )}
    </ResultForm>
  );
}
