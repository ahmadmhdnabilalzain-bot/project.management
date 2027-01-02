import type { IconProps } from '../../components/ui';

export const PayRunIcon = ({ className = 'size-5 shrink-0' }: IconProps) => (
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
    <path d="M3 7h18v11H3zM9.500 12.500a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0 -5 0M6 10v.01M18 15v.01" />
  </svg>
);
