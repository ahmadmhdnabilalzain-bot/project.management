import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../../components/ui/card';

export interface Fact {
  readonly label: string;
  readonly value: ReactNode;
}

/** A record's facts, as label and value in two or three columns. */
export function Facts({ facts }: { readonly facts: readonly Fact[] }) {
  const { t } = useTranslation('showcase');
  return (
    <section aria-label={t('facts')}>
      <Card>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt className="text-sm text-text-muted">{fact.label}</dt>
              <dd className="font-medium">
                <bdi>{fact.value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      </Card>
    </section>
  );
}

export interface TimelineStep {
  readonly id: string;
  /** Already formatted for the language. */
  readonly when: string;
  readonly title: string;
  readonly note?: ReactNode;
}

/** What happened to a record, oldest first. */
export function Timeline({ steps }: { readonly steps: readonly TimelineStep[] }) {
  const { t } = useTranslation('showcase');
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{t('timeline')}</h2>
      <ol className="flex flex-col border-s border-divider-strong">
        {steps.map((step) => (
          <li key={step.id} className="flex flex-col ps-4 pb-3 last:pb-0">
            <span className="text-sm text-text-muted">{step.when}</span>
            <span className="font-medium">{step.title}</span>
            {step.note && <span className="text-sm text-text-muted">{step.note}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
