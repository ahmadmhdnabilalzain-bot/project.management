/** What every communication page needs: words in both languages, names, days and the pills. */
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../../i18n/use-formatters';
import { useSignedInUser } from '../../auth/session-context';
import { asDate, dayFrom, uaeToday } from '../seed';
import { useViewer } from '../viewer';
import { StatusPill, type BadgeTone } from '../ui';
import { useOperations, useOwn, useParties } from './data';
import { allActions, type ActionState } from './model';

export const NS = 'showcase-communication';

/** The women among the example people, whose Arabic verbs are feminine. */
const WOMEN: ReadonlySet<string> = new Set(
  ['nadia', 'mei', 'hana', 'anouk', 'ines', 'salma', 'dina', 'reema', 'priya', 'leyla'].map(
    (name) => `u-${name}`,
  ),
);

export function useWords() {
  const { t, i18n } = useTranslation(NS);
  const format = useFormatters();
  const parties = useParties();
  const isArabic = i18n.resolvedLanguage === 'ar';
  const today = uaeToday();
  const day = (offset: number): string => format.date(asDate(dayFrom(today, offset)));
  const weekday = (offset: number): string =>
    new Intl.DateTimeFormat(format.locale, { weekday: 'long', timeZone: 'Asia/Dubai' }).format(
      asDate(dayFrom(today, offset)),
    );
  return {
    t,
    format,
    isArabic,
    today,
    /** The Arabic text where there is one and Arabic is read. */
    pick: (en: string, ar: string | null | undefined): string => (isArabic && ar ? ar : en),
    /** A day counted from today, as a date. */
    day,
    weekday,
    person: (id: string | null): string => parties.personas.find((p) => p.id === id)?.name ?? '—',
    /** A day with its weekday, as minutes say it. */
    when: (offset: number): string => `${weekday(offset)} ${day(offset)}`,
    /** For the Arabic verbs: a woman did it. */
    gender: (id: string | null): '' | '_female' => (id !== null && WOMEN.has(id) ? '_female' : ''),
    company: (id: string | null): string => parties.companies.find((c) => c.id === id)?.name ?? '—',
    companyOfPerson: (id: string): string | undefined =>
      parties.personas.find((p) => p.id === id)?.company,
  };
}

/** The example person who is looking: by name, else the first of the viewer's company. */
export function usePersonaId(ofCompany?: string): string | undefined {
  const user = useSignedInUser();
  const viewer = useViewer();
  const companyId = ofCompany ?? viewer?.companyId;
  const { personas } = useParties();
  const colleagues = personas.filter((p) => p.company === companyId);
  return (colleagues.find((p) => p.name === user.displayName) ?? colleagues[0])?.id;
}

export function useActions() {
  const { meetings, actions } = useOperations();
  const followUps = useOwn().provisional_action_follow_up;
  return allActions(meetings, followUps, actions, uaeToday());
}

const TONE: Record<ActionState, BadgeTone> = {
  open: 'info',
  check_today: 'warning',
  overdue: 'danger',
  not_done: 'danger',
  flagged: 'danger',
  new_date: 'warning',
  done: 'info',
  accepted: 'success',
};

export function ActionPill({ state }: { readonly state: ActionState }) {
  const { t } = useTranslation(NS);
  return <StatusPill tone={TONE[state]}>{t(`state.${state}`)}</StatusPill>;
}

/** A drawing of our own that stands for the picture of finished work. */
export function SitePicture() {
  const { t } = useTranslation(NS);
  return (
    <figure className="flex max-w-60 flex-col gap-1">
      <svg
        viewBox="0 0 160 100"
        role="img"
        aria-label={t('pictureOfWork')}
        className="rounded-control border border-card-line bg-surface-2 text-text-muted"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d="M8 84H152M24 84V24M72 84V24M120 84V24M24 24H120M24 54H120" />
        <path d="M24 54L72 24M72 84L120 54M136 84V62h12v22" />
        <path d="m92 36 6 7 12-14" strokeWidth="3" />
      </svg>
      <figcaption className="text-xs text-text-muted">{t('pictureCaption')}</figcaption>
    </figure>
  );
}
