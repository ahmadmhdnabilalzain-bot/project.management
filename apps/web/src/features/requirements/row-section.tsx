import { useEffect, useRef, type ReactNode } from 'react';
import { Button, Heading, SECTION_HEADING_LEVEL } from '../../components/ui';

/**
 * A list of rows under a heading, each row a `fieldset`. When a row goes, its button goes with it,
 * so the focus moves to the row that took its place, or to the add button.
 */
export function RowSection<Row extends { readonly key: string }>({
  heading,
  add,
  rows,
  onAdd,
  children,
  row,
}: {
  readonly heading: string;
  readonly add: string;
  readonly rows: readonly Row[];
  readonly onAdd: () => void;
  /** What stands between the heading and the rows. */
  readonly children?: ReactNode;
  readonly row: (row: Row, index: number) => ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const keys = useRef(rows.map(({ key }) => key));

  useEffect(() => {
    const before = keys.current;
    keys.current = rows.map(({ key }) => key);
    if (rows.length >= before.length) return;
    const gone = before.findIndex((key) => !keys.current.includes(key));
    const next = list.current
      ?.querySelectorAll('fieldset')
      [gone]?.querySelector<HTMLElement>('input, select, textarea');
    (next ?? addButton.current)?.focus();
  }, [rows]);

  return (
    <section className="flex flex-col gap-3">
      <Heading level={SECTION_HEADING_LEVEL}>{heading}</Heading>
      {children}
      <div ref={list} className="flex flex-col gap-3">
        {rows.map(row)}
      </div>
      <div>
        <Button ref={addButton} variant="secondary" onClick={onAdd}>
          {add}
        </Button>
      </div>
    </section>
  );
}
