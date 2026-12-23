/** What the viewer is given, in the language on screen. */
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import parties from 'demo-seed:02-parties.yaml';
import { z } from 'zod';
import { useFormatters } from '../../../i18n/use-formatters';
import { AREAS } from '../areas';
import { asDate, DATA_DATE, resolveSeed, useSeed } from '../seed';
import { RecordLink } from '../ui';
import { useViewer } from '../viewer';
import raw from './data/stages.yaml';
import { estimateSchema, evaluationSchema, priceSchema, stagesSchema } from './model';
import { filesFor, viewOf } from './view';

const companies = z
  .object({ companies: z.array(z.object({ id: z.string(), name: z.string() })) })
  .parse(parties).companies;

const parseStages = (value: unknown) => stagesSchema.parse(value);

// Each is a download of its own, fetched only for a viewer `filesFor` names.
const loadPrice = () => import('./data/tender-price.yaml');
const loadEvaluation = () => import('./data/tender-evaluation.yaml');
const loadEstimate = () => import('./data/tender-estimate.yaml');
const parsePrice = (value: unknown) => priceSchema.parse(value).price_aed;
const parseEvaluation = (value: unknown) => evaluationSchema.parse(value);
const parseEstimate = (value: unknown) => estimateSchema.parse(value);

/** A guarded file, or nothing while it is not wanted or not yet here. */
function useGuarded<T>(
  isWanted: boolean,
  load: () => Promise<{ default: unknown }>,
  parse: (resolved: unknown) => T,
): T | undefined {
  const formatters = useFormatters();
  const [file, setFile] = useState<unknown>();
  const [failure, setFailure] = useState<Error>();
  useEffect(() => {
    if (!isWanted) return;
    load().then(
      (module) => {
        setFile(module.default);
      },
      (error: unknown) => {
        setFailure(new Error('A part of this page did not load.', { cause: error }));
      },
    );
  }, [isWanted, load]);
  // To the error boundary of the page, as a lazy page that fails to load does.
  if (failure) throw failure;
  return useMemo(
    () =>
      isWanted && file !== undefined
        ? parse(resolveSeed(file, DATA_DATE, (day) => formatters.date(asDate(day))))
        : undefined,
    [isWanted, file, parse, formatters],
  );
}

export function useStages() {
  const { i18n } = useTranslation();
  const format = useFormatters();
  const viewer = useViewer();
  const data = useSeed(raw, parseStages, DATA_DATE);
  const may = viewer ? filesFor(viewer, data.award) : undefined;
  const price = useGuarded(may?.price ?? false, loadPrice, parsePrice);
  const evaluation = useGuarded(may?.evaluation ?? false, loadEvaluation, parseEvaluation);
  const estimate = useGuarded(may?.estimate ?? false, loadEstimate, parseEstimate);
  const isWaiting = [
    may?.price === true && price === undefined,
    may?.evaluation === true && evaluation === undefined,
    may?.estimate === true && estimate === undefined,
  ].includes(true);
  const view = useMemo(
    () =>
      viewer && !isWaiting ? viewOf(data, viewer, { price, evaluation, estimate }) : undefined,
    [data, viewer, isWaiting, price, evaluation, estimate],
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
