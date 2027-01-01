/** Status and delay of the payment claims, never an amount (L-062). */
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
  {
    id: 'claims',
    page: 'claims',
    sides: ['client', 'contractor'],
    load: async (reader) => {
      const [{ claimViews }, { loadMoney }] = await Promise.all([
        import('./access'),
        import('./data'),
      ]);
      const open = claimViews(reader, await loadMoney(reader)).filter(
        (claim) => claim.stage !== 'paid',
      );
      const late = open.filter((claim) => claim.daysLate > 0);
      const at = (holder: string) => open.filter((claim) => claim.holder === holder).length;
      return {
        title: { en: 'Payment claims open', ar: 'مطالبات الدفع المفتوحة' },
        value: open.length,
        second: { value: late.length, label: { en: 'overdue', ar: 'متأخرة' } },
        line:
          reader.side === 'contractor'
            ? {
                en: `With the consultant: ${String(at('consultant'))} · to be paid: ${String(at('developer'))}`,
                ar: `لدى الاستشاري: ${String(at('consultant'))} · بانتظار الدفع: ${String(at('developer'))}`,
              }
            : {
                en: `To certify, consultant: ${String(at('consultant'))} · to pay, developer: ${String(at('developer'))}`,
                ar: `للتصديق لدى الاستشاري: ${String(at('consultant'))} · للدفع لدى المطوّر: ${String(at('developer'))}`,
              },
        tone: late.length > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
