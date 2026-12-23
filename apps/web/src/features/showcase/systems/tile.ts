/** Systems whose offer deviates from the specification: the comparison of the register. */
import { seed, type TileDef } from '../define-tile';
import type { SpecifiedSystem } from './data';
import { SIDE_ACTOR, standingOf } from './model';

const SYSTEMS = import.meta.glob(
  '../../../../../../docs/design/demo-seed/31-provisional-systems.yaml',
);

export const tiles: readonly TileDef[] = [
  {
    id: 'systems',
    page: 'systems',
    sides: ['client', 'consultant'],
    load: async (reader) => {
      const data = await seed<{ readonly provisional_systems: readonly SpecifiedSystem[] }>(
        SYSTEMS,
      );
      if (!data) return undefined;
      const all = data.provisional_systems.map(standingOf);
      const deviating = all.filter((one) =>
        one.comparison?.clauses.some((clause) => clause.verdict === 'deviates'),
      );
      const mine = all.filter((one) => one.actor === SIDE_ACTOR[reader.side] && one.round).length;
      return {
        title: { en: 'Offers that deviate', ar: 'عروض مخالفة للمواصفات' },
        value: deviating.length,
        second: {
          value: all.length,
          label: { en: 'systems specified', ar: 'نظامًا محددًا' },
        },
        line: {
          en: `Waiting for your decision: ${String(mine)}`,
          ar: `بانتظار قراركم: ${String(mine)}`,
        },
        tone: 'neutral',
      };
    },
  },
];
