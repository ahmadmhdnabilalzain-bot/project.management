import {
  CLARIFICATION_TEXT_MAX_LENGTH,
  clarificationTextSchema,
  type SubmittalDetail,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Dialog, TextArea } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useAnswerClarification, useAskClarification } from './submittal-queries';

type DetailStep = SubmittalDetail['reviewSteps'][number];

interface CardProps {
  readonly projectId: string;
  readonly submittalId: string;
  readonly step: DetailStep;
}

/** A question of a reviewer and its answer, on each step that has one or may have one. */
export function Clarifications({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const shown = submittal.reviewSteps.filter(
    (step) => step.mayAsk || step.mayAnswer || step.clarifications.length > 0,
  );
  return shown.map((step) => (
    <ClarificationCard
      key={step.stepId}
      projectId={projectId}
      submittalId={submittal.id}
      step={step}
    />
  ));
}

function ClarificationCard({ projectId, submittalId, step }: CardProps) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const date = (iso: string) => format.date(new Date(iso));
  const [isAsking, setAsking] = useState(false);

  return (
    <Card title={t('submittals.question.title')}>
      <div className="flex flex-col gap-3">
        {step.clarifications.map((entry) => (
          <div key={entry.askedAt} className="flex flex-col gap-2">
            <Words
              by={t('submittals.question.asked', {
                name: step.organisationName,
                date: date(entry.askedAt),
              })}
              text={entry.question}
            />
            {entry.answer !== null && entry.answeredAt !== null && (
              <Words
                by={t('submittals.question.answered', { date: date(entry.answeredAt) })}
                text={entry.answer}
              />
            )}
          </div>
        ))}
        {step.mayAnswer ? (
          <AnswerForm projectId={projectId} submittalId={submittalId} step={step} />
        ) : (
          step.awaitingSince !== null && (
            <p className="text-sm text-text-muted">{t('submittals.question.waiting')}</p>
          )
        )}
        {step.mayAsk && (
          <>
            <p className="text-sm text-text-muted">{t('submittals.question.explain')}</p>
            <Button
              variant="secondary"
              className="self-start"
              onClick={() => {
                setAsking(true);
              }}
            >
              {t('submittals.question.ask')}
            </Button>
          </>
        )}
      </div>
      {isAsking && (
        <AskDialog
          projectId={projectId}
          step={step}
          onClose={() => {
            setAsking(false);
          }}
        />
      )}
    </Card>
  );
}

/** One side's words, as written. */
function Words({ by, text }: { readonly by: string; readonly text: string }) {
  return (
    <div className="flex flex-col gap-1 border-s-4 border-divider-strong ps-3">
      <p className="text-sm font-medium">{by}</p>
      <p dir="auto" className="whitespace-pre-wrap break-words">
        {text}
      </p>
    </div>
  );
}

/** What was typed, whether it may be sent, and which words say why not. */
function useWritten() {
  const [text, setText] = useState('');
  const [isTried, setTried] = useState(false);
  const parsed = clarificationTextSchema.safeParse(text);
  const problem = text.trim() === '' ? ('needed' as const) : ('invalid' as const);
  return {
    text,
    setText,
    problem: isTried && !parsed.success ? problem : undefined,
    /** The text as it is stored, or nothing while it cannot be sent. */
    take: () => {
      setTried(true);
      return parsed.success ? parsed.data : undefined;
    },
  };
}

function AnswerForm({ projectId, submittalId, step }: CardProps) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const answer = useAnswerClarification(user, projectId, submittalId);
  const written = useWritten();

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    const words = written.take();
    if (words !== undefined) answer.mutate({ stepId: step.stepId, answer: words });
  };

  return (
    <form noValidate onSubmit={send} className="flex flex-col gap-3">
      <TextArea
        label={t('submittals.question.yourAnswer')}
        hint={t('submittals.question.noPrices')}
        required
        maxLength={CLARIFICATION_TEXT_MAX_LENGTH}
        value={written.text}
        error={written.problem && t(`submittals.question.answerProblem.${written.problem}`)}
        onChange={(event) => {
          written.setText(event.target.value);
        }}
      />
      {answer.error && <CommandError error={answer.error} />}
      <Button type="submit" className="self-start" isLoading={answer.isPending}>
        {t('submittals.question.sendAnswer')}
      </Button>
    </form>
  );
}

function AskDialog({
  projectId,
  step,
  onClose,
}: {
  readonly projectId: string;
  readonly step: DetailStep;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const ask = useAskClarification(user, projectId);
  const written = useWritten();
  const form = useId();

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    const question = written.take();
    if (question === undefined) return;
    ask.mutate(
      { stepId: step.stepId, rowVersion: step.rowVersion, question },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t('submittals.question.ask')}
      description={t('submittals.question.explain')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={ask.isPending}>
            {t('submittals.question.send')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        <TextArea
          label={t('submittals.question.yourQuestion')}
          hint={t('submittals.question.noPrices')}
          required
          maxLength={CLARIFICATION_TEXT_MAX_LENGTH}
          value={written.text}
          error={written.problem && t(`submittals.question.questionProblem.${written.problem}`)}
          onChange={(event) => {
            written.setText(event.target.value);
          }}
        />
        {ask.error && <CommandError error={ask.error} />}
      </form>
    </Dialog>
  );
}
