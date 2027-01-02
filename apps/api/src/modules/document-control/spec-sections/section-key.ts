/**
 * A section number without its spaces and dots: `09 30 13`, `09.30.13` and `093013` are one
 * section. The index, its file and a submittal's text are all compared by this key.
 */
import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

export const sectionKey = (sectionNo: string): string => sectionNo.replace(/[\s.]/g, '');

/** The same key in SQL; `\u00a0` is the no-break space that JavaScript counts as a space. */
export const sectionKeySql = (column: SQLWrapper): SQL =>
  sql`regexp_replace(${column}, '[\\s\\u00a0.]', '', 'g')`;
