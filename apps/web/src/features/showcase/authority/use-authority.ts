/** The records of this area in the language on screen, with the names they refer to. */
import { useTranslation } from 'react-i18next';
import parties from 'demo-seed:02-parties.yaml';
import { z } from 'zod';
import { useFormatters } from '../../../i18n/use-formatters';
import { asDate, useSeed } from '../seed';
import approvalsData from './data/approvals.yaml';
import inspectionsData from './data/inspections.yaml';
import { parseApprovals, parseInspections } from './model';
import type { State } from './rules';
import type { BadgeTone } from '../ui';

const companies = z
  .object({ companies: z.array(z.object({ id: z.string(), name: z.string() })) })
  .parse(parties).companies;

export const STATE_TONES: Record<State, BadgeTone> = {
  obtained: 'success',
  expiring: 'warning',
  expired: 'danger',
  submitted: 'info',
  returned: 'danger',
  not_started: 'neutral',
};
export const RESULT_TONES: Record<'passed' | 'failed' | 'planned', BadgeTone> = {
  passed: 'success',
  failed: 'danger',
  planned: 'info',
};

export function useAuthority() {
  const { i18n } = useTranslation();
  const format = useFormatters();
  const { authorities, approvals } = useSeed(approvalsData, parseApprovals);
  const { inspections } = useSeed(inspectionsData, parseInspections);
  const isArabic = i18n.resolvedLanguage === 'ar';
  return {
    approvals,
    inspections,
    format,
    say: (text: { en: string; ar: string }) => (isArabic ? text.ar : text.en),
    title: (record: { title: string; title_ar: string }) =>
      isArabic ? record.title_ar : record.title,
    day: (date: string | undefined) => (date ? format.date(asDate(date)) : '—'),
    authority: (id: string) => {
      const found = authorities.find((each) => each.id === id);
      return (isArabic ? found?.name_ar : found?.name) ?? id;
    },
    company: (id: string) => companies.find((each) => each.id === id)?.name ?? id,
  };
}
