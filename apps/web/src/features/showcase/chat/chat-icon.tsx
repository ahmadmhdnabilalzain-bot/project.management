import type { IconComponent } from '../../../components/ui/icons';

/** Two speech bubbles, drawn like the menu's other icons. */
export const ChatIcon: IconComponent = ({ className = 'size-4 shrink-0' }) => (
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
    <path d="M4 5.5h11v8H9l-3.5 3v-3H4z" />
    <path d="M18 9.5h2v7h-1.5v2.5l-3-2.5H11" />
  </svg>
);
