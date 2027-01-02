import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './button';
import { MoreIcon } from './icons';
import { IconButton } from './icon-button';
import { useDismissible } from './use-dismissible';

export interface Action {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly onSelect: () => void;
}

/**
 * The actions of one record behind one button: a disclosure, so Tab moves through them as through
 * any buttons. The button keeps the focus when the list closes.
 */
export function ActionMenu({
  label,
  actions,
  align = 'end',
}: {
  /** Names the record, as in "Actions for Amal": several of these stand on one page. */
  readonly label: string;
  readonly actions: readonly Action[];
  readonly align?: 'start' | 'end';
}) {
  const { isOpen, toggle, close, containerRef, triggerRef } = useDismissible();
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);

  // Inside a scrolling list the panel may open below what is in view.
  useEffect(() => {
    const element = panel.current;
    // Absent where there is no layout.
    if (isOpen && element && 'scrollIntoView' in Element.prototype) {
      element.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <IconButton
        ref={triggerRef}
        label={label}
        icon={<MoreIcon className="size-6 shrink-0" />}
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={toggle}
      />
      {isOpen && (
        <div
          ref={panel}
          id={panelId}
          className={`absolute top-full z-10 min-w-48 rounded-panel border border-card-line bg-raised p-1 shadow-elev-2 ${
            align === 'end' ? 'end-0' : 'start-0'
          }`}
        >
          {actions.map((action) => (
            <Button
              key={action.label}
              variant="ghost"
              className="w-full justify-start gap-2 whitespace-nowrap"
              onClick={() => {
                close();
                triggerRef.current?.focus();
                action.onSelect();
              }}
            >
              {action.icon}
              {action.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
