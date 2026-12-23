import { labelForm } from './normalize.js';
import type { Field } from './types.js';

const WORDS: Readonly<Record<Field, readonly string[]>> = {
  number: [
    'dwg no',
    'dwg number',
    'drg no',
    'drg number',
    'drawing no',
    'drawing number',
    'sheet no',
    'sheet number',
    'document no',
    'document number',
    'رقم المخطط',
    'رقم الرسم',
    'رقم الرسمة',
    'رقم اللوحة',
  ],
  title: [
    'drawing title',
    'sheet title',
    'title',
    'drawing name',
    'sheet name',
    'عنوان المخطط',
    'عنوان اللوحة',
    'عنوان الرسم',
    'اسم المخطط',
    'اسم اللوحة',
  ],
  revision: [
    'rev',
    'rev no',
    'revision',
    'revision no',
    'المراجعة',
    'رقم المراجعة',
    'التعديل',
    'رقم التعديل',
    'الاصدار',
    'رقم الاصدار',
  ],
  scale: ['scale', 'scales', 'مقياس الرسم', 'المقياس', 'مقياس'],
  date: ['date', 'issue date', 'date of issue', 'تاريخ', 'التاريخ', 'تاريخ الاصدار'],
};

const BY_WORD: ReadonlyMap<string, Field> = new Map(
  Object.entries(WORDS).flatMap(([field, words]) =>
    words.map((word) => [labelForm(word), field as Field] as const),
  ),
);

/** Column headers that stand beside `REV` or `DATE` in a revision table. */
const COLUMNS = new Set(
  [
    'description',
    'by',
    'chk',
    'chkd',
    'checked',
    'app',
    'appd',
    'approved',
    'amendment',
    'amendments',
    'details',
    'الوصف',
    'البيان',
    'بواسطه',
  ].map(labelForm),
);

export const isColumnHeader = (text: string): boolean => COLUMNS.has(labelForm(text));

/** "SCALE @ A1" and "SCALE (A3)" are the label "scale". */
const PAPER = /\s*(?:@|\(|at )\s*a[0-4]\s*\)?$/;

const fieldOf = (part: string): Field | undefined =>
  BY_WORD.get(labelForm(part).replace(PAPER, ''));

export interface Label {
  readonly field: Field;
  /** What followed a colon in the same piece of text, if anything. */
  readonly inline: string;
}

/**
 * The label a piece of text is, or begins with. A bilingual label ("DRAWING No. / رقم المخطط") is
 * one label: every part has to mean the same field.
 */
export function labelIn(text: string): Label | undefined {
  const colon = text.search(/[:：]/);
  const head = colon > 0 ? text.slice(0, colon) : text;
  const inline = colon > 0 ? text.slice(colon + 1).trim() : '';
  // A colon between digits is a scale or a time, not a label's colon.
  if (colon > 0 && /\d$/.test(head)) return undefined;
  const parts = head.split(/[/|\\]| [-–] /).filter((part) => labelForm(part) !== '');
  const fields = new Set(parts.map(fieldOf));
  const [field] = fields;
  return fields.size === 1 && field !== undefined ? { field, inline } : undefined;
}
