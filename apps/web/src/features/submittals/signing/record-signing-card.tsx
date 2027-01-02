/**
 * Deciding with a signature on a record that has one decision step, such as a variation or a
 * deviation. The server fixes what is signed, asking for a fresh sign-in when it needs one; the
 * person reads it, makes their mark, and decision and signature go at once.
 */
import {
  decisionCommentSchema,
  type SignatureChallengeRequest,
  type SignatureChallengeResponse,
  type StepDecisionBody,
} from '@pm/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, PHONE_QUERY, TextArea, useMediaQuery } from '../../../components/ui';
import { useAuthPlatform } from '../../auth/platform';
import { useSignedInUser } from '../../auth/session-context';
import { useSigningChallenge } from '../submittal-queries';
import { clientFacts } from './client-facts';
import { EMPTY_MARK, hasMark, markToSend } from './mark';
import { SigningDialog } from './signing-dialog';
import { readRecordDraft, removeDraft, writeDraft, type RECORD_OUTCOMES } from './signing-draft';
import { refusalOf, SigningError } from './signing-error';

type Outcome = (typeof RECORD_OUTCOMES)[number];

const INTENTS = {
  approved: 'approve_record',
  revise_and_resubmit: 'return_record',
  rejected: 'reject_record',
} as const satisfies Record<Outcome, SignatureChallengeRequest['intentCode']>;

export interface SigningChoice {
  readonly outcome: Outcome;
  readonly label: string;
  readonly variant: 'primary' | 'secondary' | 'danger';
  readonly needsComment: boolean;
}

interface Step {
  readonly stepId: string;
  readonly rowVersion: number;
}

export interface RecordSigningCardProps<OpenStep extends Step> {
  readonly projectId: string;
  readonly recordType: 'variation' | 'deviation';
  readonly record: { readonly id: string; readonly rowVersion: number };
  readonly step: OpenStep;
  readonly choices: readonly SigningChoice[];
  /** Records the decision, and reads the record again. */
  readonly decide: {
    readonly mutateAsync: (sent: { step: OpenStep; body: StepDecisionBody }) => Promise<void>;
    readonly reset: () => void;
    readonly isPending: boolean;
    readonly error: unknown;
  };
  readonly words: {
    readonly title: string;
    readonly hint: string;
    readonly comment: string;
    readonly commentHint: string;
    readonly commentNeeded: string;
  };
}

export function RecordSigningCard<OpenStep extends Step>(props: RecordSigningCardProps<OpenStep>) {
  const { projectId, recordType, record, step, choices, decide, words } = props;
  const { t, i18n } = useTranslation('document-control');
  const { identityId, organisationId } = useSignedInUser();
  const { storage } = useAuthPlatform();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const challenge = useSigningChallenge(projectId);
  // What was entered before a sign-in, if this is the way back from one.
  const [kept] = useState(() =>
    readRecordDraft(storage, { identityId, organisationId }, step.stepId),
  );
  const [outcome, setOutcome] = useState(kept?.outcome);
  const [comment, setComment] = useState(kept?.comment ?? '');
  const [mark, setMark] = useState(kept?.mark ?? EMPTY_MARK);
  const [shown, setShown] = useState<SignatureChallengeResponse>();
  // One body for one request to sign, so that asking again after a lost answer sends the same.
  const [prepared, setPrepared] = useState<{ readonly of: string; body: StepDecisionBody }>();
  const [isCommentMissing, setCommentMissing] = useState(false);
  const [isMarkMissing, setMarkMissing] = useState(false);
  const [isRecorded, setRecorded] = useState(false);

  useEffect(() => {
    if (isRecorded) removeDraft(storage, step.stepId);
    else if (outcome !== undefined) {
      writeDraft(storage, step.stepId, { identityId, organisationId, outcome, comment, mark });
    }
  });

  const ask = (chosen: SigningChoice) => {
    const parsed = comment.trim() === '' ? undefined : decisionCommentSchema.safeParse(comment);
    if ((chosen.needsComment && parsed === undefined) || parsed?.success === false) {
      setCommentMissing(true);
      return;
    }
    setOutcome(chosen.outcome);
    decide.reset();
    setPrepared(undefined);
    challenge.mutate(
      {
        rowVersion: record.rowVersion,
        body: {
          recordType,
          recordId: record.id,
          stepId: step.stepId,
          intentCode: INTENTS[chosen.outcome],
          outcome: chosen.outcome,
          ...(parsed === undefined ? {} : { comment: parsed.data }),
        },
      },
      { onSuccess: setShown },
    );
  };

  // What is signed is what the server fixed, whatever the screen holds by now.
  const fixed = shown && choices.find((choice) => choice.outcome === shown.outcome);
  const close = () => {
    setShown(undefined);
    setMarkMissing(false);
    decide.reset();
  };

  const sign = async (given: SignatureChallengeResponse, choice: SigningChoice) => {
    if (!hasMark(mark)) {
      setMarkMissing(true);
      return;
    }
    const of = JSON.stringify([given.challengeId, mark]);
    const body: StepDecisionBody =
      prepared?.of === of
        ? prepared.body
        : {
            outcome: choice.outcome,
            ...(given.comment === null ? {} : { comment: given.comment }),
            signature: {
              challengeId: given.challengeId,
              localeShown: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
              mark: await markToSend(mark),
              client: clientFacts(isPhone),
            },
          };
    setPrepared({ of, body });
    // A refusal stays in `decide.error`, which the dialog shows.
    await decide.mutateAsync({ step, body }).then(
      () => {
        removeDraft(storage, step.stepId);
        setRecorded(true);
        setShown(undefined);
      },
      () => undefined,
    );
  };

  // These are answered by asking for a new request to sign, not by sending the same one again.
  const isSpent = refusalOf(decide.error) === 'expired';

  return (
    <Card title={words.title}>
      <div className="flex flex-col gap-3">
        <p>{words.hint}</p>
        {kept && (
          <p role="status" className="text-sm font-medium">
            {t('submittals.sign.kept')}
          </p>
        )}
        <TextArea
          label={words.comment}
          hint={words.commentHint}
          rows={3}
          maxLength={4000}
          value={comment}
          readOnly={challenge.isPending}
          error={isCommentMissing && comment.trim() === '' ? words.commentNeeded : undefined}
          onChange={(event) => {
            setComment(event.target.value);
          }}
        />
        <div className="flex flex-wrap gap-2">
          {choices.map((choice) => (
            <Button
              key={choice.outcome}
              variant={choice.variant}
              isLoading={challenge.isPending && outcome === choice.outcome}
              disabled={challenge.isPending}
              onClick={() => {
                ask(choice);
              }}
            >
              {choice.label}
            </Button>
          ))}
        </div>
        {challenge.error && <SigningError error={challenge.error} />}
      </div>
      {shown && fixed && (
        <SigningDialog
          shown={shown}
          outcomeLabel={fixed.label}
          mark={mark}
          markError={isMarkMissing ? t('submittals.sign.markNeeded') : undefined}
          onMark={(next) => {
            setMarkMissing(false);
            setMark(next);
          }}
          isSending={decide.isPending}
          isHeld={false}
          error={decide.error}
          onClose={close}
          onSign={
            isSpent
              ? undefined
              : () => {
                  void sign(shown, fixed);
                }
          }
          onAskAgain={() => {
            ask(fixed);
          }}
        />
      )}
    </Card>
  );
}
