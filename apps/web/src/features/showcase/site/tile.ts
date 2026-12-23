import { seed, type TileDef } from '../define-tile';

interface Daily {
  readonly provisional_daily_reports: {
    readonly reports: readonly {
      readonly day: number;
      readonly status: string;
      readonly manpower: readonly { readonly count: number }[];
    }[];
  };
}
interface Operations {
  readonly blockers: readonly {
    readonly status: string;
    readonly needed_by_day: number;
    readonly blocking_company: string;
  }[];
}
interface Parties {
  readonly companies: readonly { readonly id: string; readonly name: string }[];
}

const DAILY = import.meta.glob(
  '../../../../../../docs/design/demo-seed/29-provisional-daily-reports.yaml',
);
const OPERATIONS = import.meta.glob('../../../../../../docs/design/demo-seed/04-operations.yaml');
const PARTIES = import.meta.glob('../../../../../../docs/design/demo-seed/02-parties.yaml');

export const tiles: readonly TileDef[] = [
  {
    id: 'report',
    page: 'reports',
    sides: ['consultant'],
    load: async () => {
      const data = await seed<Daily>(DAILY);
      const [last] = [...(data?.provisional_daily_reports.reports ?? [])].sort(
        (a, b) => b.day - a.day,
      );
      if (!last) return undefined;
      const isApproved = last.status === 'approved';
      return {
        title: { en: 'Latest site report: workers', ar: 'آخر تقرير موقع: العمال' },
        value: last.manpower.reduce((total, line) => total + line.count, 0),
        line: isApproved
          ? { en: 'Approved', ar: 'معتمد' }
          : { en: 'Waiting for your approval', ar: 'بانتظار اعتمادكم' },
        tone: 'neutral',
      };
    },
  },
  {
    id: 'blocked',
    page: 'progress',
    sides: ['contractor'],
    load: async () => {
      const [data, parties] = await Promise.all([
        seed<Operations>(OPERATIONS),
        seed<Parties>(PARTIES),
      ]);
      if (!data) return undefined;
      const open = data.blockers
        .filter((one) => one.status === 'open')
        .sort((a, b) => a.needed_by_day - b.needed_by_day);
      const [first] = open;
      const who =
        parties?.companies.find((company) => company.id === first?.blocking_company)?.name ?? '';
      return {
        title: { en: 'Blocked work', ar: 'أعمال متوقفة' },
        value: open.length,
        line: first
          ? { en: `First needed: waiting on ${who}`, ar: `الأكثر إلحاحًا: بانتظار ${who}` }
          : { en: 'Nothing is blocked', ar: 'لا أعمال متوقفة' },
        tone: open.length > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
