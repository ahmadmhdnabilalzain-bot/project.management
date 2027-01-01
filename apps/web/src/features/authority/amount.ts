const FILS_PER_DIRHAM = 100;
const TYPED_AMOUNT = /^(\d{1,12})(?:\.(\d{1,2}))?$/;

/** "1,250.5" as 125050 fils; `undefined` for anything that is not an amount above zero. */
export function filsOf(typed: string): number | undefined {
  const match = TYPED_AMOUNT.exec(typed.replaceAll(',', '').trim());
  if (match === null) return undefined;
  const [, dirhams = '', fils = ''] = match;
  const total = Number(dirhams) * FILS_PER_DIRHAM + Number(fils.padEnd(2, '0'));
  return total > 0 ? total : undefined;
}

export const dirhams = (fils: number, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency: 'AED' }).format(
    fils / FILS_PER_DIRHAM,
  );
