/** Deliveries to come and overdue; no price. */
import { seed, type TileDef } from '../define-tile';

interface Deliveries {
  readonly deliveries: readonly {
    readonly due_day: number;
    readonly received_day: number | null;
  }[];
}

const DELIVERIES = import.meta.glob('./data/deliveries.yaml');

export const tiles: readonly TileDef[] = [
  {
    id: 'deliveries',
    page: 'deliveries',
    sides: ['contractor'],
    load: async () => {
      const data = await seed<Deliveries>(DELIVERIES);
      if (!data) return undefined;
      const open = data.deliveries.filter((one) => one.received_day === null);
      const late = open.filter((one) => one.due_day < 0).length;
      return {
        title: { en: 'Deliveries in 7 days', ar: 'التوريدات خلال 7 أيام' },
        value: open.filter((one) => one.due_day >= 0 && one.due_day <= 7).length,
        second: { value: late, label: { en: 'late', ar: 'متأخرة' } },
        line: { en: 'Yours to receive and inspect', ar: 'استلامها وفحصها على عاتقكم' },
        tone: late > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
