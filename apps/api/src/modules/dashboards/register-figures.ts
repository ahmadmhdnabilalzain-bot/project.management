import type { RegisterWidget } from '@pm/contracts';

/** Which of the records a figure counts. */
export type Counted<Row> = (row: Row) => boolean;

/** The headline and the named figures over `rows`, in the order the figures are written. */
export function figuresOf<Row, Key extends string>(
  rows: readonly Row[],
  headline: Counted<Row>,
  figures: Readonly<Record<Key, Counted<Row>>>,
): RegisterWidget<Key> {
  const count = (counted: Counted<Row>): number => rows.filter(counted).length;
  return {
    value: count(headline),
    figures: (Object.keys(figures) as Key[]).map((key) => ({ key, value: count(figures[key]) })),
  };
}
