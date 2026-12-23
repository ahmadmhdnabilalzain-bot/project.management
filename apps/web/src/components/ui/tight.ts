/** A date, a tag or a number breaks badly: "30 Dec / 2026", "TC- / 01". */
const TIGHT =
  /^(\d{1,2} \p{L}+\.? \d{4}|(?=[\d./-]*\p{Lu})[\p{Lu}\d]+(?:[-./][\p{Lu}\d]+)+|[+−-]?\d[\d.,%]*(?: \p{L}+)?)$/u;

export const isTight = (text: string): boolean => TIGHT.test(text.trim().replace(/\s+/g, ' '));

/** A ref for a cell: what it shows that must stay whole gets no line break. Words may still wrap. */
export function keepTight(cell: HTMLElement | null): void {
  if (!cell) return;
  for (const part of [cell, ...cell.querySelectorAll<HTMLElement>('a, bdi, p, span, time')]) {
    if (isTight(part.textContent)) part.style.whiteSpace = 'nowrap';
  }
}
