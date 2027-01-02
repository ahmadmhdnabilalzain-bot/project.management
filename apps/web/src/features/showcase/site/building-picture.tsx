/**
 * The tower as it stands: a rendered picture with one shape over each floor, so a floor can be
 * chosen on it. A picture only: the floor list beside it holds the same facts as text and the
 * keyboard.
 *
 * `building-floors.json` is each floor's outline in the picture's own coordinates, projected from
 * the camera that rendered it. A new picture keeps that framing, or brings its outlines with it.
 */
import { cx } from '../../../components/ui/class-names';
import picture from '../../../pictures/tower.webp';
import outlines from './building-floors.json';
import type { FloorState, Level } from './model/building';

const POINTS: Readonly<Record<Level, readonly (readonly number[])[]>> = outlines.floors;
const pointsOf = (level: Level) => POINTS[level].map((point) => point.join(',')).join(' ');

export function BuildingPicture({
  floors,
  selected,
  onSelect,
}: {
  readonly floors: readonly FloorState[];
  readonly selected: Level;
  readonly onSelect: (level: Level) => void;
}) {
  return (
    // Left and right are those of the building, not of the language.
    <div dir="ltr" className="relative overflow-hidden rounded-card border border-card-line">
      <img
        src={picture}
        width={1400}
        height={933}
        loading="lazy"
        alt=""
        className="block h-auto w-full"
      />
      <svg
        viewBox={`0 0 ${String(outlines.width)} ${String(outlines.height)}`}
        className="absolute inset-0 size-full"
        aria-hidden="true"
        focusable="false"
      >
        {floors.map(({ level, stage }) => (
          <polygon
            key={level}
            points={pointsOf(level)}
            data-level={level}
            data-stage={stage}
            onClick={() => {
              onSelect(level);
            }}
            className={cx(
              'cursor-pointer fill-transparent',
              level !== selected && 'hover:fill-now/25',
            )}
          />
        ))}
        {/* The chosen floor, above its neighbours; the dark edge keeps the yellow one clear. */}
        <g
          data-chosen={selected}
          className="pointer-events-none"
          strokeLinejoin="round"
          fill="none"
        >
          <polygon
            points={pointsOf(selected)}
            className="stroke-markup-5"
            strokeWidth={5}
            vectorEffect="non-scaling-stroke"
          />
          <polygon
            points={pointsOf(selected)}
            className="fill-now/30 stroke-now"
            strokeWidth={2.5}
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </svg>
    </div>
  );
}
