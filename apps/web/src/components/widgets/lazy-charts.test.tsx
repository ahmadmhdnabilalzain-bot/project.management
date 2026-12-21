import { screen } from '@testing-library/react';
import { createChartFormatters } from '@pm/charts';
import { describe, expect, it } from 'vitest';
import { renderUi } from '../../test/render-ui';
import { seriousViolations } from '../../test/axe';
import { ChartSuspense, LazySCurveChart } from './lazy-charts';
import { WidgetFrame } from './widget-frame';

const labels = {
  showTable: 'Show data table',
  hideTable: 'Hide data table',
  legend: 'Legend',
  xAxis: 'Week ending',
  noValue: 'No value',
  planned: 'Planned',
  actual: 'Actual',
  certified: 'Certified',
  forecast: 'Forecast',
  today: 'Today',
};

describe('lazy charts', () => {
  it('shows_an_announced_placeholder_then_the_chart_inside_a_widget_frame', async () => {
    await renderUi(
      <main>
        <WidgetFrame title="Progress" status="ready">
          <ChartSuspense loadingLabel="Loading chart">
            <LazySCurveChart
              caption="Progress is 17 points behind plan."
              labels={labels}
              formatters={createChartFormatters({ locale: 'en-AE-u-nu-latn' })}
              dir="ltr"
              points={[
                { date: '2026-03-06', planned: 15, actual: 12 },
                { date: '2026-03-13', planned: 30, actual: 27 },
                { date: '2026-03-20', planned: 65, actual: 48 },
                { date: '2026-03-27', planned: 100, actual: null },
              ]}
              today="2026-03-20"
            />
          </ChartSuspense>
        </WidgetFrame>
      </main>,
    );
    expect(await screen.findByRole('figure')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Progress is 17 points behind plan.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});
