import {
  COMMENT_REQUIRED_OUTCOMES,
  type InspectionDetail,
  type InspectionOutcome,
  type PutCommentActionsRequest,
  type StepDecisionBody,
} from '@pm/contracts';
import { useState, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Select, TextArea, TextField } from '../../components/ui';

interface Follow {
  readonly key: number;
  readonly text: string;
  readonly dueOn: string;
}

/** The inspector's result, with what has to be done about it. */
export function ResultForm({
  step,
  isBusy,
  hasUnsavedAnswers,
  onSave,
  children,
}: {
  readonly step: NonNullable<InspectionDetail['openStep']>;
  readonly isBusy: boolean;
  /** A result does not save the checklist, so it waits until the answers are saved. */
  readonly hasUnsavedAnswers: boolean;
  readonly children?: ReactNode;
  readonly onSave: (body: StepDecisionBody, actions: PutCommentActionsRequest['actions']) => void;
}) {
  const { t, i18n } = useTranslation('quality');
  const [outcome, setOutcome] = useState<InspectionOutcome>();
  const [comment, setComment] = useState('');
  const [actions, setActions] = useState<readonly Follow[]>([{ key: 0, text: '', dueOn: '' }]);
  const [isTried, setTried] = useState(false);
  const needsWords = outcome !== undefined && COMMENT_REQUIRED_OUTCOMES.includes(outcome);
  const needsActions = outcome === 'approved_with_comments';
  // A wholly empty row is left out; a half-filled one holds the result back, so nothing is dropped.
  const rows = actions.filter((one) => one.text.trim() !== '' || one.dueOn !== '');
  const isHalf = (one: Follow) => (one.text.trim() === '') !== (one.dueOn === '');

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (outcome === undefined || (needsWords && comment.trim() === '')) return;
    if (needsActions && (rows.length === 0 || rows.some(isHalf))) return;
    if (hasUnsavedAnswers) return;
    const lang = i18n.resolvedLanguage === 'ar' ? 'ar' : 'en';
    onSave(
      { outcome, ...(comment.trim() === '' ? {} : { comment: comment.trim() }) },
      needsActions ? rows.map(({ text, dueOn }) => ({ text: text.trim(), dueOn, lang })) : [],
    );
  };

  const change = (key: number, next: Partial<Follow>) => {
    setActions((now) => now.map((one) => (one.key === key ? { ...one, ...next } : one)));
  };

  return (
    <Card title={t('inspection.recordResult')}>
      <form onSubmit={save} className="flex flex-col gap-3" noValidate>
        <Select
          label={t('inspection.result')}
          value={outcome ?? ''}
          placeholder={t('inspection.choose')}
          error={isTried && outcome === undefined ? t('inspection.required') : undefined}
          options={step.outcomes.map((value) => ({
            value,
            label: t(`inspection.outcome.${value}`),
          }))}
          onChange={(event) => {
            setOutcome(step.outcomes.find((value) => value === event.target.value));
          }}
        />
        <TextArea
          label={t('inspection.comment')}
          value={comment}
          error={
            isTried && needsWords && comment.trim() === '' ? t('inspection.required') : undefined
          }
          onChange={(event) => {
            setComment(event.target.value);
          }}
        />
        {needsActions && (
          <fieldset className="flex flex-col gap-3">
            <legend className="font-medium">{t('inspection.actionsToDo')}</legend>
            {actions.map((one, index) => (
              <div key={one.key} className="grid gap-2 sm:grid-cols-[1fr_11rem]">
                <TextField
                  label={t('inspection.actionText', { number: index + 1 })}
                  value={one.text}
                  error={
                    isTried && isHalf(one) && one.text.trim() === ''
                      ? t('inspection.required')
                      : isTried && rows.length === 0
                        ? t('inspection.actionNeeded')
                        : undefined
                  }
                  onChange={(event) => {
                    change(one.key, { text: event.target.value });
                  }}
                />
                <TextField
                  label={t('inspection.dueOn')}
                  type="date"
                  value={one.dueOn}
                  error={
                    isTried && isHalf(one) && one.dueOn === ''
                      ? t('inspection.required')
                      : undefined
                  }
                  onChange={(event) => {
                    change(one.key, { dueOn: event.target.value });
                  }}
                />
              </div>
            ))}
            <Button
              variant="secondary"
              className="self-start"
              onClick={() => {
                setActions((now) => [...now, { key: now.length, text: '', dueOn: '' }]);
              }}
            >
              {t('inspection.addAction')}
            </Button>
          </fieldset>
        )}
        {isTried && hasUnsavedAnswers && (
          <p role="alert" className="font-medium text-attention">
            {t('inspection.saveAnswersFirst')}
          </p>
        )}
        {children}
        <Button type="submit" disabled={isBusy} className="self-start">
          {t('inspection.saveResult')}
        </Button>
      </form>
    </Card>
  );
}
