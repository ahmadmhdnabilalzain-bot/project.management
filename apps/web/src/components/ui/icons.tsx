import type { ComponentType, ReactNode } from 'react';

export interface IconProps {
  readonly className?: string;
}

/** A nav entry or button gives an icon as a component, so the kit sizes and hides it consistently. */
export type IconComponent = ComponentType<IconProps>;

function Svg({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className: string;
}) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {children}
    </svg>
  );
}

/** Opacity of the inactive sort arrow. */
const DIMMED = 0.3;
const small = 'size-5 shrink-0';
const large = 'size-10 shrink-0';

export function HomeIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 11 12 3l9 8" />
      <path d="M5 10v10h14V10" />
    </Svg>
  );
}

export function PulseIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 12h4l3-8 4 16 3-8h4" />
    </Svg>
  );
}

export function ClipboardCheckIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M9 4h6v3H9zM9 5H6v15h12V5h-3" />
      <path d="m9 14 2 2 4-4" />
    </Svg>
  );
}

/** A drawing sheet with its title block. */
export function SheetIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 4h18v16H3z" />
      <path d="M14 20v-6h7M7 8h6M7 12h3" />
    </Svg>
  );
}

/** A sheet sent off and checked: what goes to review. */
export function SubmittalIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M14 3v5h5M9 15l2 2 4-4" />
    </Svg>
  );
}

export function NoticeIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 6h16v12H4z" />
      <path d="m4 7 8 6 8-6" />
    </Svg>
  );
}

export function SubcontractIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 3h9l4 4v6" />
      <path d="M5 3v18h6" />
      <path d="M14 17h7M17 14l-3 3 3 3" />
    </Svg>
  );
}

export function ContractIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 3h10l4 4v14H5z" />
      <path d="M9 9h4M9 13h6M9 17c1-2 2 1 3-.5s2 .5 3 0" />
    </Svg>
  );
}

/** Lines of a bill: numbers, words and a total under a rule. */
export function BillIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 4h16v16H4z" />
      <path d="M8 8h.01M11 8h5M8 12h.01M11 12h5M11 16h5" />
    </Svg>
  );
}

/** A bill with its lines: a payment claim. */
export function ClaimIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z" />
      <path d="M9 8h6M9 12h6" />
    </Svg>
  );
}

export function RfiIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 5h16v11H9l-5 4z" />
      <path d="M10 9.5a2 2 0 1 1 2.7 1.9c-.5.2-.7.6-.7 1.1M12 14.5v.01" />
    </Svg>
  );
}

export function BellIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M18 9a6 6 0 0 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9" />
      <path d="M10 20a2.2 2.2 0 0 0 4 0" />
    </Svg>
  );
}

export function BuildingIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 21V4h9v17" />
      <path d="M14 9h5v12" />
      <path d="M3 21h18M8 8h3M8 12h3M8 16h3" />
    </Svg>
  );
}

export function PersonIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1-4 4-6 8-6s7 2 8 6" />
    </Svg>
  );
}

export function ResponsibilityIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21c1-4 4-6 7-6 1.4 0 2.7.4 3.8 1.1" />
      <path d="m14 18 3 3 5-6" />
    </Svg>
  );
}

export function ProgressIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 4v16h16" />
      <path d="M7 16c4 0 5-9 12-9" />
    </Svg>
  );
}

export function CheckIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m5 12 5 5 9-10" />
    </Svg>
  );
}

export function CloseIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  );
}

/** Points toward the inline end (right in LTR). Add `rtl:-scale-x-100` where the direction carries meaning. */
export function ChevronIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  );
}

export function PlusIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

export function MinusIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 12h14" />
    </Svg>
  );
}

export function ChevronDownIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

export function MoreIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />
    </Svg>
  );
}

export function MenuIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </Svg>
  );
}

export function SortIcon({
  direction,
  className = 'size-4 shrink-0',
}: IconProps & { readonly direction: 'ascending' | 'descending' | 'none' }) {
  return (
    <Svg className={className}>
      <path d="m8 9 4-4 4 4" opacity={direction === 'descending' ? DIMMED : 1} />
      <path d="m8 15 4 4 4-4" opacity={direction === 'ascending' ? DIMMED : 1} />
    </Svg>
  );
}

export function InboxIcon({ className = large }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 13 6 5h12l2 8" />
      <path d="M4 13v6h16v-6h-5l-1 2h-4l-1-2z" />
    </Svg>
  );
}

export function AlertIcon({ className = large }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 3 2 20h20z" />
      <path d="M12 10v4M12 17h.01" />
    </Svg>
  );
}

export function WeatherIcon({ className = large }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M7 19h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 10.5 4.3 4.3 0 0 0 7 19z" />
    </Svg>
  );
}

export function SlidersIcon({ className = large }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <path d="M16 5v4M8 15v4" />
    </Svg>
  );
}

export function SpinnerIcon({ className = 'size-4 shrink-0 motion-safe:animate-spin' }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 3a9 9 0 1 0 9 9" />
    </Svg>
  );
}

export function CalendarIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 5h14v15H5zM5 10h14" />
      <path d="M8 3v4M16 3v4" />
    </Svg>
  );
}

/** Four corners pulled apart: fill the window. */
export function ExpandIcon({ className = small }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
    </Svg>
  );
}
