import {
  RISK_CATEGORIES,
  RISK_SCALE_MAX,
  type CreateRisk,
  type RiskCategory,
  type RiskDetail,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Select, TextArea, TextField } from '../../components/ui';

const SCALE = Array.from({ length: RISK_SCALE_MAX }, (_, index) => index + 1);

export interface RiskDraft {
  readonly title: string;
  readonly category: RiskCategory | '';
  readonly probability: string;
  readonly impact: string;
  readonly description: string;
  readonly mitigation: string;
  readonly reviewOn: string;
}

export const riskDraft = (risk?: RiskDetail): RiskDraft => ({
  title: risk?.title ?? '',
  category: risk?.category ?? '',
  probability: risk ? String(risk.probability) : '',
  impact: risk ? String(risk.impact) : '',
  description: risk?.description ?? '',
  mitigation: risk?.mitigation ?? '',
  reviewOn: risk?.reviewOn ?? '',
});

/** What to send, or `undefined` while something needed is missing. */
export function readRisk(draft: RiskDraft): CreateRisk | undefined {
  const title = draft.title.trim();
  if (title === '' || draft.category === '' || !draft.probability || !draft.impact) return;
  const description = draft.description.trim();
  const mitigation = draft.mitigation.trim();
  return {
    title,
    category: draft.category,
    probability: Number(draft.probability),
    impact: Number(draft.impact),
    ...(description ? { description } : {}),
    ...(mitigation ? { mitigation } : {}),
    ...(draft.reviewOn ? { reviewOn: draft.reviewOn } : {}),
  };
}

export function RiskFields({
  draft,
  isChecked,
  onChange,
}: {
  readonly draft: RiskDraft;
  /** A save was tried: say which needed fields are empty. */
  readonly isChecked: boolean;
  readonly onChange: (next: RiskDraft) => void;
}) {
  const { t } = useTranslation('risks');
  const required = (value: string) =>
    isChecked && value.trim() === '' ? t('form.required') : undefined;
  const scale = SCALE.map((step) => ({ value: String(step), label: String(step) }));
  const set = (change: Partial<RiskDraft>) => {
    onChange({ ...draft, ...change });
  };
  return (
    <>
      <TextField
        label={t('field.title')}
        required
        maxLength={200}
        value={draft.title}
        error={required(draft.title)}
        onChange={(event) => {
          set({ title: event.target.value });
        }}
      />
      <Select
        label={t('field.category')}
        required
        value={draft.category}
        placeholder={t('form.choose')}
        error={required(draft.category)}
        options={RISK_CATEGORIES.map((value) => ({ value, label: t(`category.${value}`) }))}
        onChange={(event) => {
          set({ category: event.target.value as RiskCategory });
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        {(['probability', 'impact'] as const).map((field) => (
          <Select
            key={field}
            label={t(`field.${field}`)}
            hint={t(`form.${field}Hint`)}
            required
            value={draft[field]}
            placeholder={t('form.choose')}
            error={required(draft[field])}
            options={scale}
            onChange={(event) => {
              set({ [field]: event.target.value });
            }}
          />
        ))}
      </div>
      <TextArea
        label={t('field.description')}
        hint={t('form.noAmounts')}
        maxLength={2000}
        value={draft.description}
        onChange={(event) => {
          set({ description: event.target.value });
        }}
      />
      <TextArea
        label={t('field.mitigation')}
        maxLength={2000}
        value={draft.mitigation}
        onChange={(event) => {
          set({ mitigation: event.target.value });
        }}
      />
      <TextField
        label={t('field.reviewOn')}
        type="date"
        value={draft.reviewOn}
        onChange={(event) => {
          set({ reviewOn: event.target.value });
        }}
      />
    </>
  );
}
