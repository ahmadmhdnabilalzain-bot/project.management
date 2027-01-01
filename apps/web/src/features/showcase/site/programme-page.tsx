import { useMemo } from 'react';
import { Button } from '../../../components/ui/button';
import { Select } from '../../../components/ui/select';
import { Figures, Register, RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { useUrlState } from '../ui/url-state';
import { ActivityPage } from './activity-page';
import { DateOutlook } from './date-outlook';
import { Gantt } from './gantt';
import type { Zoom } from './gantt-rows';
import {
  FLOORS,
  groupOf,
  pointsBetween,
  progressOf,
  TRADE_GROUP_IDS,
  type Activity,
} from './model/programme';
import { sitePage, useSite, type Site } from './page';
import { stateOf, STATE_TONE } from './state';

function ProgrammeFigures({ site }: { readonly site: Site }) {
  const { t, activities, percent, format, planDate } = site;
  const all = progressOf(activities);
  const behind = pointsBetween(all?.actual ?? 0, all?.planned ?? 0);
  const enclosure = site.data.project.milestones.find((m) => m.id === 'ms-enclosure');
  const handover = Math.max(...activities.map((a) => a.finish));
  const slip = (enclosure?.forecast_day ?? 0) - (enclosure?.baseline_day ?? 0);
  return (
    <Figures
      tiles={[
        {
          label: t('figure.actual'),
          value: percent(all?.actual ?? 0),
          unit: t('figure.planned', { value: percent(all?.planned ?? 0) }),
          status: {
            tone: 'warning',
            label: t('figure.behind', {
              points: format.number(behind, { maximumFractionDigits: 1 }),
            }),
          },
        },
        {
          label: t('figure.critical'),
          value: format.number(activities.filter((a) => a.critical).length),
        },
        {
          label: t('figure.enclosure'),
          value: planDate(enclosure?.forecast_day ?? 0),
          status: { tone: 'danger', label: t('figure.daysLate', { days: format.number(slip) }) },
        },
        {
          label: t('figure.handover'),
          value: planDate(handover),
          ...(handover <= site.data.project.project.handover_day
            ? { status: { tone: 'success' as const, label: t('figure.onBaseline') } }
            : {}),
        },
      ]}
    />
  );
}

function ActivityTable({
  site,
  rows,
}: {
  readonly site: Site;
  readonly rows: readonly Activity[];
}) {
  const { t, nameIn, planDate: date, percent, format, nameOf } = site;
  return (
    <Register
      caption={t('programme.title')}
      rows={rows}
      getRowId={(a) => a.id}
      searchText={(a) => `${a.wbs_code} ${a.name} ${a.name_ar} ${nameOf(a.responsible_company)}`}
      columns={[
        {
          key: 'name',
          header: t('programme.activity'),
          cell: (a) => <RecordLink to={`site/programme/${a.id}`}>{nameIn(a)}</RecordLink>,
          sortBy: (a) => nameIn(a),
        },
        {
          key: 'wbs',
          header: t('programme.wbs'),
          cell: (a) => <bdi>{a.wbs_code}</bdi>,
          sortBy: (a) => a.wbs_code,
        },
        {
          key: 'state',
          header: t('state.label'),
          cell: (a) => (
            <StatusPill tone={STATE_TONE[stateOf(a)]}>{t(`state.${stateOf(a)}`)}</StatusPill>
          ),
        },
        {
          key: 'start',
          header: t('activity.plannedStart'),
          cell: (a) => date(a.planned_start_day),
          sortBy: (a) => a.planned_start_day,
        },
        {
          key: 'finish',
          header: t('activity.plannedFinish'),
          cell: (a) => date(a.planned_finish_day),
          sortBy: (a) => a.planned_finish_day,
        },
        {
          key: 'forecast',
          header: t('activity.forecastFinish'),
          cell: (a) => date(a.finish),
          sortBy: (a) => a.finish,
        },
        {
          key: 'progress',
          header: t('activity.progress'),
          align: 'end',
          cell: (a) => percent(a.progress_pct),
          sortBy: (a) => a.progress_pct,
        },
        {
          key: 'float',
          header: t('programme.float'),
          align: 'end',
          cell: (a) =>
            a.float === null ? '' : t('programme.floatDays', { days: format.number(a.float) }),
          sortBy: (a) => a.float ?? 9999,
        },
      ]}
    />
  );
}

function ToggleGroup<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly { readonly value: Value; readonly label: string }[];
  readonly onChange: (value: Value) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span className="text-sm font-medium" aria-hidden="true">
        {label}
      </span>
      <div className="flex gap-1">
        {options.map((option) => (
          <Button
            key={option.value}
            variant={option.value === value ? 'primary' : 'secondary'}
            aria-pressed={option.value === value}
            onClick={() => {
              onChange(option.value);
            }}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

function Programme({ site }: { readonly site: Site }) {
  const { t, activities } = site;
  const [state, change] = useUrlState();
  const view = state['view'] === 'table' ? 'table' : 'chart';
  const zoom: Zoom = state['zoom'] === 'week' ? 'week' : 'month';
  const trade = state['trade'] ?? '';
  const floor = state['floor'] ?? '';
  const onlyCritical = state['critical'] === '1';
  const rows = useMemo(
    () =>
      activities.filter(
        (a) =>
          (!trade || groupOf(a.trade) === trade) &&
          (!floor || a.floor === floor) &&
          (!onlyCritical || a.critical),
      ),
    [activities, trade, floor, onlyCritical],
  );
  const option = (value: string, label: string) => ({ value, label });
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('programme.title')} description={t('programme.description')} />
      <ProgrammeFigures site={site} />
      <DateOutlook site={site} />
      <div className="flex flex-wrap items-end gap-3">
        <ToggleGroup
          label={t('programme.view')}
          value={view}
          options={[
            { value: 'chart', label: t('programme.chart') },
            { value: 'table', label: t('programme.table') },
          ]}
          onChange={(next) => {
            change({ view: next === 'table' ? 'table' : '' });
          }}
        />
        {view === 'chart' && (
          <ToggleGroup
            label={t('programme.zoom')}
            value={zoom}
            options={[
              { value: 'month', label: t('programme.month') },
              { value: 'week', label: t('programme.week') },
            ]}
            onChange={(next) => {
              change({ zoom: next === 'week' ? 'week' : '' });
            }}
          />
        )}
        <Select
          label={t('programme.trade')}
          value={trade}
          className="w-full sm:w-52"
          onChange={(event) => {
            change({ trade: event.target.value });
          }}
          options={[
            option('', t('programme.allTrades')),
            ...TRADE_GROUP_IDS.map((id) => option(id, t(`group.${id}`))),
          ]}
        />
        <Select
          label={t('programme.floor')}
          value={floor}
          className="w-full sm:w-40"
          onChange={(event) => {
            change({ floor: event.target.value });
          }}
          options={[
            option('', t('programme.allFloors')),
            ...FLOORS.map((id) => option(id, t(`floor.${id}`))),
          ]}
        />
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="size-4"
            checked={onlyCritical}
            onChange={(event) => {
              change({ critical: event.target.checked ? '1' : '' });
            }}
          />
          {t('programme.critical')}
        </label>
      </div>
      {view === 'table' ? (
        <ActivityTable site={site} rows={rows} />
      ) : (
        <Gantt site={site} activities={rows} zoom={zoom} showMilestones={!trade && !floor} />
      )}
    </div>
  );
}

export const ProgrammePage = sitePage(({ recordId }) => {
  const site = useSite();
  const activity = site.activities.find((a) => a.id === recordId);
  return activity ? <ActivityPage site={site} activity={activity} /> : <Programme site={site} />;
});
