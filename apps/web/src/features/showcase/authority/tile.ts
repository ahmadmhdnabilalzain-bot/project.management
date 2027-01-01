import { days, seed, type TileDef } from '../define-tile';
import { resolveSeed, uaeToday } from '../seed';
import { parseInspections } from './model';

const files = import.meta.glob('./data/inspections.yaml');

export const tiles: readonly TileDef[] = [
  {
    id: 'inspections',
    page: 'inspections',
    sides: ['client', 'consultant'],
    load: async () => {
      const data = await seed<unknown>(files);
      if (!data) return undefined;
      // As the page reads them: a visit that would fall on a day off moves to the next one.
      const all = parseInspections(resolveSeed(data, uaeToday(), (day) => day)).inspections;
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
              en: `Next in ${days(next.scheduled_day).en}: ${next.title}`,
              ar: `التالي خلال ${days(next.scheduled_day).ar}: ${next.title_ar}`,
            }
          : { en: 'None booked', ar: 'لا يوجد موعد محجوز' },
        tone: failed.length > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
