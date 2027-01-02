import { seed, type TileDef } from '../define-tile';
import { resolveSeed, uaeToday } from '../seed';

const DOCS = import.meta.glob(
  '../../../../../../docs/design/demo-seed/03-documents-submittals-rfis.yaml',
);
const PARTIES = import.meta.glob('../../../../../../docs/design/demo-seed/02-parties.yaml');

interface Parties {
  readonly personas: readonly { readonly id: string; readonly company: string }[];
}
interface Rfis {
  readonly rfis: readonly {
    readonly status: string;
    readonly raised_by: string;
    readonly response_due_day: number;
  }[];
}

/** The data with the dates the pages use. */
async function dated<T>(files: Parameters<typeof seed>[0]): Promise<T | undefined> {
  const data = await seed<T>(files);
  return data && (resolveSeed(data, uaeToday(), String) as T);
}

export const tiles: readonly TileDef[] = [
  {
    id: 'rfis',
    page: 'rfis',
    sides: ['consultant', 'contractor'],
    load: async (reader) => {
      const [data, parties] = await Promise.all([dated<Rfis>(DOCS), seed<Parties>(PARTIES)]);
      if (!data || !parties) return undefined;
      const staff = new Set(
        parties.personas.filter((p) => p.company === reader.companyId).map((p) => p.id),
      );
      // A contractor counts the questions its own people raised.
      const open = data.rfis.filter(
        (one) =>
          one.status === 'open' && (reader.side !== 'contractor' || staff.has(one.raised_by)),
      );
      const late = open.filter((one) => one.response_due_day < 0).length;
      return {
        title: { en: 'Open RFIs', ar: 'طلبات المعلومات المفتوحة' },
        value: open.length,
        second: { value: late, label: { en: 'past their date', ar: 'تجاوزت موعدها' } },
        line:
          reader.side === 'contractor'
            ? { en: 'Waiting for the consultant’s answer', ar: 'بانتظار رد الاستشاري' }
            : { en: 'The answer is with the consultant', ar: 'الرد على عاتق الاستشاري' },
        tone: late > 0 ? 'danger' : 'neutral',
      };
    },
  },
];
