import { seed, type TileDef } from '../define-tile';
import { isDayOff } from '../working-days';
import { contractDay, dayFrom, uaeToday } from '../seed';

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
interface Project {
  readonly project: {
    readonly progress_pct: number;
    readonly planned_pct: number;
    readonly handover_day: number;
  };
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
      const reported = last.manpower.reduce((total, line) => total + line.count, 0);
      const companies = new Set(last.manpower.map((line) => line.company)).size;
      return {
        title: isDayOff(uaeToday(), true)
          ? { en: 'Workers, last working day', ar: 'العمال في آخر يوم عمل' }
          : { en: 'Workers on site today', ar: 'العمال في الموقع اليوم' },
        value: gate ?? reported,
        second: { value: reported, label: { en: 'in the daily report', ar: 'في التقرير اليومي' } },
        line: {
          en: `${state.en} · companies listed: ${String(companies)}`,
          ar: `${state.ar} · الشركات المدرجة: ${String(companies)}`,
        },
        tone: 'neutral',
      };
    },
  },
  {
    id: 'progress',
    page: 'programme',
    sides: ['client', 'consultant', 'contractor'],
    load: async () => {
      const data = await seed<Project>(PROJECT);
      if (!data) return undefined;
      const { progress_pct: actual, planned_pct: planned } = data.project;
      const behind = Math.round((planned - actual) * 10) / 10;
      return {
        title: { en: 'Progress, percent', ar: 'نسبة الإنجاز' },
        value: actual,
        second: { value: planned, label: { en: 'planned', ar: 'المخطط' } },
        line: {
          en: `Behind the plan by ${String(behind)} points`,
          ar: `متأخر عن الخطة بمقدار ${String(behind)} نقاط`,
        },
        tone: behind > 0 ? 'danger' : 'neutral',
      };
    },
  },
  {
    id: 'completion',
    page: 'programme',
    sides: ['client', 'consultant', 'contractor'],
    load: async () => {
      const data = await seed<Project>(PROJECT);
      if (!data) return undefined;
      const days = contractDay(data.project.handover_day, uaeToday());
      const date = dayFrom(uaeToday(), days);
      const written = (locale: string) =>
        new Intl.DateTimeFormat(locale, {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(new Date(`${date}T00:00:00Z`));
      return {
        title: { en: 'Days to completion', ar: 'الأيام المتبقية للإنجاز' },
        value: days,
        line: { en: written('en-GB'), ar: written('ar-AE-u-nu-latn') },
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
          ? { en: `Next: ${who}`, ar: `التالي: ${who}` }
          : { en: 'Nothing is blocked', ar: 'لا أعمال متوقفة' },
        tone: open.length > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
