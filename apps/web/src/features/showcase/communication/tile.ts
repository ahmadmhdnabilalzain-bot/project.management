import { seed, type TileDef } from '../define-tile';

const DOCS = import.meta.glob(
  '../../../../../../docs/design/demo-seed/03-documents-submittals-rfis.yaml',
);
const OPERATIONS = import.meta.glob('../../../../../../docs/design/demo-seed/04-operations.yaml');
const OWN = import.meta.glob('../../../../../../docs/design/demo-seed/30-provisional-letters.yaml');

interface Operations {
  readonly meetings: readonly { readonly id: string; readonly held_day: number | null }[];
  readonly actions: readonly {
    readonly origin_meeting: string;
    readonly due_day: number;
    readonly status: 'open' | 'closed';
  }[];
}
interface FollowUps {
  readonly provisional_action_follow_up: readonly {
    readonly group: string;
    readonly check: string;
    readonly events: readonly { readonly kind: string }[];
  }[];
}
interface Rfis {
  readonly rfis: readonly { readonly status: string; readonly response_due_day: number }[];
}

const openActions = (data: Operations) => data.actions.filter((one) => one.status === 'open');
const overdue = (data: Operations) => openActions(data).filter((one) => one.due_day < 0).length;
/** A follow-up the checker has not accepted is still somebody's to do. */
const isAccepted = (row: FollowUps['provisional_action_follow_up'][number]) =>
  row.events.some((event) => event.kind === 'accepted');

export const tiles: readonly TileDef[] = [
  {
    id: 'meeting',
    page: 'minutes',
    sides: ['client'],
    load: async () => {
      const data = await seed<Operations>(OPERATIONS);
      const held = (data?.meetings ?? []).flatMap((one) =>
        one.held_day !== null && one.held_day <= 0 ? [{ ...one, held_day: one.held_day }] : [],
      );
      const [last] = held.sort((a, b) => b.held_day - a.held_day);
      if (!data || !last) return undefined;
      const late = overdue(data);
      return {
        title: { en: 'Open actions from meetings', ar: 'إجراءات الاجتماعات المفتوحة' },
        value: openActions(data).length,
        second: { value: late, label: { en: 'overdue', ar: 'متأخرة' } },
        line: {
          en: `Last weekly meeting: ${String(-last.held_day)} days ago`,
          ar: `آخر اجتماع أسبوعي: قبل ${String(-last.held_day)} يوم`,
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
      const [own, data] = await Promise.all([seed<FollowUps>(OWN), seed<Operations>(OPERATIONS)]);
      if (!own || !data) return undefined;
      const today = own.provisional_action_follow_up.filter(
        (row) => row.check === 'today' && !isAccepted(row),
      ).length;
      const late = overdue(data);
      return {
        title: { en: 'Actions to check today', ar: 'إجراءات للتحقق منها اليوم' },
        value: today,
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
    load: async () => {
      const [own, data] = await Promise.all([seed<FollowUps>(OWN), seed<Operations>(OPERATIONS)]);
      if (!own || !data) return undefined;
      const ours = own.provisional_action_follow_up.filter(
        (row) => row.group === 'contractor' && !isAccepted(row),
      );
      const today = ours.filter((row) => row.check === 'today').length;
      return {
        title: { en: 'Meeting actions on you', ar: 'إجراءات الاجتماعات المطلوبة منكم' },
        value: ours.length,
        second: { value: today, label: { en: 'checked today', ar: 'تُتحقق اليوم' } },
        line: { en: 'Yours to close before the check', ar: 'عليكم إغلاقها قبل التحقق' },
        tone: 'neutral',
      };
    },
  },
];
