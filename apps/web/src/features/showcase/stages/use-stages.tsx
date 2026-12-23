/** What the viewer is given, in the language on screen. */
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import bids from 'demo-seed:09-provisional-tender-and-variations.yaml';
import parties from 'demo-seed:02-parties.yaml';
import { z } from 'zod';
import { useFormatters } from '../../../i18n/use-formatters';
import { AREAS } from '../areas';
import { asDate, useSeed } from '../seed';
import { RecordLink } from '../ui';
import { useViewer } from '../viewer';
import raw from './data/stages.yaml';
import { bidsSchema, stagesSchema } from './model';
import { viewOf } from './view';

const companies = z
  .object({ companies: z.array(z.object({ id: z.string(), name: z.string() })) })
  .parse(parties).companies;

const parseStages = (value: unknown) => stagesSchema.parse(value);
const parseBids = (value: unknown) => bidsSchema.parse(value).provisional_tender.tender;

export function useStages() {
  const { i18n } = useTranslation();
  const format = useFormatters();
  const viewer = useViewer();
  const data = useSeed(raw, parseStages);
  const tender = useSeed(bids, parseBids);
  const view = useMemo(
    () => (viewer ? viewOf(data, tender, viewer) : undefined),
    [data, tender, viewer],
  );
  const isArabic = i18n.resolvedLanguage === 'ar';
  return {
    view,
    format,
    /** The English or the Arabic of a pair of fields. */
    say: (en: string, ar: string) => (isArabic ? ar : en),
    day: (date: string) => format.date(asDate(date)),
    money: (amount: number) => format.number(amount),
    company: (id: string) => companies.find((each) => each.id === id)?.name ?? id,
  };
}

/** Dated events, oldest first, under the heading of their section. */
export function Steps({
  steps,
}: {
  readonly steps: readonly { id: string; when: string; title: string; note?: ReactNode }[];
}) {
  return (
    <ol className="flex flex-col border-s border-divider-strong">
      {steps.map((step) => (
        <li key={step.id} className="flex flex-col ps-4 pb-3 last:pb-0">
          <span className="text-sm text-text-muted">{step.when}</span>
          <span className="font-medium">{step.title}</span>
          {step.note && <span className="text-sm text-text-muted">{step.note}</span>}
        </li>
      ))}
    </ol>
  );
}

/** Whether a record can be opened: its area is in this build. */
export const canOpen = (to: string) => AREAS.some((area) => to.startsWith(`${area.id}/`));

/** A link to an authority approval, when that area is in this build; else the words alone. */
export function ApprovalLink({ id, children }: { id: string; children: ReactNode }) {
  return AREAS.some((area) => area.id === 'authority') ? (
    <RecordLink to={`authority/register/${id}`}>{children}</RecordLink>
  ) : null;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{title}</h2>
      {children}
    </section>
  );
}
