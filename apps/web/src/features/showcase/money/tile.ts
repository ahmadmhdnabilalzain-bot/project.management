/** The variations that wait for a decision. Payment claims have real pages of their own. */
import type { TileDef } from '../define-tile';

export const tiles: readonly TileDef[] = [
  {
    id: 'decisions',
    page: 'variations',
    sides: ['client'],
    load: async (reader) => {
      const [{ variationViews }, { loadMoney }] = await Promise.all([
        import('./access'),
        import('./data'),
      ]);
      const variations = variationViews(reader, await loadMoney(reader));
      const count = (status: string) => variations.filter((one) => one.status === status).length;
      const assessed = String(count('under_assessment'));
      return {
        title: { en: 'Variations for your decision', ar: 'أوامر تغيير بانتظار قراركم' },
        value: count('awaiting_owner'),
        line: {
          en: `Being assessed by the consultant: ${assessed}`,
          ar: `قيد التقييم لدى الاستشاري: ${assessed}`,
        },
        tone: 'neutral',
      };
    },
  },
];
