import { days, seed, type TileDef } from '../define-tile';
import { resolveSeed, uaeToday } from '../seed';
import { worksSaturday } from '../working-days';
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
  readonly companies: readonly { readonly id: string; readonly party_type: string }[];
}
interface Rfis {
  readonly rfis: readonly { readonly status: string; readonly response_due_day: number }[];
}

/** The meetings on the days the pages show them: the weekly one is moved to its Tuesday. */
async function operations(): Promise<Operations | undefined> {
  const data = await seed<Operations>(OPERATIONS);
  return data && (resolveSeed(data, uaeToday(), String) as Operations);
}

/** The same list, with the same states, as the actions page: the two must never disagree. */
async function actions(): Promise<readonly Action[] | undefined> {
  const [own, data, parties] = await Promise.all([
    seed<FollowUps>(OWN),
    operations(),
    seed<Parties>(PARTIES),
  ]);
  if (!own || !data || !parties) return undefined;
  const isOnSite = (personId: string) => {
    const company = parties.personas.find((p) => p.id === personId)?.company;
    return worksSaturday(parties.companies.find((c) => c.id === company)?.party_type);
  };
  return allActions(
    data.meetings,
    own.provisional_action_follow_up,
    data.actions,
    uaeToday(),
    isOnSite,
  );
}
const open = (all: readonly Action[]) => all.filter((one) => one.state !== 'accepted');
const overdue = (all: readonly Action[]) => all.filter((one) => one.isOverdue).length;

export const tiles: readonly TileDef[] = [
  {
    id: 'meeting',
    page: 'minutes',
    sides: ['client'],
    load: async () => {
      const [data, all] = await Promise.all([operations(), actions()]);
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
    sides: ['consultant'],
    load: async () => {
      const data = await seed<Rfis>(DOCS);
      if (!data) return undefined;
      const open = data.rfis.filter((one) => one.status === 'open');
      const late = open.filter((one) => one.response_due_day < 0).length;
      return {
        title: { en: 'Open RFIs', ar: 'طلبات المعلومات المفتوحة' },
        value: open.length,
        second: { value: late, label: { en: 'past their date', ar: 'تجاوزت موعدها' } },
        line: { en: 'The answer is with the consultant', ar: 'الرد على عاتق الاستشاري' },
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
        title: { en: 'Meeting actions on you', ar: 'إجراءات الاجتماعات المطلوبة منكم' },
        value: ours.length,
        second: { value: late, label: { en: 'overdue', ar: 'متأخرة' } },
        line: { en: 'Yours to close before the check', ar: 'عليكم إغلاقها قبل التحقق' },
        tone: late > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
