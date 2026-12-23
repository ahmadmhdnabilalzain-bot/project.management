import type { ReactNode } from 'react';
import type { Tool } from './tools';

function Svg({ children }: { readonly children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-5 shrink-0"
    >
      {children}
    </svg>
  );
}

export const TOOL_ICONS: Record<Tool, ReactNode> = {
  pan: (
    <Svg>
      <path d="M8 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5.5a1.5 1.5 0 0 1 3 0V13v-3a1.5 1.5 0 0 1 3 0v5a6 6 0 0 1-6 6h-2c-2 0-3-1-4.500-3L4 14.500a1.600 1.600 0 0 1 2.500-2z" />
    </Svg>
  ),
  select: (
    <Svg>
      <path d="m6 3 12 9-5.500 1L15 20l-3 1-2.500-7L6 17z" />
    </Svg>
  ),
  pen: (
    <Svg>
      <path d="M4 20l1-4L16.500 4.500a2.100 2.100 0 0 1 3 3L8 19zM14.500 6.500l3 3" />
    </Svg>
  ),
  highlight: (
    <Svg>
      <path d="m9 14 7.500-10 4 3L13 17l-3 .500-1.500-1.200zM9 14l-3 4h4l.500-.700M3 21h18" />
    </Svg>
  ),
  rectangle: (
    <Svg>
      <path d="M4 6h16v12H4z" />
    </Svg>
  ),
  cloud: (
    <Svg>
      <path d="M7 18a3 3 0 0 1-1.500-5.600A3 3 0 0 1 7.500 7.500a3.500 3.500 0 0 1 6-1.500 3.500 3.500 0 0 1 5 2.500 3 3 0 0 1 0 5.500A3 3 0 0 1 16 18a3.200 3.200 0 0 1-4.500.300A3.200 3.200 0 0 1 7 18z" />
    </Svg>
  ),
  arrow: (
    <Svg>
      <path d="M5 19 19 5M10 5h9v9" />
    </Svg>
  ),
  text: (
    <Svg>
      <path d="M5 7V5h14v2M12 5v14M9 19h6" />
    </Svg>
  ),
  comment: (
    <Svg>
      <path d="M4 5h16v11H11l-5 4v-4H4zM12 8v5M9.500 10.500h5" />
    </Svg>
  ),
};

export const UndoIcon = () => (
  <Svg>
    <path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2" transform="translate(0 -2)" />
  </Svg>
);
export const RedoIcon = () => (
  <Svg>
    <path d="m15 7 5 5-5 5M20 12H9a5 5 0 0 0 0 10h2" transform="translate(0 -2)" />
  </Svg>
);
export const TrashIcon = () => (
  <Svg>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
  </Svg>
);
export const PencilIcon = () => (
  <Svg>
    <path d="M4 20l1-4L16.500 4.500a2.100 2.100 0 0 1 3 3L8 19z" />
  </Svg>
);
