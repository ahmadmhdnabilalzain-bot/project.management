import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Heading } from '../../components/ui';
import { useDrawingText } from '../document-control/drawing-text';
import type { DraftField } from './draft-form';
import type { Choice, FieldChange } from './draft-merge';

export type Choices = Readonly<Partial<Record<DraftField, Choice>>>;

/**
 * Shown when the draft moved on while the form was open. Nothing is sent until the person has
 * seen what changed and, where both changed a field, has said whose value stands.
 */
export function DraftConflict({
  changes,
  canContinue,
  onContinue,
  onDiscard,
}: {
  readonly changes: readonly FieldChange[];
  /** False once the record is no longer a draft of this person's company. */
  readonly canContinue: boolean;
  readonly onContinue: (choices: Choices) => void;
  readonly onDiscard: () => void;
}) {
  const { t } = useTranslation('document-control');
  const { discipline } = useDrawingText();
  const [choices, setChoices] = useState<Choices>({});
  const name = useId();
  const shown = (field: DraftField, value: string) => {
    if (value === '') return t('submittals.conflict.empty');
    if (field === 'disciplineCode') return discipline(value);
    if (field === 'wbsNodeId') return t('submittals.conflict.otherPackage');
    if (field === 'locationNodeId') return t('submittals.conflict.otherLocation');
    if (field === 'subcontractorOrganisationId') {
      return t('submittals.conflict.otherSubcontractor');
    }
    return value;
  };
  const isUndecided = changes.some((change) => change.isClash && !choices[change.field]);

  return (
    <section
      aria-label={t('submittals.conflict.title')}
      className="flex flex-col gap-3 rounded-card border border-attention-line bg-attention-tint p-3"
    >
      <div role="alert">
        <Heading level={3} className="text-base font-medium">
          {t('submittals.conflict.title')}
        </Heading>
        <p className="text-sm">
          {t(canContinue ? 'submittals.conflict.intro' : 'submittals.conflict.closed')}
        </p>
      </div>
      {canContinue &&
        changes.map((change) =>
          change.isClash ? (
            <fieldset key={change.field} className="flex flex-col">
              <legend className="font-medium">{t(`submittals.field.${change.field}`)}</legend>
              {(['theirs', 'mine'] as const).map((choice) => (
                <label key={choice} className="flex min-h-11 items-center gap-2">
                  <input
                    type="radio"
                    name={`${name}-${change.field}`}
                    className="size-5 accent-accent"
                    checked={choices[change.field] === choice}
                    onChange={() => {
                      setChoices({ ...choices, [change.field]: choice });
                    }}
                  />
                  <span dir="auto">
                    {t(
                      choice === 'theirs'
                        ? 'submittals.conflict.keepTheirs'
                        : 'submittals.conflict.useMine',
                      { value: shown(change.field, change[choice]) },
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : (
            <p key={change.field} className="text-sm">
              <span className="font-medium">{t(`submittals.field.${change.field}`)}: </span>
              <bdi>{shown(change.field, change.theirs)}</bdi>
            </p>
          ),
        )}
      <div className="flex flex-wrap gap-2">
        {canContinue && (
          <Button
            size="sm"
            disabled={isUndecided}
            onClick={() => {
              onContinue(choices);
            }}
          >
            {t('submittals.conflict.continue')}
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={onDiscard}>
          {t('submittals.conflict.discard')}
        </Button>
      </div>
    </section>
  );
}
