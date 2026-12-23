/**
 * The typical floor as a simple plan with the snags pinned on it. A drawing keeps its own left and
 * right in every language, so only its words are translated.
 */
import { isSnagUnfixed } from './model.js';
import { localised } from './text.js';
import type { Room, Snag } from './types.js';

/** The pin's shape says the state as well as its colour does. */
export function PinMark({ status }: { readonly status: Snag['status'] }) {
  if (isSnagUnfixed(status)) {
    return <circle r="9" className="fill-critical stroke-surface" strokeWidth="2" />;
  }
  if (status === 'accepted') {
    return <circle r="7" className="fill-surface stroke-positive" strokeWidth="3" />;
  }
  return <path d="M0-11 10 8h-20z" className="fill-attention stroke-surface" strokeWidth="2" />;
}

export function FloorPlan({
  rooms,
  snags,
  language,
  label,
  pinLabel,
  selectedId,
  onSelect,
}: {
  readonly rooms: readonly Room[];
  readonly snags: readonly Snag[];
  readonly language: string;
  readonly label: string;
  readonly pinLabel: (snag: Snag) => string;
  readonly selectedId?: string | undefined;
  readonly onSelect?: (snag: Snag) => void;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="overflow-x-auto rounded-card border border-card-line bg-surface p-3"
    >
      <svg
        style={{ direction: 'ltr' }}
        viewBox="0 0 1000 550"
        className="w-full max-md:min-w-[640px]"
      >
        {rooms.map((room) => (
          <g key={room.id}>
            <rect
              x={room.x}
              y={room.y}
              width={room.w}
              height={room.h}
              className="fill-surface-2 stroke-text-muted"
              strokeWidth="2"
            />
            <text
              x={room.x + room.w / 2}
              y={room.y + room.h / 2 + 5}
              textAnchor="middle"
              className="fill-text-muted text-[17px]"
            >
              {localised(room, 'name', language)}
            </text>
          </g>
        ))}
        <rect
          x="14"
          y="14"
          width="972"
          height="522"
          className="fill-none stroke-text"
          strokeWidth="5"
        />
        {snags.map((snag) => (
          <g
            key={snag.id}
            transform={`translate(${String(snag.x)} ${String(snag.y)})`}
            role={onSelect ? 'button' : 'img'}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={pinLabel(snag)}
            aria-pressed={onSelect ? snag.id === selectedId : undefined}
            onClick={() => onSelect?.(snag)}
            onKeyDown={(event) => {
              if (onSelect && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                onSelect(snag);
              }
            }}
            className={onSelect ? 'cursor-pointer' : undefined}
          >
            {snag.id === selectedId && (
              <circle r="17" className="fill-none stroke-text" strokeWidth="2.5" />
            )}
            {/* A wider target than the mark, for a finger on a tablet. */}
            <circle r="14" className="fill-transparent" />
            <PinMark status={snag.status} />
          </g>
        ))}
      </svg>
    </div>
  );
}
