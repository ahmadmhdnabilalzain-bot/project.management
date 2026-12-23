import { seed, type TileDef } from '../define-tile';

interface Daily {
  readonly provisional_daily_reports: {
    readonly reports: readonly {
      readonly day: number;
      readonly status: string;
      readonly manpower: readonly { readonly company: string; readonly count: number }[];
    }[];
  };
}
interface Attendance {
  readonly groups: readonly { readonly today: { readonly present: number } }[];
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

const SUMMARY = import.meta.glob('../people/data/summary.json');
const PROJECT = import.meta.glob('../../../../../../docs/design/demo-seed/01-project.yaml');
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
      const [data, attendance] = await Promise.all([seed<Daily>(DAILY), seed<Attendance>(SUMMARY)]);
      const [last] = [...(data?.provisional_daily_reports.reports ?? [])].sort(
        (a, b) => b.day - a.day,
      );
      if (!last) return undefined;
      // A report lists the companies it covers, not the site: the gate's count stands beside it.
      const gate = attendance?.groups.reduce((total, group) => total + group.today.present, 0);
      const isApproved = last.status === 'approved';
      const state = isApproved
        ? { en: 'Approved', ar: 'معتمد' }
        : { en: 'For your approval', ar: 'بانتظار اعتمادكم' };
      const companies = new Set(last.manpower.map((line) => line.company)).size;
      return {
        title: { en: 'Workers in the last daily report', ar: 'العمال في آخر تقرير يومي' },
        value: last.manpower.reduce((total, line) => total + line.count, 0),
        second: {
          value: companies,
          label: { en: 'companies listed', ar: 'شركات مدرجة' },
        },
        line:
          gate === undefined
            ? state
            : {
                en: `${state.en} · gate today: ${String(gate)}`,
                ar: `${state.ar} · البوابة اليوم: ${String(gate)}`,
              },
        tone: 'neutral',
      };
    },
  },
  {
    id: 'progress',
    page: 'programme',
    sides: ['contractor'],
    load: async () => {
      const data = await seed<{
        readonly work_packages: readonly {
          readonly weight: number;
          readonly planned_pct: number;
          readonly actual_pct: number;
        }[];
      }>(PROJECT);
      if (!data) return undefined;
      const packages = data.work_packages;
      const weighted = (of: (p: (typeof packages)[number]) => number) =>
        packages.reduce((total, p) => total + p.weight * of(p), 0) /
        packages.reduce((total, p) => total + p.weight, 0);
      const actual = Math.round(weighted((p) => p.actual_pct));
      const planned = Math.round(weighted((p) => p.planned_pct));
      return {
        title: { en: 'Progress, percent', ar: 'نسبة الإنجاز' },
        value: actual,
        second: { value: planned, label: { en: 'planned', ar: 'المخطط' } },
        line: {
          en: `Behind the plan by ${String(planned - actual)} points`,
          ar: `متأخر عن الخطة بمقدار ${String(planned - actual)} نقاط`,
        },
        tone: actual < planned ? 'danger' : 'neutral',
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
          ? { en: `Next: ${who}`, ar: `التالي: ${who}` }
          : { en: 'Nothing is blocked', ar: 'لا أعمال متوقفة' },
        tone: open.length > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
