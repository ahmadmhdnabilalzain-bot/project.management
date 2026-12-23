import { seed, type TileDef } from '../define-tile';

interface Quality {
  readonly provisional_quality_register: {
    readonly inspections: readonly {
      readonly status: string;
      readonly scheduled_day: number | null;
    }[];
  };
}
interface Safety {
  readonly provisional_safety: {
    readonly observations: readonly { readonly closed_day?: number | null }[];
    readonly incidents: readonly { readonly day: number }[];
  };
}

const QUALITY = import.meta.glob(
  '../../../../../../docs/design/demo-seed/22-provisional-quality.yaml',
);
const SAFETY = import.meta.glob(
  '../../../../../../docs/design/demo-seed/28-provisional-safety.yaml',
);

export const tiles: readonly TileDef[] = [
  {
    id: 'inspections',
    page: 'inspections',
    sides: ['consultant'],
    load: async () => {
      const data = await seed<Quality>(QUALITY);
      if (!data) return undefined;
      const open = data.provisional_quality_register.inspections.filter(
        (one) => one.status === 'submitted' || one.status === 'scheduled',
      );
      const unbooked = open.filter((one) => one.status === 'submitted').length;
      return {
        title: { en: 'Inspections asked for', ar: 'طلبات الفحص' },
        value: open.length,
        second: {
          value: open.filter((one) => one.scheduled_day === 0).length,
          label: { en: 'today', ar: 'اليوم' },
        },
        line: {
          en: `Waiting for you to book: ${String(unbooked)}`,
          ar: `بانتظار تحديد موعدها من طرفكم: ${String(unbooked)}`,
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
      const { observations, incidents } = data.provisional_safety;
      const recent = incidents.filter((one) => one.day >= -30).length;
      const open = observations.filter((one) => one.closed_day === null).length;
      return {
        title: { en: 'Incidents, last 30 days', ar: 'الحوادث خلال 30 يومًا' },
        value: recent,
        second: { value: open, label: { en: 'open observations', ar: 'ملاحظات مفتوحة' } },
        line: { en: 'Observations are with the contractor', ar: 'الملاحظات على عاتق المقاول' },
        tone: recent > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
