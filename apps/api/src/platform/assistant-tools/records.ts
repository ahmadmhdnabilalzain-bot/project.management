/** What the tools of every module write the same way. */
import type { Bilingual, ToolRecord } from './tool.js';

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
