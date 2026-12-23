import { seed, type TileDef } from '../define-tile';

interface Inspection {
  readonly id: string;
  readonly title: string;
  readonly title_ar: string;
  readonly scheduled_day: number;
  readonly result: 'passed' | 'failed' | 'planned';
  readonly reinspection_of: string | null;
}

const files = import.meta.glob('./data/inspections.yaml');

export const tiles: readonly TileDef[] = [
  {
    id: 'inspections',
    page: 'inspections',
    sides: ['client', 'consultant'],
    load: async () => {
      const data = await seed<{ readonly inspections: readonly Inspection[] }>(files);
      if (!data) return undefined;
      const all = data.inspections;
      const coming = all
        .filter((one) => one.result === 'planned' && one.scheduled_day >= 0)
        .sort((a, b) => a.scheduled_day - b.scheduled_day);
      const failed = all.filter(
        (one) =>
          one.result === 'failed' &&
          !all.some((later) => later.reinspection_of === one.id && later.result === 'passed'),
      );
      const [next] = coming;
      return {
        title: { en: 'Authority inspections', ar: 'تفتيشات الجهات' },
        value: coming.filter((one) => one.scheduled_day <= 14).length,
        second: {
          value: failed.length,
          label: { en: 'failed, not yet passed', ar: 'لم تنجح بعد' },
        },
        line: next
          ? {
              en: `Next in ${String(next.scheduled_day)} days: ${next.title}`,
              ar: `التالي خلال ${String(next.scheduled_day)} يوم: ${next.title_ar}`,
            }
          : { en: 'None booked', ar: 'لا يوجد موعد محجوز' },
        tone: failed.length > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
