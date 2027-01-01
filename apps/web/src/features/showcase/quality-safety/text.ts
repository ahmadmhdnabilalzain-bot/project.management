/** The demo records carry their Arabic beside the English: `title` and `title_ar`. */
export function localised<Field extends string>(
  record: Readonly<Partial<Record<Field | `${Field}_ar`, string | null>>>,
  field: Field,
  language: string,
): string {
  const arabic = language.startsWith('ar') ? record[`${field}_ar`] : null;
  return arabic ?? record[field] ?? '';
}
