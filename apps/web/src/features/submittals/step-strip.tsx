import { useTranslation } from 'react-i18next';

export type StepState = 'done' | 'current' | 'waiting';

/** One step of a review, as the strip shows it (`review-steps.ts` makes them from the API's). */
export interface ReviewStep {
  readonly id: string;
  /** "Draft", "Contractor check", "Consultant": the chain is configured per project. */
  readonly name: string;
  readonly organisation?: string;
  readonly state: StepState;
  /** The review code given, in the project's own letters. */
  readonly code?: string;
  /** Already formatted for the reader. */
  readonly date?: string;
  /** When the step has to be decided, already formatted. */
  readonly due?: string;
  readonly isOverdue?: boolean;
}

const TONE: Record<StepState, string> = {
  done: 'border-card-line bg-surface',
  current: 'border-accent bg-accent-soft font-medium',
  waiting: 'border-card-line bg-surface-2 text-text-muted',
};

function Step({ step }: { readonly step: ReviewStep }) {
  const { t } = useTranslation('document-control');
  return (
    <li
      aria-current={step.state === 'current' ? 'step' : undefined}
      className={`min-w-40 flex-1 rounded-card border p-3 text-sm ${TONE[step.state]}`}
    >
      <p>{step.name}</p>
      {step.organisation && <p>{step.organisation}</p>}
      {/* The state is said in words: colour alone does not tell it. */}
      <p>{t(`steps.${step.state}`)}</p>
      {step.code && (
        <p>
          {t('steps.code')} <bdi>{step.code}</bdi>
        </p>
      )}
      {step.date && <p>{step.date}</p>}
      {step.due && (
        <p className={step.isOverdue ? 'text-critical' : undefined}>
          {t('steps.due', { date: step.due })}
          {step.isOverdue && ` · ${t('steps.overdue')}`}
        </p>
      )}
    </li>
  );
}

/** The review's steps in order. On a phone, one line that opens. */
export function StepStrip({ steps }: { readonly steps: readonly ReviewStep[] }) {
  const { t } = useTranslation('document-control');
  const current = steps.find((step) => step.state === 'current');
  const list = (
    <ol aria-label={t('steps.label')} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      {steps.map((step) => (
        <Step key={step.id} step={step} />
      ))}
    </ol>
  );
  return (
    <>
      <details className="sm:hidden">
        <summary className="min-h-11 py-2 font-medium">
          {current ? t('steps.summary', { name: current.name }) : t('steps.label')}
        </summary>
        {list}
      </details>
      <div className="hidden sm:block">{list}</div>
    </>
  );
}
