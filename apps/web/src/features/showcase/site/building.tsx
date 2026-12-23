/** The building today: the picture of the tower, its floors as a list, and the work of the chosen floor. */
import { useRef, useState, type KeyboardEvent } from 'react';
import { Card } from '../../../components/ui/card';
import { cx } from '../../../components/ui/class-names';
import { RecordLink, StatusPill } from '../ui';
import { BuildingPicture } from './building-picture';
import { floorStates, STAGES, type FloorState, type Level, type Stage } from './model/building';
import type { Site } from './page';
import { STATE_TONE, stateOf } from './state';

const SWATCH: Readonly<Record<Stage, string>> = {
  notStarted: 'border border-dashed border-border bg-surface-2',
  frame: 'bg-chart-6',
  blockwork: 'bg-chart-4',
  windows: 'bg-chart-3',
  services: 'bg-chart-2',
  finishes: 'bg-chart-1',
};

function Swatch({ stage }: { readonly stage: Stage }) {
  return <span aria-hidden="true" className={cx('size-3 shrink-0 rounded-sm', SWATCH[stage])} />;
}

/** The floor shown first: the highest of those furthest on, where the most is going on. */
function firstChoice(floors: readonly FloorState[]): Level {
  const furthest = Math.max(...floors.map((f) => STAGES.indexOf(f.stage)));
  return [...floors].reverse().find((f) => STAGES.indexOf(f.stage) === furthest)?.level ?? 'L1';
}

function FloorList({
  site,
  floors,
  selected,
  onSelect,
}: {
  readonly site: Site;
  readonly floors: readonly FloorState[];
  readonly selected: Level;
  readonly onSelect: (level: Level) => void;
}) {
  const { t } = site;
  const list = useRef<HTMLUListElement>(null);
  // Top of the building first, as in the picture.
  const rows = [...floors].reverse();
  const move = (event: KeyboardEvent, index: number) => {
    const to =
      event.key === 'ArrowUp'
        ? index - 1
        : event.key === 'ArrowDown'
          ? index + 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? rows.length - 1
              : undefined;
    const row = to === undefined ? undefined : rows[to];
    if (to === undefined || !row) return;
    event.preventDefault();
    onSelect(row.level);
    list.current?.querySelectorAll('button')[to]?.focus();
  };
  return (
    <ul
      ref={list}
      aria-label={t('building.floors')}
      className="columns-2 gap-x-3 xl:columns-1 xl:self-center"
    >
      {rows.map((floor, index) => (
        <li key={floor.level} className="break-inside-avoid pb-px">
          <button
            type="button"
            aria-pressed={floor.level === selected}
            tabIndex={floor.level === selected ? 0 : -1}
            onClick={() => {
              onSelect(floor.level);
            }}
            onKeyDown={(event) => {
              move(event, index);
            }}
            className={cx(
              'flex min-h-8 w-full items-center gap-2 rounded-control border px-2 text-start text-sm',
              floor.level === selected
                ? 'border-ink bg-now-soft font-medium'
                : 'border-transparent hover:bg-surface-2',
            )}
          >
            <Swatch stage={floor.stage} />
            <span className="whitespace-nowrap">{t(`floor.${floor.level}`)}</span>
            <span className="ms-auto text-text-muted">{t(`building.stage.${floor.stage}`)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function FloorWork({ site, floor }: { readonly site: Site; readonly floor: FloorState }) {
  const { t, nameIn, percent } = site;
  return (
    <section aria-live="polite" className="flex flex-col gap-2 border-t border-divider pt-3">
      <h3 className="font-medium">{t('building.work', { floor: t(`floor.${floor.level}`) })}</h3>
      {floor.activities.length === 0 ? (
        <p className="text-sm text-text-muted">{t('building.none')}</p>
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-x-6 text-sm xl:grid-cols-[repeat(2,minmax(0,1fr))]">
          {floor.activities.map((a) => (
            <li
              key={a.id}
              className="flex items-center justify-between gap-2 border-b border-divider py-1.5"
            >
              <span className="min-w-0">
                <RecordLink to={`site/programme/${a.id}`}>{nameIn(a)}</RecordLink>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <bdi className="tabular-nums">{percent(a.progress_pct, 0)}</bdi>
                <StatusPill tone={STATE_TONE[stateOf(a)]}>{t(`state.${stateOf(a)}`)}</StatusPill>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Building({ site }: { readonly site: Site }) {
  const { t, activities, format, planDate } = site;
  const floors = floorStates(activities);
  const [chosen, setChosen] = useState<Level>();
  const selected = chosen ?? firstChoice(floors);
  const floor = floors.find((f) => f.level === selected);
  return (
    <Card title={t('building.title', { date: planDate(0) })}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-muted">{t('building.help')}</p>
        <div className="grid items-center gap-4 xl:grid-cols-[minmax(0,1fr)_17rem]">
          <BuildingPicture floors={floors} selected={selected} onSelect={setChosen} />
          <FloorList site={site} floors={floors} selected={selected} onSelect={setChosen} />
        </div>
        <ul aria-label={t('building.legend')} className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {STAGES.map((stage) => (
            <li key={stage} className="flex items-center gap-2">
              <Swatch stage={stage} />
              {t(`building.stage.${stage}`)}
              <bdi className="text-text-muted">
                {format.number(floors.filter((f) => f.stage === stage).length)}
              </bdi>
            </li>
          ))}
        </ul>
        {floor && <FloorWork site={site} floor={floor} />}
      </div>
    </Card>
  );
}
