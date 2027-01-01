/** Counts only: no name leaves a company (`named-people-privacy.md`). */
import { seed, type TileDef } from '../define-tile';
import { uaeToday } from '../seed';
import { isDayOff } from '../working-days';

interface Summary {
  readonly deployed: number;
  readonly groups: readonly {
    readonly companyId: string | null;
    readonly today: {
      readonly present: number;
      readonly late: number;
      readonly absent: number;
      readonly blocked: number;
    };
    readonly blockedAtGate: number;
    readonly categories: Record<string, { readonly expiring: number; readonly expired: number }>;
  }[];
}

const SUMMARY = import.meta.glob('./data/summary.json');

export const tiles: readonly TileDef[] = [
  {
    id: 'workforce',
    page: 'workforce',
    sides: ['client'],
    load: async () => {
      const data = await seed<Summary>(SUMMARY);
      if (!data) return undefined;
      const sum = (of: (group: Summary['groups'][number]) => number) =>
        data.groups.reduce((total, group) => total + of(group), 0);
      const blocked = sum((group) => group.blockedAtGate);
      return {
        title: isDayOff(uaeToday(), true)
          ? { en: 'Workers, last working day', ar: 'العمال في آخر يوم عمل' }
          : { en: 'Workers on site today', ar: 'العمال في الموقع اليوم' },
        value: sum((group) => group.today.present),
        second: { value: blocked, label: { en: 'stopped at the gate', ar: 'موقوفون عند البوابة' } },
        line: {
          en: `Absent: ${String(sum((group) => group.today.absent))} · on the project: ${String(data.deployed)}`,
          ar: `الغائبون: ${String(sum((group) => group.today.absent))} · على المشروع: ${String(data.deployed)}`,
        },
        tone: blocked > 0 ? 'danger' : 'neutral',
      };
    },
  },
  {
    id: 'expiring',
    page: 'workforce',
    sides: ['contractor'],
    load: async (reader) => {
      const data = await seed<Summary>(SUMMARY);
      const own = data?.groups.find((group) => group.companyId === reader.companyId);
      if (!own) return undefined;
      const categories = Object.values(own.categories);
      const expiring = categories.reduce((total, each) => total + each.expiring, 0);
      const expired = categories.reduce((total, each) => total + each.expired, 0);
      return {
        title: { en: 'Worker documents expiring', ar: 'وثائق عمال تقترب من الانتهاء' },
        value: expiring,
        second: { value: expired, label: { en: 'expired', ar: 'منتهية' } },
        line: { en: 'Yours to renew', ar: 'تجديدها على عاتقكم' },
        tone: expired > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
