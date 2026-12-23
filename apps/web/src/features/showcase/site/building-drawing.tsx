/**
 * The tower as it stands, drawn in an oblique view with the proportions of the elevations
 * (39.5 m wide, 17.75 m deep, 3.6 m a floor). A picture only: the floor list beside it holds the
 * same facts as text and the keyboard.
 */
import { cx } from '../../../components/ui/class-names';
import type { FloorState, Level, Stage } from './model/building';

export const STAGE_FILL: Readonly<Record<Stage, string>> = {
  notStarted: 'fill-surface-2',
  frame: 'fill-chart-6',
  blockwork: 'fill-chart-4',
  windows: 'fill-chart-3',
  services: 'fill-chart-2',
  finishes: 'fill-chart-1',
};

const WIDTH = 395;
const DEPTH_X = 92;
const DEPTH_Y = -53;
const PODIUM = 34;
const HEIGHT: Partial<Record<Level, number>> = { GF: 42, P1: 30, RF: 16 };
const heightOf = (level: Level) => HEIGHT[level] ?? 36;

/** The six grid lines of the south face, in tenths of a metre. */
const GRID = [0, 72, 144, 251, 323, 395];
/** Window openings of one floor: two to a flat, and the two stairs. */
const WINDOWS = [
  [7, 24],
  [45, 18],
  [79, 24],
  [117, 18],
  [152, 15],
  [228, 15],
  [258, 24],
  [296, 18],
  [330, 24],
  [368, 18],
] as const;

const side = (x: number, y: number, h: number) =>
  `M${x} ${y} l${DEPTH_X} ${DEPTH_Y} v${-h} l${-DEPTH_X} ${-DEPTH_Y} z`;

interface FloorProps {
  readonly floor: FloorState;
  /** The floor's lower edge. */
  readonly y: number;
  readonly isSelected: boolean;
  readonly onSelect: () => void;
}

function Floor({ floor, y, isSelected, onSelect }: FloorProps) {
  const { level, stage, done } = floor;
  const h = heightOf(level);
  const top = y - h;
  const out = level === 'P1' || level === 'GF' || level === 'B1' ? PODIUM : 0;
  const x = -out;
  const w = WIDTH + 2 * out;
  const fill = STAGE_FILL[stage];
  const walls = Math.round(done.blockwork * (GRID.length - 1));
  const glazed = Math.round(done.windows * WINDOWS.length);
  const isFlats = level.startsWith('L');
  return (
    <g onClick={onSelect} className="cursor-pointer" data-level={level} data-stage={stage}>
      {/* The body: tinted by the stage, the side face in shade. */}
      <rect x={x} y={top} width={w} height={h} className="fill-raised" />
      <rect x={x} y={top} width={w} height={h} className={fill} opacity={0.3} />
      <path d={side(x + w, y, h)} className="fill-raised" />
      <path d={side(x + w, y, h)} className={fill} opacity={0.6} />
      <path d={side(x + w, y, h)} className="fill-ink" opacity={0.08} />
      {/* Blockwork: the bays that are built up. */}
      {GRID.slice(0, walls).map((at, i) => (
        <rect
          key={at}
          x={at + 3}
          y={top + 7}
          width={(GRID[i + 1] ?? WIDTH) - at - 6}
          height={h - 10}
          className={fill}
          opacity={0.45}
        />
      ))}
      {isFlats &&
        WINDOWS.map(([at, width], i) => (
          <rect
            key={at}
            x={at}
            y={top + 12}
            width={width}
            height={h - 19}
            className={cx(
              'stroke-ink',
              i < glazed ? 'fill-chart-3' : i < walls * 2 ? 'fill-surface-2' : 'fill-none',
            )}
            strokeWidth={0.6}
            strokeOpacity={i < glazed || i < walls * 2 ? 0.55 : 0}
          />
        ))}
      {/* Columns of the frame and the slab above. */}
      {done.frame > 0 &&
        level !== 'RF' &&
        GRID.map((at) => (
          <rect
            key={at}
            x={at - 2}
            y={top}
            width={4}
            height={h}
            className="fill-ink"
            opacity={0.28}
          />
        ))}
      {done.services > 0 && level !== 'RF' && (
        <path
          d={`M${x + 6} ${top + 8} h${(w - 12) * done.services}`}
          className="stroke-chart-2 fill-none"
          strokeWidth={2.5}
          strokeDasharray="10 3"
        />
      )}
      <rect x={x} y={top} width={w} height={4} className={fill} />
      <path d={`M${x} ${top} h${w} l${DEPTH_X} ${DEPTH_Y}`} className="fill-none stroke-ink" />
      <path
        d={`M${x} ${y} V${top} M${x + w} ${y} V${top} m${DEPTH_X} ${DEPTH_Y} v${h}`}
        className="fill-none stroke-ink"
        strokeWidth={0.8}
      />
      {isSelected && (
        <path
          d={`M${x} ${y} h${w} l${DEPTH_X} ${DEPTH_Y} v${-h} l${-DEPTH_X} ${-DEPTH_Y} h${-w} z`}
          className="fill-none stroke-now"
          strokeWidth={5}
          strokeLinejoin="round"
        />
      )}
    </g>
  );
}

export function BuildingDrawing({
  floors,
  selected,
  onSelect,
}: {
  readonly floors: readonly FloorState[];
  readonly selected: Level;
  readonly onSelect: (level: Level) => void;
}) {
  const ground = heightOf('B1');
  // The lower edge of each floor, counted up from the ground; the basement lies below it.
  const bottoms = floors.map((floor, i) =>
    floor.level === 'B1'
      ? ground
      : -floors.slice(1, i).reduce((sum, below) => sum + heightOf(below.level), 0),
  );
  const roof = bottoms[floors.length - 1] ?? 0;
  const roofTop = roof - heightOf('RF');
  const top = roofTop + DEPTH_Y - 24;
  const left = -PODIUM - 24;
  const width = WIDTH + 2 * PODIUM + DEPTH_X + 48;
  const chosen = floors.findIndex((floor) => floor.level === selected);
  const floorAt = (i: number) => {
    const floor = floors[i];
    return (
      floor && (
        <Floor
          key={floor.level}
          floor={floor}
          y={bottoms[i] ?? 0}
          isSelected={i === chosen}
          onSelect={() => {
            onSelect(floor.level);
          }}
        />
      )
    );
  };
  return (
    // Left and right are those of the building, not of the language.
    <svg
      viewBox={`${left} ${top} ${width} ${ground - top + 14}`}
      className="mx-auto block h-auto max-h-[40rem] w-full"
      aria-hidden="true"
      focusable="false"
      direction="ltr"
    >
      <rect x={left} y={0} width={width} height={ground + 14} className="fill-shade" />
      {floors.map((_, i) => floorAt(i))}
      <path d={`M${left} 0 H${-PODIUM}`} className="stroke-ink" strokeWidth={2} />
      <path d={`M${WIDTH + PODIUM} 0 H${left + width}`} className="stroke-ink" strokeWidth={2} />
      {/* The roof: its slab, the parapet and the plant still to come. */}
      <path
        d={`M0 ${roofTop} h${WIDTH} l${DEPTH_X} ${DEPTH_Y} h${-WIDTH} z`}
        className="fill-surface-2 stroke-ink"
        strokeWidth={0.8}
      />
      {[60, 150, 270].map((at) => (
        <path
          key={at}
          d={`M${at + 28} ${roofTop - 16} h52 v-16 h-52 z m52 0 l22 -13 v-16 l-22 13 m22 -13 h-52 l-22 13`}
          className="fill-none stroke-ink"
          strokeDasharray="4 3"
          strokeWidth={0.8}
          opacity={0.6}
        />
      ))}
      {/* The chosen floor's outline again, above the floors that stand on it. */}
      {chosen >= 0 && (
        <path
          d={`M${selected.startsWith('L') || selected === 'RF' ? 0 : -PODIUM} ${bottoms[chosen] ?? 0} h${
            selected.startsWith('L') || selected === 'RF' ? WIDTH : WIDTH + 2 * PODIUM
          } l${DEPTH_X} ${DEPTH_Y}`}
          className="fill-none stroke-now"
          strokeWidth={4}
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
