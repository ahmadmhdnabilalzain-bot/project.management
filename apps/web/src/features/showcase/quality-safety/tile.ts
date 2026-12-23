import { seed, type TileDef } from '../define-tile';
import { uaeToday } from '../seed';
import { isDayOff } from '../working-days';
import { permitsInForce, siteMinute, type TimedPermit } from './model';
import { inspectionsOnWorkingDays } from './working-days';

interface Quality {
  readonly provisional_quality_register: {
    readonly inspections: readonly {
      readonly id: string;
      readonly status: string;
      readonly requested_day: number;
      readonly scheduled_day: number | null;
    }[];
    readonly existing: readonly { readonly inspection: string; readonly requested_day: number }[];
  };
}
interface Operations {
  readonly inspections: readonly {
    readonly id: string;
    readonly status: string;
    readonly scheduled_day: number | null;
  }[];
}
interface Safety {
  readonly provisional_safety: {
    readonly observations: readonly { readonly status: string }[];
    readonly incidents: readonly { readonly day: number }[];
    readonly permits: readonly TimedPermit[];
  };
}

const QUALITY = import.meta.glob(
  '../../../../../../docs/design/demo-seed/22-provisional-quality.yaml',
);
const OPERATIONS = import.meta.glob('../../../../../../docs/design/demo-seed/04-operations.yaml');
const SAFETY = import.meta.glob(
  '../../../../../../docs/design/demo-seed/28-provisional-safety.yaml',
);

export const tiles: readonly TileDef[] = [
  {
    id: 'inspections',
    page: 'inspections',
    sides: ['consultant'],
    load: async () => {
      const [data, operations] = await Promise.all([
        seed<Quality>(QUALITY),
        seed<Operations>(OPERATIONS),
      ]);
      if (!data) return undefined;
      // The list counts the records of the operations file that the register details, too.
      const { inspections, existing } = data.provisional_quality_register;
      const earlier = (operations?.inspections ?? []).flatMap((one) => {
        const detail = existing.find((each) => each.inspection === one.id);
        return detail ? [{ ...detail, ...one }] : [];
      });
      // On the days the list shows them.
      const open = inspectionsOnWorkingDays([...earlier, ...inspections], uaeToday()).filter(
        (one) => one.status === 'submitted' || one.status === 'scheduled',
      );
      const material = open.filter((one) => one.id.startsWith('mir-')).length;
      const unbooked = open.filter((one) => one.status === 'submitted').length;
      return {
        title: { en: 'Inspections asked for', ar: 'طلبات الفحص' },
        value: open.length,
        second: {
          value: open.filter((one) => one.scheduled_day === 0).length,
          label: { en: 'today', ar: 'اليوم' },
        },
        // The two lists these are read in: work inspections and material inspections.
        line: {
          en: `Work: ${String(open.length - material)} · material: ${String(material)} · to book: ${String(unbooked)}`,
          ar: `أعمال: ${String(open.length - material)} · مواد: ${String(material)} · بانتظار تحديد موعدها: ${String(unbooked)}`,
        },
        tone: 'neutral',
      };
    },
  },
  {
    id: 'safety',
    page: 'safety',
    sides: ['client'],
    load: async () => {
      const data = await seed<Safety>(SAFETY);
      if (!data) return undefined;
      const { permits, incidents } = data.provisional_safety;
      const today = uaeToday();
      const recent = incidents.filter((one) => one.day >= -30).length;
      return {
        title: { en: 'Permits in force now', ar: 'تصاريح سارية الآن' },
        value: permitsInForce(permits, today, siteMinute()).length,
        second: { value: recent, label: { en: 'incidents, 30 days', ar: 'حوادث خلال 30 يومًا' } },
        line: isDayOff(today, true)
          ? { en: 'The site is closed today', ar: 'الموقع مغلق اليوم' }
          : { en: 'The contractor issues the permits', ar: 'المقاول هو من يصدر التصاريح' },
        tone: recent > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
