/** A record's text is kept in the language it was written in, told by its letters. */
export const asText = (value: string): { textEn: string | null; textAr: string | null } =>
  /[؀-ۿ]/.test(value) ? { textEn: null, textAr: value } : { textEn: value, textAr: null };

export const textOf = (item: {
  readonly textEn: string | null;
  readonly textAr: string | null;
}): string => item.textEn ?? item.textAr ?? '';
