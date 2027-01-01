import { days, seed, type TileDef } from '../define-tile';
import { resolveSeed, uaeToday } from '../seed';
import { allActions, type Action } from './model';

const DOCS = import.meta.glob(
  '../../../../../../docs/design/demo-seed/03-documents-submittals-rfis.yaml',
);
const OPERATIONS = import.meta.glob('../../../../../../docs/design/demo-seed/04-operations.yaml');
const OWN = import.meta.glob('../../../../../../docs/design/demo-seed/30-provisional-letters.yaml');
const PARTIES = import.meta.glob('../../../../../../docs/design/demo-seed/02-parties.yaml');

interface Operations {
  readonly meetings: Parameters<typeof allActions>[0] &
    readonly { readonly held_day: number | null }[];
  readonly actions: Parameters<typeof allActions>[2];
}
interface FollowUps {
  readonly provisional_action_follow_up: Parameters<typeof allActions>[1];
}
interface Parties {
  readonly personas: readonly { readonly id: string; readonly company: string }[];
}
interface Rfis {
  readonly rfis: readonly {
    readonly status: string;
    readonly raised_by: string;
    readonly response_due_day: number;
  }[];
}

/** The data with the dates the pages use: meetings on their Tuesdays. */
async function dated<T>(files: Parameters<typeof seed>[0]): Promise<T | undefined> {
  const data = await seed<T>(files);
  return data && (resolveSeed(data, uaeToday(), String) as T);
}

/** The same list, with the same states, as the actions page: the two must never disagree. */
async function actions(): Promise<readonly Action[] | undefined> {
  const [own, data] = await Promise.all([dated<FollowUps>(OWN), dated<Operations>(OPERATIONS)]);
  if (!own || !data) return undefined;
  return allActions(data.meetings, own.provisional_action_follow_up, data.actions, uaeToday());
}
const open = (all: readonly Action[]) => all.filter((one) => one.state !== 'accepted');
const overdue = (all: readonly Action[]) => all.filter((one) => one.isOverdue).length;

export const tiles: readonly TileDef[] = [
  {
    id: 'meeting',
    page: 'minutes',
    sides: ['client'],
    load: async () => {
      const [data, all] = await Promise.all([dated<Operations>(OPERATIONS), actions()]);
      const held = (data?.meetings ?? []).flatMap((one) =>
        one.held_day !== null && one.held_day <= 0 ? [{ ...one, held_day: one.held_day }] : [],
      );
      const [last] = held.sort((a, b) => b.held_day - a.held_day);
      if (!all || !last) return undefined;
      const late = overdue(all);
      return {
        title: { en: 'Open actions from meetings', ar: 'إجراءات الاجتماعات المفتوحة' },
        value: open(all).length,
        second: { value: late, label: { en: 'overdue', ar: 'متأخرة' } },
        line: {
          en: `Last weekly meeting: ${days(-last.held_day).en} ago`,
          ar: `آخر اجتماع أسبوعي: قبل ${days(-last.held_day).ar}`,
        },
        tone: late > 0 ? 'danger' : 'neutral',
      };
    },
  },
  {
    id: 'checks',
    page: 'actions',
    sides: ['consultant'],
    load: async () => {
      const all = await actions();
      if (!all) return undefined;
      const late = overdue(all);
      return {
        title: { en: 'Actions to check today', ar: 'إجراءات للتحقق منها اليوم' },
        value: all.filter((one) => one.state === 'check_today').length,
        second: { value: late, label: { en: 'overdue', ar: 'متأخرة' } },
        line: { en: 'Yours to verify on site', ar: 'عليكم التحقق منها في الموقع' },
        tone: late > 0 ? 'danger' : 'neutral',
      };
    },
  },
  {
    id: 'rfis',
    page: 'rfis',
    sides: ['consultant', 'contractor'],
    load: async (reader) => {
      const [data, parties] = await Promise.all([dated<Rfis>(DOCS), seed<Parties>(PARTIES)]);
      if (!data || !parties) return undefined;
      const staff = new Set(
        parties.personas.filter((p) => p.company === reader.companyId).map((p) => p.id),
      );
      // A contractor counts the questions its own people raised.
      const open = data.rfis.filter(
        (one) =>
          one.status === 'open' && (reader.side !== 'contractor' || staff.has(one.raised_by)),
      );
      const late = open.filter((one) => one.response_due_day < 0).length;
      return {
        title: { en: 'Open RFIs', ar: 'طلبات المعلومات المفتوحة' },
        value: open.length,
        second: { value: late, label: { en: 'past their date', ar: 'تجاوزت موعدها' } },
        line:
          reader.side === 'contractor'
            ? { en: 'Waiting for the consultant’s answer', ar: 'بانتظار رد الاستشاري' }
            : { en: 'The answer is with the consultant', ar: 'الرد على عاتق الاستشاري' },
        tone: late > 0 ? 'danger' : 'neutral',
      };
    },
  },
  {
    id: 'actions',
    page: 'actions',
    sides: ['contractor'],
    load: async (reader) => {
      const [all, parties] = await Promise.all([actions(), seed<Parties>(PARTIES)]);
      if (!all || !parties) return undefined;
      const staff = new Set(
        parties.personas.filter((p) => p.company === reader.companyId).map((p) => p.id),
      );
      const ours = open(all).filter((one) => staff.has(one.owner));
      const late = overdue(ours);
      return {
        title: {
          en: 'Meeting actions on your company',
          ar: 'إجراءات الاجتماعات المطلوبة من شركتكم',
        },
        value: ours.length,
        second: { value: late, label: { en: 'overdue', ar: 'متأخرة' } },
        line: { en: 'Yours to close before the check', ar: 'عليكم إغلاقها قبل التحقق' },
        tone: late > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
