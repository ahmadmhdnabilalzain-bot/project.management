import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type KeyboardEvent } from 'react';

export interface ToolbarProps extends ComponentPropsWithoutRef<'div'> {
  /** Required: a toolbar is announced by its name. Pass translated text. */
  readonly label: string;
}

/**
 * One tab stop, with arrow keys inside (WAI-ARIA toolbar pattern). Arrows follow what is seen, so
 * they work the same in a page read from the right and across a group that does not mirror.
 */
export function Toolbar({ label, children, onKeyDown, onFocus, ...rest }: ToolbarProps) {
  const root = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLElement | null>(null);

  const items = () => [...(root.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? [])];
  const settle = () => {
    const all = items();
    if (!current.current || !all.includes(current.current)) current.current = all[0] ?? null;
    for (const item of all) item.tabIndex = item === current.current ? 0 : -1;
  };
  useLayoutEffect(settle);

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    const seen = items().sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x);
    const at = seen.indexOf(event.target as HTMLElement);
    const targets: Partial<Record<string, number>> = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      Home: 0,
      End: seen.length - 1,
    };
    const to = targets[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    seen.at(to % seen.length)?.focus();
  };

  return (
    <div
      {...rest}
      ref={root}
      role="toolbar"
      aria-label={label}
      onKeyDown={move}
      onFocus={(event) => {
        onFocus?.(event);
        current.current = event.target;
        settle();
      }}
    >
      {children}
    </div>
  );
}
