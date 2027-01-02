import type { IconProps } from '../../components/ui';

function Drawing({ d, className = 'size-5 shrink-0' }: IconProps & { readonly d: string }) {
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
      <path d={d} />
    </svg>
  );
}

export const StaffPapersIcon = (props: IconProps) => (
  <Drawing
    {...props}
    d="M4 5h16v14H4zM8 10a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M7 16c1-3 5-3 6 0M15 10h3M15 14h3"
  />
);
export const CompanyPapersIcon = (props: IconProps) => (
  <Drawing {...props} d="M5 21V4h9v17M14 9h5v12H3M8 8h3M8 12h3M8 16h3" />
);
export const CasesIcon = (props: IconProps) => (
  <Drawing {...props} d="M4 8h16v12H4zM9 8V5h6v3M4 13h16" />
);
export const ExpiryIcon = (props: IconProps) => (
  <Drawing {...props} d="M12 7v5l3 2M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
);
