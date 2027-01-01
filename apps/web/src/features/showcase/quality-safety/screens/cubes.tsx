import type { ChartFormatters } from '@pm/charts';
import { DataTable } from '../../../../components/ui/data-table';
import { ChartSuspense, LazyLineChart } from '../../../../components/widgets/lazy-charts';
import { directionOf } from '../../../../i18n/resources';
import type { PageProps } from '../../define-area';
import { dayFrom, uaeToday } from '../../seed';
import { Facts, LinkedRecords, Register, RecordLink, ShowcaseHeader } from '../../ui';
import { useNames, useQuality } from '../data';
import { mean, pourState } from '../model';
import { filterOf, Pill, Section, useWords, type Words } from '../shared';
import type { Pour } from '../types';
import { Missing, RecordHeader } from './common';

/**
 * As `createChartFormatters` of `@pm/charts`, written here because a static import of that package
 * splits the app's first chunk and takes it over its budget.
 */
function chartFormatters(locale: string): ChartFormatters {
  const day = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
  const axis = day({ day: 'numeric', month: 'short' });
  const full = day({ dateStyle: 'medium' });
  return {
    number: (value, options) => new Intl.NumberFormat(locale, options).format(value),
    axisDate: (epochMs) => axis.format(epochMs),
    fullDate: (epochMs) => full.format(epochMs),
  };
}

/** One grade: the mean of each pour at 28 days against the strength its design asks for. */
function GradeChart({
  grade,
  pours,
  words,
}: {
  readonly grade: string;
  readonly pours: readonly Pour[];
  readonly words: Words;
}) {
  const { word, format } = words;
  const tested = [...pours]
    .filter((pour) => pour.results_28.length > 0)
    .sort((a, b) => a.cast_day - b.cast_day);
  const dayOf = (pour: Pour) => dayFrom(uaeToday(), pour.cast_day);
  const caption = word('cubes.chart', { grade });
  return (
    <ChartSuspense loadingLabel={word('cubes.loading')} aspectRatio={2.4}>
      <LazyLineChart
        caption={caption}
        labels={{
          showTable: word('cubes.showTable'),
          hideTable: word('cubes.hideTable'),
          legend: word('cubes.legend'),
          xAxis: word('cubes.chartAxis'),
          noValue: word('cubes.noValue'),
        }}
        formatters={chartFormatters(format.locale)}
        dir={directionOf(words.language.startsWith('ar') ? 'ar' : 'en')}
        xKind="time"
        aspectRatio={2.4}
        yLabel="MPa"
        series={[
          {
            id: 'mean28',
            label: word('cubes.series28'),
            points: tested.map((pour) => ({
              x: dayOf(pour),
              y: Math.round((mean(pour.results_28) ?? 0) * 10) / 10,
            })),
          },
          {
            id: 'required',
            label: word('cubes.required'),
            points: tested.map((pour) => ({ x: dayOf(pour), y: pour.required_mpa })),
          },
        ]}
      />
    </ChartSuspense>
  );
}

export function CubesScreen({ recordId }: PageProps) {
  const words = useWords();
  const names = useNames();
  const { pours } = useQuality();
  const { word, text, date, number } = words;
  const pageTitle = word('cubes.title');
  const record = pours.find((each) => each.id === recordId);
  const strength = (values: readonly number[]) => {
    const value = mean(values);
    return value === null ? '–' : words.format.number(value, { maximumFractionDigits: 1 });
  };

  if (recordId !== undefined && !record) return <Missing />;
  if (record) {
    const title = text(record, 'element');
    const cubes = [0, 1, 2].map((index) => ({
      index,
      at7: record.results_7[index],
      at28: record.results_28[index],
    }));
    return (
      <div className="flex flex-col gap-5">
        <RecordHeader
          page="cubes"
          pageTitle={pageTitle}
          title={title}
          reference={record.ref}
          pills={<Pill group="cubes" value={pourState(record)} />}
        />
        <Facts
          facts={[
            { label: word('field.floor'), value: words.floor(record.floor) },
            { label: word('field.grade'), value: record.grade },
            {
              label: word('field.required'),
              value: <span dir="ltr">{`${number(record.required_mpa)} MPa`}</span>,
            },
            { label: word('field.cast'), value: date(record.cast_day) },
            {
              label: word('field.volume'),
              value: <span dir="ltr">{`${number(record.volume_m3)} m³`}</span>,
            },
            { label: word('field.lab'), value: names.company(record.lab_company) },
          ]}
        />
        <Section title={word('cubes.specimens')}>
          <DataTable
            caption={word('cubes.specimens')}
            isCaptionHidden
            rows={cubes}
            getRowId={(cube) => String(cube.index)}
            columns={[
              { key: 'cube', header: word('cubes.cube'), cell: (cube) => number(cube.index + 1) },
              {
                key: 'at7',
                header: word('cubes.at7'),
                align: 'end',
                cell: (cube) => (cube.at7 === undefined ? '–' : number(cube.at7)),
              },
              {
                key: 'at28',
                header: word('cubes.at28'),
                align: 'end',
                cell: (cube) =>
                  cube.at28 === undefined ? (
                    '–'
                  ) : (
                    <span
                      className={
                        cube.at28 < record.required_mpa ? 'font-semibold text-critical' : undefined
                      }
                    >
                      {number(cube.at28)}
                    </span>
                  ),
              },
            ]}
          />
        </Section>
        <LinkedRecords refId={`quality-safety/cubes/${record.id}`} />
      </div>
    );
  }

  const grades = [...new Set(pours.map((pour) => pour.grade))].sort();
  const rows = [...pours].sort((a, b) => b.cast_day - a.cast_day);
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={pageTitle} description={word('cubes.description')} />
      <p className="max-w-prose">{word('cubes.acceptance')}</p>
      <div className="grid gap-5 xl:grid-cols-2">
        {grades.map((grade) => (
          <GradeChart
            key={grade}
            grade={grade}
            pours={pours.filter((pour) => pour.grade === grade)}
            words={words}
          />
        ))}
      </div>
      <Register
        caption={word('cubes.pours')}
        rows={rows}
        getRowId={(each) => each.id}
        searchText={(each) => `${each.ref} ${each.element} ${each.element_ar}`}
        filters={[
          filterOf(words, 'grade', word('field.grade'), rows, (each) => each.grade),
          filterOf(words, 'result', word('field.result'), rows, pourState, 'cubes'),
        ]}
        columns={[
          {
            key: 'ref',
            header: word('field.number'),
            cell: (each) => (
              <RecordLink to={`quality-safety/cubes/${each.id}`}>
                <span dir="ltr" className="whitespace-nowrap">
                  {each.ref}
                </span>
              </RecordLink>
            ),
            sortBy: (each) => each.ref,
          },
          { key: 'element', header: word('field.element'), cell: (each) => text(each, 'element') },
          { key: 'grade', header: word('field.grade'), cell: (each) => each.grade },
          {
            key: 'cast',
            header: word('field.cast'),
            cell: (each) => date(each.cast_day),
            sortBy: (each) => each.cast_day,
          },
          {
            key: 'mean7',
            header: word('field.mean7'),
            align: 'end',
            cell: (each) => strength(each.results_7),
          },
          {
            key: 'mean28',
            header: word('field.mean28'),
            align: 'end',
            cell: (each) => strength(each.results_28),
          },
          {
            key: 'result',
            header: word('field.result'),
            cell: (each) => <Pill group="cubes" value={pourState(each)} />,
          },
        ]}
      />
    </div>
  );
}
