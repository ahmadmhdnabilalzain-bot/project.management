/** One menu item's icon, drawn as the kit's icons are: 24 by 24, in the text's colour. */
import type { ReactNode } from 'react';
import type { IconComponent, IconProps } from '../../components/ui/icons';

export function menuIcon(children: ReactNode): IconComponent {
  return function MenuItemIcon({ className = 'size-5 shrink-0' }: IconProps) {
    return (
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
      >
        {children}
      </svg>
    );
  };
}
