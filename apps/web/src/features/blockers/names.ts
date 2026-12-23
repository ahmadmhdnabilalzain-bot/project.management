import type { BlockerDirectory, BlockerResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { disciplineOf } from '../document-control/disciplines';

interface Bilingual {
  readonly nameEn: string;
  readonly nameAr: string | null;
}

/** The words behind the ids of a blocker, in the reader's language. */
export function useNames(directory: BlockerDirectory | undefined) {
  const { t, i18n } = useTranslation('blockers');
  const isArabic = i18n.resolvedLanguage === 'ar';
  const pick = ({ nameEn, nameAr }: Bilingual) => (isArabic ? (nameAr ?? nameEn) : nameEn);
  const companies = new Map(directory?.companies.map((one) => [one.organisationId, one]));
  const places = new Map(directory?.locations.map((one) => [one.id, one]));
  const activities = new Map(directory?.activities.map((one) => [one.id, one]));

  const company = (id: string) => {
    const found = companies.get(id);
    return found ? pick(found) : t('record.unknownCompany');
  };
  /** The place with what it stands in, such as "Tower A / Level 3". */
  const place = (id: string) => {
    const chain: string[] = [];
    for (let node = places.get(id); node; node = places.get(node.parentId ?? '')) {
      chain.unshift(pick(node));
    }
    return chain.length > 0 ? chain.join(' / ') : t('record.removed');
  };
  const activity = (id: string) => {
    const found = activities.get(id);
    return found ? `${found.code} ${pick(found)}` : t('record.removed');
  };
  const where = ({ locationId, wbsNodeId }: Pick<BlockerResponse, 'locationId' | 'wbsNodeId'>) =>
    [locationId && place(locationId), wbsNodeId && activity(wbsNodeId)].filter(Boolean).join(' · ');
  const trade = (code: string) => {
    const known = disciplineOf(code);
    return known ? t(`trade.${known}`) : code;
  };
  /** The title in the reader's language, else the one that was written. */
  const title = ({ titleEn, titleAr }: Pick<BlockerResponse, 'titleEn' | 'titleAr'>) =>
    (isArabic ? (titleAr ?? titleEn) : (titleEn ?? titleAr)) ?? '';

  return { company, place, activity, where, trade, title, pick };
}

/** Today's calendar date in the Emirates: the dates of a blocker are Dubai dates. */
export const dubaiToday = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(now);

export const isLate = (
  { status, neededBy }: Pick<BlockerResponse, 'status' | 'neededBy'>,
  today = dubaiToday(),
): boolean => status === 'open' && neededBy < today;

/** What is wrong with the date the holding company promised, while the blocker is still open. */
export function promiseState(
  {
    status,
    expectedClearDate,
    neededBy,
  }: Pick<BlockerResponse, 'status' | 'expectedClearDate' | 'neededBy'>,
  today = dubaiToday(),
): 'passed' | 'afterNeeded' | undefined {
  if (status !== 'open' || expectedClearDate === null) return undefined;
  if (expectedClearDate < today) return 'passed';
  return expectedClearDate > neededBy ? 'afterNeeded' : undefined;
}

/** Whole days since it was raised, by the Emirates calendar. */
export const daysSince = (createdAt: string, today = dubaiToday()): number =>
  Math.round((Date.parse(today) - Date.parse(dubaiToday(new Date(createdAt)))) / 86_400_000);

/** What the company itself has to do next, if anything. */
export function yourMove(
  blocker: Pick<BlockerResponse, 'status' | 'blockingOrgId' | 'proxyOrgId' | 'ownerOrgId'>,
  organisationId: string | null,
): 'clear' | 'confirm' | undefined {
  const { status, blockingOrgId, proxyOrgId, ownerOrgId } = blocker;
  if (status === 'open' && [blockingOrgId, proxyOrgId].includes(organisationId)) return 'clear';
  if (status === 'resolved' && ownerOrgId === organisationId) return 'confirm';
  return undefined;
}
