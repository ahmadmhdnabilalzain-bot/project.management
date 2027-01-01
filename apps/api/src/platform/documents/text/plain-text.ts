/** A run of text as a library gives it, and whether a line or paragraph ends after it. */
export interface TextRun {
  readonly str: string;
  readonly hasEOL: boolean;
}

/** Presentation forms of Arabic and ligatures become ordinary letters; spaces are made single. */
export function plainText(items: readonly TextRun[]): string {
  return items
    .map((item) => `${item.str}${item.hasEOL ? ' ' : ''}`)
    .join('')
    .normalize('NFKC')
    .replaceAll(/[\s\p{Cc}]+/gu, ' ')
    .trim();
}
