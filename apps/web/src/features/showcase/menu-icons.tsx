/** The icons of the areas' menu items. Loaded with the menu, after the first screen. */
import type { ReactNode } from 'react';
import type { IconComponent, IconProps } from '../../components/ui/icons';

function icon(children: ReactNode): IconComponent {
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
export const MENU_ICONS = {
  board: icon(
    <>
      <path d="M4 4h16v16H4zM10 4v16M16 4v10" />
    </>,
  ),
  list: icon(
    <>
      <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
    </>,
  ),
  inspect: icon(
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m20 20-4.7-4.7M8 10.5l2 2 3.5-3.5" />
    </>,
  ),
  flag: icon(
    <>
      <path d="M5 21V4M5 4h12l-2.5 4L17 12H5" />
    </>,
  ),
  minutes: icon(
    <>
      <path d="M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h5" />
    </>,
  ),
  tasks: icon(
    <>
      <path d="m4 7 2 2 3-4M4 16l2 2 3-4M13 7h7M13 16h7" />
    </>,
  ),
  send: icon(
    <>
      <path d="M21 3 10 14M21 3l-7 18-4-7-7-4z" />
    </>,
  ),
  question: icon(
    <>
      <path d="M4 4h16v12H9l-5 4zM10 8.5a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6 1v.3M12 14h.01" />
    </>,
  ),
  transmittal: icon(
    <>
      <path d="M4 8h14l-3-3M20 16H6l3 3" />
    </>,
  ),
  letter: icon(
    <>
      <path d="M3 6h18v12H3zM3 7l9 7 9-7" />
    </>,
  ),
  gavel: icon(
    <>
      <path d="m13 4 7 7M11 6l7 7M12 9 4 17l3 3 8-8M13 21h8" />
    </>,
  ),
  handover: icon(
    <>
      <circle cx="8" cy="8" r="4" />
      <path d="m11 11 9 9M17 17l3-3M14 14l2-2" />
    </>,
  ),
  calendar: icon(
    <>
      <path d="M4 5h16v15H4zM4 10h16M8 3v4M16 3v4" />
    </>,
  ),
  swatch: icon(
    <>
      <path d="M4 4h7v13a3.5 3.5 0 0 1-7 0zM11 9l5-4 4 5-9 9M7.5 17h.01M13 20h7v-6" />
    </>,
  ),
  truck: icon(
    <>
      <path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" />
      <circle cx="7" cy="18" r="1.5" />
      <circle cx="17" cy="18" r="1.5" />
    </>,
  ),
  boxes: icon(
    <>
      <path d="M3 13h8v8H3zM13 13h8v8h-8zM8 3h8v8H8z" />
    </>,
  ),
  hourglass: icon(
    <>
      <path d="M6 3h12M6 21h12M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9" />
    </>,
  ),
  budget: icon(
    <>
      <path d="M4 7h15v13H4zM4 7l11-4v4M15 13.5h4" />
    </>,
  ),
  contract: icon(
    <>
      <path d="M6 3h12v18H6zM9 8h6M9 12h6M9 17c1-2 2 1 3-1s1 1 3 0" />
    </>,
  ),
  receipt: icon(
    <>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />
    </>,
  ),
  variation: icon(
    <>
      <path d="M12 4v8M8 8h8M8 18h8" />
      <path d="M4 3h16v18H4z" />
    </>,
  ),
  shield: icon(
    <>
      <path d="M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6z" />
    </>,
  ),
  fine: icon(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6M12 16.5h.01" />
    </>,
  ),
  ruler: icon(
    <>
      <path d="m3 16 13-13 5 5L8 21zM7 12l2 2M10 9l2 2M13 6l2 2" />
    </>,
  ),
  coins: icon(
    <>
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6v12c0 1.7 3.600 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.600 3 8 3s8-1.3 8-3" />
    </>,
  ),
  link: icon(
    <>
      <path d="M10 14 14 10M8 12l-3 3a3 3 0 0 0 4 4l3-3M16 12l3-3a3 3 0 0 0-4-4l-3 3" />
    </>,
  ),
  cart: icon(
    <>
      <path d="M3 4h3l2.5 11h10L21 8H7" />
      <circle cx="10" cy="19" r="1.5" />
      <circle cx="17" cy="19" r="1.5" />
    </>,
  ),
  hardhat: icon(
    <>
      <path d="M3 17h18v3H3zM5 17v-3a7 7 0 0 1 14 0v3M10 7.5V12M14 7.5V12" />
    </>,
  ),
  building: icon(
    <>
      <path d="M5 21V4h10v17M15 9h4v12M3 21h18M8 8h4M8 12h4M8 16h4" />
    </>,
  ),
  team: icon(
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20c0-3.5 2.5-5.5 6-5.5s6 2 6 5.5M16 5.5a3 3 0 0 1 0 5.5M18 15c2 .8 3 2.5 3 5" />
    </>,
  ),
  orgchart: icon(
    <>
      <path d="M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4" />
    </>,
  ),
  idcard: icon(
    <>
      <path d="M3 5h18v14H3zM14 10h4M14 14h4" />
      <circle cx="8.5" cy="10.5" r="2" />
      <path d="M5.5 16c.5-2 5.5-2 6 0" />
    </>,
  ),
  fingerprint: icon(
    <>
      <path d="M6 10a6 6 0 0 1 12 0v3M9 20c1-2 1-6 1-10a2 2 0 0 1 4 0c0 4 0 7-1 11M6 14c0 2-.5 3.5-1 4.5M17.5 16.5c-.2 1.5-.5 2.5-.8 3.5" />
    </>,
  ),
  expiry: icon(
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l3 2M9 2h6" />
    </>,
  ),
  rosette: icon(
    <>
      <circle cx="12" cy="9" r="6" />
      <path d="m9.5 9 2 2 3-3.5M8.5 14 7 21l5-2.5 5 2.5-1.5-7" />
    </>,
  ),
  flask: icon(
    <>
      <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 15h9" />
    </>,
  ),
  cube: icon(
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5 12 12l8-4.5M12 12v9" />
    </>,
  ),
  pin: icon(
    <>
      <path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </>,
  ),
  cross: icon(
    <>
      <path d="M9 4h6v5h5v6h-5v5H9v-5H4V9h5z" />
    </>,
  ),
  permit: icon(
    <>
      <path d="M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5zM12 15v3" />
    </>,
  ),
  megaphone: icon(
    <>
      <path d="M4 10v4h3l9 5V5l-9 5zM19 9.5a3.5 3.5 0 0 1 0 5M8 14l1 6h3" />
    </>,
  ),
  eye: icon(
    <>
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" />
      <circle cx="12" cy="12" r="3" />
    </>,
  ),
  triangle: icon(
    <>
      <path d="M12 4 2.5 20h19zM12 10v4M12 17h.01" />
    </>,
  ),
  phone: icon(
    <>
      <path d="M6 3h4l2 5-2.5 1.5a11 11 0 0 0 5 5L16 12l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z" />
    </>,
  ),
  gantt: icon(
    <>
      <path d="M4 4v16h16M7 7h7M10 11.5h8M8 16h6" />
    </>,
  ),
  chart: icon(
    <>
      <path d="M4 4v16h16M7 15l4-5 3 3 5-7" />
    </>,
  ),
  diary: icon(
    <>
      <path d="M7 3h12v18H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM5 17h14M10 8h5M10 12h5" />
    </>,
  ),
  crane: icon(
    <>
      <path d="M6 21V4h2M3 21h7M6 4h15l-13 5M17 4v7M17 11a1.5 1.5 0 1 1-1.5 1.5" />
    </>,
  ),
  weather: icon(
    <>
      <path d="M8 18h10a3.5 3.5 0 0 0 .5-7A6 6 0 0 0 7 12.5 2.8 2.8 0 0 0 8 18zM6 4v1.5M2.5 7.5 4 8M9.5 6.5 10.5 5.5" />
    </>,
  ),
  overview: icon(
    <>
      <path d="M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z" />
    </>,
  ),
  design: icon(
    <>
      <path d="m4 20 1-4L16 5l3 3L8 19zM14 7l3 3M4 4h6v3H4z" />
    </>,
  ),
  tender: icon(
    <>
      <path d="M3 4h8l10 10-7 7L4 11V4z" />
      <circle cx="8" cy="8" r="1.5" />
    </>,
  ),
} as const;

export type MenuIconName = keyof typeof MENU_ICONS;
