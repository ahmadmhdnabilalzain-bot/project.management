/** Status and delay of the payment claims, never an amount (L-062). */
import type { TileDef } from '../define-tile';

export const tiles: readonly TileDef[] = [
  {
    id: 'claims',
    page: 'claims',
    sides: ['client'],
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
        line: {
          en: `To certify, consultant: ${String(at('consultant'))} · to pay, you: ${String(at('developer'))}`,
          ar: `للتصديق لدى الاستشاري: ${String(at('consultant'))} · للدفع لديكم: ${String(at('developer'))}`,
        },
        tone: late.length > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
