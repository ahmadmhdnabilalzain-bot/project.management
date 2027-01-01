/** Deliveries to come and overdue; no price. */
import { seed, type TileDef } from '../define-tile';
import { seesRecordsOf } from './rules';

interface Deliveries {
  readonly deliveries: readonly {
    readonly buyer_company: string;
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
    load: async (viewer) => {
      const data = await seed<Deliveries>(DELIVERIES);
      if (!data) return undefined;
      // The reader's own, as the page lists them.
      const open = data.deliveries.filter(
        (one) => one.received_day === null && seesRecordsOf(one.buyer_company, viewer),
      );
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
