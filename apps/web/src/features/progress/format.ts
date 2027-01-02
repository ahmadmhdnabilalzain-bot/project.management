import { useFormatters } from '../../i18n/use-formatters';

/** Basis points as a person reads them: a percentage, and a difference in percentage points. */
export function useProgressFormat() {
  const format = useFormatters();
  return {
    percent: (bp: number) =>
      format.number(bp / 10_000, { style: 'percent', maximumFractionDigits: 1 }),
    points: (bp: number) =>
      format.number(bp / 100, { maximumFractionDigits: 1, signDisplay: 'exceptZero' }),
    count: (value: number) => format.number(value),
    date: (day: string) => format.date(new Date(`${day}T00:00:00.000Z`)),
  };
}

export interface Named {
  readonly name: string;
  readonly nameAr: string | null;
}

/** A name as somebody wrote it: the Arabic one where the screen is Arabic and the node has it. */
export const written = (node: Named, isArabic: boolean) =>
  isArabic && node.nameAr ? { text: node.nameAr, lang: 'ar' } : { text: node.name, lang: 'en' };
