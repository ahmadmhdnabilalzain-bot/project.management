import type { ChecklistAnswer, InspectionDetail, PutChecklistRequest } from '@pm/contracts';
import { useEffect, useId, useState, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextField } from '../../components/ui';

const CHOICES = ['yes', 'no', 'na'] as const;
type Item = InspectionDetail['checklist'][number];
interface Draft {
  readonly answer: ChecklistAnswer;
  readonly naReason: string;
  readonly comment: string;
}

const isSame = (one: Draft, other: Draft) =>
  one.answer === other.answer &&
  one.naReason.trim() === other.naReason.trim() &&
  one.comment.trim() === other.comment.trim();

/** Something typed, and the saved answer it was typed over. */
interface Typed {
  readonly draft: Draft;
  readonly over: Draft;
}

/** A comment typed on a question nobody answered cannot be saved alone. */
const lacksAnswer = (draft: Draft) => draft.answer === 'unanswered' && draft.comment.trim() !== '';

/**
 * The questions of an inspection. Whoever may answer now (the contractor on a draft, the inspector
 * once a time is agreed) edits their own column; everyone else reads both.
 */
export function ChecklistCard({
  record,
  isInspector,
  isBusy,
  onSave,
  onUnsavedChange,
  children,
}: {
  readonly record: InspectionDetail;
  readonly isInspector: boolean;
  readonly isBusy: boolean;
  /** Call `onSaved` once the server holds the items. */
  readonly onSave: (items: PutChecklistRequest['items'], onSaved: () => void) => void;
  /** Whether something is typed that no save holds yet. */
  readonly onUnsavedChange: (isUnsaved: boolean) => void;
  /** Why the last save was refused. */
  readonly children?: ReactNode;
}) {
  const { t, i18n } = useTranslation('quality');
  const group = useId();
  const canAnswer = record.actions.includes('answer');
  const saved = (item: Item): Draft => ({
    answer: isInspector ? item.inspectorAnswer : item.requesterAnswer,
    naReason: (isInspector ? item.inspectorNaReason : item.requesterNaReason) ?? '',
    comment: item.inspectorComment ?? '',
  });
  const [changes, setChanges] = useState<Readonly<Record<string, Typed>>>({});
  const [isTried, setTried] = useState(false);
  // Typed and not what the server holds: taking an entry back makes it saved again.
  const isUnsaved =
    canAnswer &&
    record.checklist.some((item) => {
      const typed = changes[item.itemKey];
      return typed !== undefined && !isSame(typed.draft, saved(item));
    });
  /** Somebody else saved this one since it was typed over, and saved something else. */
  const isOvertaken = (item: Item): boolean => {
    const typed = changes[item.itemKey];
    return (
      typed !== undefined && !isSame(typed.over, saved(item)) && !isSame(typed.draft, saved(item))
    );
  };
  const drop = (keys: ReadonlySet<string>) => {
    setChanges((now) => Object.fromEntries(Object.entries(now).filter(([key]) => !keys.has(key))));
  };
  useEffect(() => {
    onUnsavedChange(isUnsaved);
  }, [isUnsaved, onUnsavedChange]);
  // Before a result the inspector's answers are theirs alone: the others are not told "none".
  const showsInspector = record.result !== null;

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    const answered = record.checklist.flatMap((item) => {
      // Theirs is replaced only once the person says so.
      if (isOvertaken(item)) return [];
      const draft = changes[item.itemKey]?.draft ?? saved(item);
      if (draft.answer === 'unanswered') return [];
      return [{ item, draft }];
    });
    if (answered.length === 0) return;
    if (answered.some(({ draft }) => draft.answer === 'na' && draft.naReason.trim() === '')) return;
    const sent = new Set(answered.map(({ item }) => item.itemKey));
    onSave(
      answered.map(({ item, draft }) => ({
        itemKey: item.itemKey,
        answer: draft.answer,
        ...(draft.answer === 'na' ? { naReason: draft.naReason.trim() } : {}),
        ...(isInspector && draft.comment.trim() !== '' ? { comment: draft.comment.trim() } : {}),
      })),
      // What was not sent stays typed.
      () => {
        drop(sent);
      },
    );
  };

  const answerOf = (answer: ChecklistAnswer) => t(`inspection.answer.${answer}`);

  return (
    <Card title={t('inspection.checklist')}>
      <form onSubmit={save} noValidate>
        {/* Nothing is typed while a save runs: it would not be in what was sent. */}
        <fieldset disabled={isBusy} className="min-w-0">
          <ol className="flex flex-col">
            {record.checklist.map((item) => {
              const draft = changes[item.itemKey]?.draft ?? saved(item);
              const change = (next: Partial<Draft>) => {
                setChanges((now) => ({
                  ...now,
                  [item.itemKey]: {
                    draft: { ...draft, ...next },
                    over: now[item.itemKey]?.over ?? saved(item),
                  },
                }));
              };
              const keepMine = () => {
                setChanges((now) => ({ ...now, [item.itemKey]: { draft, over: saved(item) } }));
              };
              const question = i18n.resolvedLanguage === 'ar' ? item.textAr : item.textEn;
              return (
                <li key={item.itemKey} className="border-b border-divider py-3 last:border-b-0">
                  <fieldset>
                    <legend className="mb-1 font-medium">
                      {question}
                      {!item.mandatory && (
                        <span className="text-sm font-normal text-text-muted">
                          {' '}
                          {t('inspection.optional')}
                        </span>
                      )}
                    </legend>
                    {canAnswer ? (
                      <div className="flex flex-wrap gap-x-5">
                        {CHOICES.map((choice) => (
                          <label key={choice} className="flex min-h-11 items-center gap-2">
                            <input
                              type="radio"
                              className="size-5 accent-accent"
                              name={`${group}-${item.itemKey}`}
                              checked={draft.answer === choice}
                              onChange={() => {
                                change({ answer: choice });
                              }}
                            />
                            {answerOf(choice)}
                          </label>
                        ))}
                      </div>
                    ) : (
                      <dl className="flex flex-wrap gap-x-6 text-sm text-text-muted">
                        <div className="flex gap-1">
                          <dt>{t('inspection.contractorSays')}</dt>
                          <dd className="text-text">{answerOf(item.requesterAnswer)}</dd>
                        </div>
                        {showsInspector && (
                          <div className="flex gap-1">
                            <dt>{t('inspection.inspectorSays')}</dt>
                            <dd className="text-text">{answerOf(item.inspectorAnswer)}</dd>
                          </div>
                        )}
                      </dl>
                    )}
                  </fieldset>
                  {canAnswer && isOvertaken(item) && (
                    <Overtaken
                      theirs={saved(item)}
                      onKeep={keepMine}
                      onTake={() => {
                        drop(new Set([item.itemKey]));
                      }}
                    />
                  )}
                  {canAnswer && draft.answer === 'na' && (
                    <TextField
                      className="mt-2"
                      label={t('inspection.naReason')}
                      value={draft.naReason}
                      error={
                        isTried && draft.naReason.trim() === ''
                          ? t('inspection.required')
                          : undefined
                      }
                      onChange={(event) => {
                        change({ naReason: event.target.value });
                      }}
                    />
                  )}
                  {canAnswer && isInspector && (
                    <TextField
                      className="mt-2"
                      label={t('inspection.comment')}
                      value={draft.comment}
                      error={
                        isTried && lacksAnswer(draft) ? t('inspection.answerNeeded') : undefined
                      }
                      onChange={(event) => {
                        change({ comment: event.target.value });
                      }}
                    />
                  )}
                  {!canAnswer &&
                    (
                      [
                        ['contractorReason', item.requesterNaReason],
                        ['inspectorReason', item.inspectorNaReason],
                        ['inspectorComment', item.inspectorComment],
                      ] as const
                    ).map(
                      ([label, words]) =>
                        words && (
                          <p key={label} className="text-sm text-text-muted">
                            {t(`inspection.${label}`)} <bdi>{words}</bdi>
                          </p>
                        ),
                    )}
                </li>
              );
            })}
          </ol>
        </fieldset>
        {children}
        {canAnswer && (
          <Button type="submit" variant="secondary" disabled={isBusy} className="mt-2">
            {t('inspection.saveAnswers')}
          </Button>
        )}
      </form>
    </Card>
  );
}

/** What a colleague saved under something still typed, and which of the two to go on with. */
function Overtaken({
  theirs,
  onKeep,
  onTake,
}: {
  readonly theirs: Draft;
  readonly onKeep: () => void;
  readonly onTake: () => void;
}) {
  const { t } = useTranslation('quality');
  const words = [theirs.naReason, theirs.comment].filter((one) => one !== '');
  return (
    <div role="alert" className="mt-2 flex flex-col gap-2">
      <p className="font-medium text-attention">
        {t('inspection.overtaken', { answer: t(`inspection.answer.${theirs.answer}`) })}
        {words.map((one) => (
          <bdi key={one} className="block font-normal">
            {one}
          </bdi>
        ))}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onKeep}>
          {t('inspection.keepMine')}
        </Button>
        <Button variant="secondary" onClick={onTake}>
          {t('inspection.useTheirs')}
        </Button>
      </div>
    </div>
  );
}
