import {
  createSignatureChallengeRoute,
  decideWorkflowStepRoute,
  type SignatureChallengeResponse,
} from '@pm/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { unexpectedAnswer } from '../../api/answers';
import { Button, PHONE_QUERY, useMediaQuery } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { clientFacts } from '../submittals/signing/client-facts';
import { EMPTY_MARK, hasMark, markToSend } from '../submittals/signing/mark';
import { MarkInput } from '../submittals/signing/mark-input';
import { readDraft, removeDraft, writeDraft } from '../submittals/signing/signing-draft';
import { CommandError, useCommand } from './commands';
import type { Outcome, Step } from './decision';
import { FormDialog } from './form-dialog';
import { ReasonDialog } from './reason-dialog';

type Signed = Extract<Outcome, 'approved' | 'revise_and_resubmit'>;

const INTENTS = { approved: 'approve_record', revise_and_resubmit: 'return_record' } as const;

/**
 * A step of the certificate that is signed: the server fixes what is signed, asking for a fresh
 * sign-in when it needs one; the person reads it, makes their mark and sends both at once.
 */
export function SignedDecision({
  projectId,
  toc,
  step,
}: {
  readonly projectId: string;
  readonly toc: { readonly id: string; readonly rowVersion: number };
  readonly step: Step;
}) {
  const { t, i18n } = useTranslation('handover');
  const isArabic = i18n.resolvedLanguage === 'ar';
  const isPhone = useMediaQuery(PHONE_QUERY);
  const prepare = useCommand(projectId);
  const decide = useCommand(projectId);
  const { identityId, organisationId } = useSignedInUser();
  // What was entered before the trip to the sign-in page is there again on the way back.
  const [kept] = useState(() =>
    readDraft(window.sessionStorage, { identityId, organisationId }, step.stepId),
  );
  const [chosen, setChosen] = useState<Signed | undefined>(() =>
    kept?.outcome === 'approved' || kept?.outcome === 'revise_and_resubmit'
      ? kept.outcome
      : undefined,
  );
  const [comment, setComment] = useState(kept?.comment ?? '');
  const [shown, setShown] = useState<SignatureChallengeResponse>();
  const [mark, setMark] = useState(kept?.mark ?? EMPTY_MARK);
  const [markMissing, setMarkMissing] = useState(false);
  // Raised by every close, so that an answer to what was cancelled shows under nothing.
  const round = useRef(0);
  const keep = (outcome: Signed, text: string, drawn = mark) => {
    writeDraft(window.sessionStorage, step.stepId, {
      identityId,
      organisationId,
      outcome,
      comment: text,
      mark: drawn,
    });
  };
  const close = () => {
    round.current += 1;
    removeDraft(window.sessionStorage, step.stepId);
    setComment('');
    setChosen(undefined);
    setShown(undefined);
    setMarkMissing(false);
    prepare.reset();
    decide.reset();
  };

  const ask = (outcome: Signed, text: string) => {
    setComment(text);
    keep(outcome, text);
    const asked = round.current;
    prepare.mutate(async (client) => {
      const { data, status } = await client.call(createSignatureChallengeRoute, {
        params: { projectId },
        body: {
          recordType: 'toc',
          recordId: toc.id,
          stepId: step.stepId,
          intentCode: INTENTS[outcome],
          outcome,
          ...(text === '' ? {} : { comment: text }),
        },
        ifMatch: toc.rowVersion,
        keepsInput: true,
      });
      if (!('challengeId' in data)) {
        throw unexpectedAnswer(createSignatureChallengeRoute.operationId, status);
      }
      if (asked === round.current) setShown(data);
      return data;
    });
  };

  const sign = async (given: SignatureChallengeResponse, outcome: Signed) => {
    if (!hasMark(mark)) {
      setMarkMissing(true);
      return;
    }
    const body = {
      outcome,
      ...(given.comment === null ? {} : { comment: given.comment }),
      signature: {
        challengeId: given.challengeId,
        localeShown: isArabic ? ('ar' as const) : ('en' as const),
        mark: await markToSend(mark),
        client: clientFacts(isPhone),
      },
    };
    decide.mutate(
      async (client, key) =>
        client.call(decideWorkflowStepRoute, {
          params: { projectId, stepId: step.stepId },
          body,
          ifMatch: step.rowVersion,
          idempotencyKey: key([step.stepId, step.rowVersion, given.challengeId]),
          keepsInput: true,
        }),
      { onSuccess: close },
    );
  };

  return (
    <div className="flex flex-wrap gap-2">
      {(['approved', 'revise_and_resubmit'] as const).map((outcome) => (
        <Button
          key={outcome}
          variant={outcome === 'approved' ? 'primary' : 'secondary'}
          onClick={() => {
            close();
            setChosen(outcome);
          }}
        >
          {t(`sign.${outcome}`)}
        </Button>
      ))}
      {chosen && !shown && (
        <ReasonDialog
          title={t(`sign.${chosen}`)}
          confirm={t('sign.check')}
          textLabel={t('comment')}
          textRequired={chosen !== 'approved'}
          initial={{ text: comment }}
          isSending={prepare.isPending}
          error={prepare.error}
          onClose={close}
          onSend={({ text }) => {
            ask(chosen, text);
          }}
        />
      )}
      {chosen && shown && (
        <FormDialog
          title={t('sign.title')}
          confirm={t('sign.confirm')}
          isSending={decide.isPending}
          error={null}
          onClose={close}
          onSubmit={() => void sign(shown, chosen)}
        >
          <p className="font-medium">
            <bdi dir="ltr">{shown.ref}</bdi> · {t(`sign.${chosen}`)}
          </p>
          <p>{isArabic ? shown.intent.textAr : shown.intent.textEn}</p>
          {shown.comment !== null && (
            <p>
              <bdi>{shown.comment}</bdi>
            </p>
          )}
          <p className="text-sm text-text-muted">
            <bdi>{(isArabic ? shown.signer.nameAr : null) ?? shown.signer.nameEn}</bdi>
          </p>
          <MarkInput
            mark={mark}
            error={markMissing ? t('sign.markNeeded') : undefined}
            onChange={(next) => {
              setMarkMissing(false);
              setMark(next);
              keep(chosen, comment, next);
            }}
          />
          <CommandError error={decide.error} />
        </FormDialog>
      )}
    </div>
  );
}
