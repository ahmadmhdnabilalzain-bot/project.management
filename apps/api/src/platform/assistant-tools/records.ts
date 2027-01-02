/** What the tools of every module write the same way. */
import type { Bilingual, ToolRecord } from './tool.js';

/** The words for each filter of a tool: a filter added without them does not compile. */
export type FilterTexts<Args> = {
  readonly [Name in keyof Required<Args>]: (
    value: NonNullable<Args[Name]>,
  ) => Bilingual | undefined;
};

/**
 * What was looked at, naming every filter that narrowed it: "nothing recorded" must never be said
 * of more than was read (L-078). `undefined` words are for a value that narrows nothing.
 */
export function scopeOf<Args extends object>(
  base: Bilingual,
  texts: FilterTexts<Args>,
  args: Args,
): Bilingual {
  const named = (Object.keys(texts) as (keyof typeof texts)[]).flatMap((name) => {
    const value = args[name];
    const text = value === undefined || value === null ? undefined : texts[name](value);
    return text ? [text] : [];
  });
  if (named.length === 0) return base;
  return {
    en: `${base.en} (${named.map((text) => text.en).join(', ')})`,
    ar: `${base.ar} (${named.map((text) => text.ar).join('، ')})`,
  };
}

export const fact = (en: string, ar: string, value: string | null | undefined) =>
  value === null || value === undefined || value === ''
    ? []
    : [{ label: { en, ar } satisfies Bilingual, value }];

export const titleOf = (en: string | null, ar: string | null): string | undefined =>
  en ?? ar ?? undefined;

/** A record of a project as an answer names it: class S1, internal business data. */
export const projectRecord = (record: Omit<ToolRecord, 'dataClass'>): ToolRecord => ({
  ...record,
  dataClass: 'S1',
});
