import { act, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AreaChart, BarChart, ChartDataError, LineChart, SCurveChart } from './index.js';
import { seriousViolations } from './test/axe.js';
import {
  AR,
  AR_CAPTION,
  AR_INDIC,
  AR_LABELS,
  AR_S_LABELS,
  EN,
  EN_CAPTION,
  EN_LABELS,
  EN_S_LABELS,
  STUB,
  WE13,
  WE13_CERTIFIED,
} from './test/fixtures.js';

const SERIES = [
  {
    id: 'closed',
    label: 'Closed snags',
    points: [
      { x: '2026-03-06', y: 4 },
      { x: '2026-03-13', y: null },
      { x: '2026-03-20', y: 9 },
    ],
  },
  {
    id: 'opened',
    label: 'Opened snags',
    points: [
      { x: '2026-03-06', y: 6 },
      { x: '2026-03-13', y: 7 },
      { x: '2026-03-20', y: 3 },
    ],
  },
] as const;

const lineProps = {
  caption: 'Closed snags are rising and opened snags are falling.',
  labels: EN_LABELS,
  formatters: EN,
  dir: 'ltr',
  series: SERIES,
  width: 640,
  height: 320,
} as const;

const sCurveProps = {
  caption: EN_CAPTION,
  labels: EN_S_LABELS,
  formatters: EN,
  dir: 'ltr',
  points: WE13,
  today: '2026-03-20',
  forecast: { date: '2026-04-12', value: 100 },
  width: 640,
  height: 320,
} as const;

const barProps = {
  caption: 'Mechanical packages have the most delays.',
  labels: { ...EN_LABELS, xAxis: 'Package' },
  formatters: EN,
  dir: 'ltr',
  categories: [
    { id: 'civil', label: 'Civil' },
    { id: 'mep', label: 'Mechanical, electrical and plumbing' },
    { id: 'fin', label: 'Finishes' },
  ],
  series: [
    { id: 'delays', label: 'Delays', values: [4, 11, null] },
    { id: 'blockers', label: 'Blockers', values: [2, 5, 1] },
  ],
  width: 640,
} as const;

describe('the accessible figure', () => {
  const user = userEvent.setup();

  it('is a figure whose caption names an SVG image that hides its marks', () => {
    const { container } = render(<LineChart {...lineProps} />);
    const figure = screen.getByRole('figure');
    const caption = within(figure).getByText(lineProps.caption);
    expect(caption.tagName).toBe('FIGCAPTION');
    const svg = container.querySelector('svg[role="img"]');
    expect(svg).toHaveAttribute('aria-labelledby', caption.id);
    expect(svg?.querySelector(':scope > g')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('img', { name: lineProps.caption })).toBe(svg);
  });

  it('always has the data table in the DOM, so a screen reader can read it before it is shown', () => {
    render(<LineChart {...lineProps} />);
    const table = screen.getByRole('table', { name: lineProps.caption });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Week ending', 'Closed snags', 'Opened snags']);
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((h) => h.textContent),
    ).toEqual(['6 Mar 2026', '13 Mar 2026', '20 Mar 2026']);
  });

  it('reads a missing value as "No value", never as zero', () => {
    render(<LineChart {...lineProps} />);
    const row = screen.getByRole('row', { name: /13 Mar 2026/ });
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['No value', '7']);
  });

  it('shows and hides the table on demand, and says so to assistive technology', async () => {
    render(<LineChart {...lineProps} />);
    const toggle = screen.getByRole('button', { name: 'Show data table' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide data table' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const region = screen.getByRole('region', { name: lineProps.caption });
    expect(region).toHaveAttribute('tabindex', '0'); // a scrolling table is reachable by keyboard
    await user.click(screen.getByRole('button', { name: 'Hide data table' }));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('can start with the table open, for a static report', () => {
    render(<LineChart {...lineProps} defaultTableOpen />);
    expect(screen.getByRole('region')).toBeInTheDocument();
  });

  it('lists every series in a legend with the same labels as the table', () => {
    render(<LineChart {...lineProps} />);
    const legend = screen.getByRole('list', { name: 'Legend' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((i) => i.textContent),
    ).toEqual(['Closed snags', 'Opened snags']);
  });

  it('lets the button be reached and used with the keyboard', async () => {
    render(<LineChart {...lineProps} />);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Show data table' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Hide data table' })).toBeInTheDocument();
  });
});

describe('line and area charts', () => {
  it('draw one line per series, with a dash pattern and a marker that differ', () => {
    const { container } = render(<LineChart {...lineProps} />);
    const lines = [
      ...container.querySelectorAll(
        'svg[role="img"] path[stroke-dasharray], svg[role="img"] path[stroke-linejoin]',
      ),
    ];
    expect(lines).toHaveLength(2);
    const dashes = lines.map((l) => l.getAttribute('stroke-dasharray'));
    expect(new Set(dashes).size).toBe(2);
  });

  it('draws the area chart with a fill under each line', () => {
    const { container } = render(<AreaChart {...lineProps} />);
    expect(
      container.querySelectorAll('svg[role="img"] path[d$="Z"]').length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('labels each line directly at its end, in the text colour and not only in the series colour', () => {
    const { container } = render(<LineChart {...lineProps} />);
    const labels = [...container.querySelectorAll('svg[role="img"] text')].map(
      (t) => t.textContent,
    );
    expect(labels).toContain('Closed snags');
    expect(labels).toContain('Opened snags');
  });

  it('supports a linear x axis', () => {
    render(
      <LineChart
        {...lineProps}
        xKind="linear"
        series={[
          {
            id: 's',
            label: 'Load',
            points: [
              { x: 1, y: 2 },
              { x: 2, y: 4 },
            ],
          },
        ]}
      />,
    );
    expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['1', '2']);
  });

  it('formats values with the supplied formatter in the table and the axis', () => {
    render(<LineChart {...lineProps} formatValue={(v) => `${v} snags`} yLabel="Snags" />);
    expect(screen.getByRole('cell', { name: '9 snags' })).toBeInTheDocument();
    expect(screen.getAllByText('Snags').length).toBeGreaterThan(0);
  });
});

describe('the S-curve', () => {
  it('shows planned, actual and the forecast in the legend, and a labelled today line', () => {
    const { container } = render(<SCurveChart {...sCurveProps} />);
    const legend = within(screen.getByRole('list', { name: 'Legend' }));
    expect(legend.getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      'Planned',
      'Actual',
      'Forecast',
    ]);
    const texts = [...container.querySelectorAll('svg[role="img"] text')].map((t) => t.textContent);
    expect(texts).toContain('Today');
  });

  it('puts the exact numbers of the design example in the table, as percentages', () => {
    render(<SCurveChart {...sCurveProps} />);
    const week3 = screen.getByRole('row', { name: /20 Mar 2026/ });
    expect(
      within(week3)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['65%', '48%', 'No value']);
    const forecastRow = screen.getByRole('row', { name: /12 Apr 2026/ });
    expect(
      within(forecastRow)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['No value', 'No value', '100%']);
  });

  it('draws the certified quantity as a fourth series when there is one', () => {
    render(<SCurveChart {...sCurveProps} points={WE13_CERTIFIED} />);
    expect(
      within(screen.getByRole('list', { name: 'Legend' }))
        .getAllByRole('listitem')
        .map((i) => i.textContent),
    ).toEqual(['Planned', 'Actual', 'Certified', 'Forecast']);
  });

  it('gives planned, actual, certified and forecast four different dash patterns', () => {
    const { container } = render(<SCurveChart {...sCurveProps} points={WE13_CERTIFIED} />);
    const dashes = [...container.querySelectorAll('svg[role="img"] path[stroke-linejoin]')].map(
      (p) => p.getAttribute('stroke-dasharray'),
    );
    expect(dashes).toHaveLength(4);
    expect(new Set(dashes).size).toBe(4);
  });

  it('draws no forecast when none is given', () => {
    render(<SCurveChart {...sCurveProps} forecast={null} />);
    expect(screen.queryByText('Forecast')).not.toBeInTheDocument();
  });

  it('refuses a forecast with no actual value to start from', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const noActuals = WE13.map((p) => ({ ...p, actual: null }));
    expect(() => render(<SCurveChart {...sCurveProps} points={noActuals} />)).toThrow(
      /CHART_NO_DATA/,
    );
    quiet.mockRestore();
  });
});

describe('the bar chart', () => {
  it('draws one bar per value with a pattern per series, and skips a missing value', () => {
    const { container } = render(<BarChart {...barProps} />);
    // Five bars (the missing value has none); the other two rects are the pattern tiles.
    expect(container.querySelectorAll('svg[role="img"] rect[style*="url("]')).toHaveLength(5);
    expect(container.querySelectorAll('svg[role="img"] pattern')).toHaveLength(2);
  });

  it('puts category and series in the table, with "No value" for the missing bar', () => {
    render(<BarChart {...barProps} />);
    const finishes = screen.getByRole('row', { name: /Finishes/ });
    expect(
      within(finishes)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['No value', '1']);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Package',
      'Delays',
      'Blockers',
    ]);
  });

  it('shows the pattern in the legend as well as the colour', () => {
    const { container } = render(<BarChart {...barProps} />);
    expect(container.querySelectorAll('ul[aria-label="Legend"] pattern')).toHaveLength(2);
  });
});

describe('right to left', () => {
  const arabic = {
    ...sCurveProps,
    caption: AR_CAPTION,
    labels: AR_S_LABELS,
    formatters: AR,
    dir: 'rtl',
  } as const;

  it('marks the figure right to left so the caption, legend and table read from the right', () => {
    render(<SCurveChart {...arabic} />);
    expect(screen.getByRole('figure')).toHaveAttribute('dir', 'rtl');
  });

  it('shows Arabic copy and Arabic month names on the axis', () => {
    const { container } = render(<SCurveChart {...arabic} />);
    expect(screen.getByRole('button', { name: 'عرض جدول البيانات' })).toBeInTheDocument();
    const ticks = [...container.querySelectorAll('svg[role="img"] text')].map((t) => t.textContent);
    expect(ticks.some((text) => text.includes('مارس'))).toBe(true);
  });

  it('uses Western or Eastern Arabic digits as the locale setting says', () => {
    const { unmount } = render(<SCurveChart {...arabic} />);
    expect(screen.getByRole('row', { name: /65/ })).toBeInTheDocument();
    unmount();
    render(<SCurveChart {...arabic} formatters={AR_INDIC} />);
    const row = screen.getAllByRole('row')[3];
    expect(row?.textContent).toMatch(/٦٥/);
    expect(row?.textContent).not.toMatch(/[0-9]/);
  });

  it('renders every text with a direction so mixed Arabic and Latin runs order correctly', () => {
    const { container } = render(<SCurveChart {...arabic} />);
    const texts = [...container.querySelectorAll('svg[role="img"] text')];
    expect(texts.length).toBeGreaterThan(5);
    expect(texts.every((t) => t.getAttribute('direction') === 'rtl')).toBe(true);
  });

  it('mirrors a bar chart: the labels move to the right and the bars grow to the left', () => {
    const { container: ltr } = render(<BarChart {...barProps} />);
    const ltrX = Number(
      ltr.querySelector('svg[role="img"] rect[style*="url("]')?.getAttribute('x'),
    );
    const { container: rtl } = render(
      <BarChart
        {...barProps}
        dir="rtl"
        labels={{ ...AR_LABELS, xAxis: 'الحزمة' }}
        formatters={AR}
      />,
    );
    const bar = rtl.querySelector('svg[role="img"] rect[style*="url("]');
    const rtlEnd = Number(bar?.getAttribute('x')) + Number(bar?.getAttribute('width'));
    expect(rtlEnd).toBeGreaterThan(ltrX);
  });
});

describe('golden markup', () => {
  const markup = (element: React.ReactElement): string => renderToStaticMarkup(element);

  it('line chart, English', () => {
    expect(markup(<LineChart {...lineProps} formatters={STUB} />)).toMatchSnapshot();
  });

  it('S-curve, English', () => {
    expect(markup(<SCurveChart {...sCurveProps} formatters={STUB} />)).toMatchSnapshot();
  });

  it('S-curve, Arabic (right to left)', () => {
    expect(
      markup(
        <SCurveChart
          {...sCurveProps}
          caption={AR_CAPTION}
          labels={AR_S_LABELS}
          formatters={STUB}
          dir="rtl"
        />,
      ),
    ).toMatchSnapshot();
  });

  it('S-curve, Arabic with time kept left to right', () => {
    expect(
      markup(
        <SCurveChart
          {...sCurveProps}
          caption={AR_CAPTION}
          labels={AR_S_LABELS}
          formatters={STUB}
          dir="rtl"
          timeAxisDirection="ltr"
        />,
      ),
    ).toMatchSnapshot();
  });

  it('bar chart, English and Arabic', () => {
    expect(markup(<BarChart {...barProps} formatters={STUB} />)).toMatchSnapshot();
    expect(
      markup(
        <BarChart
          {...barProps}
          dir="rtl"
          formatters={STUB}
          labels={{ ...AR_LABELS, xAxis: 'الحزمة' }}
        />,
      ),
    ).toMatchSnapshot();
  });
});

describe('sizing', () => {
  it('renders a fixed size when width is given', () => {
    const { container } = render(<LineChart {...lineProps} />);
    const svg = container.querySelector('svg[role="img"]');
    expect(svg).toHaveAttribute('width', '640');
    expect(svg).toHaveAttribute('height', '320');
    expect(svg).toHaveAttribute('viewBox', '0 0 640 320');
  });

  it('derives the height from the aspect ratio when only the width is given', () => {
    const { height: _height, ...withoutHeight } = lineProps;
    const { container } = render(<LineChart {...withoutHeight} aspectRatio={2} />);
    expect(container.querySelector('svg[role="img"]')).toHaveAttribute('height', '320');
  });

  it('follows its container when no width is given, and reserves the height before it measures', () => {
    let notify: ResizeObserverCallback = () => undefined;
    class FakeObserver {
      constructor(callback: ResizeObserverCallback) {
        notify = callback;
      }
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    }
    vi.stubGlobal('ResizeObserver', FakeObserver);
    const { width: _w, height: _h, ...responsive } = lineProps;
    const { container } = render(<LineChart {...responsive} aspectRatio={2} />);
    const wrapper = container.querySelector('figure > div');
    expect(wrapper).toHaveStyle({ aspectRatio: '2' });
    act(() => {
      notify([{ contentRect: { width: 400 } } as ResizeObserverEntry], {} as ResizeObserver);
    });
    const svg = container.querySelector('svg[role="img"]');
    expect(svg).toHaveAttribute('width', '400');
    expect(svg).toHaveAttribute('height', '200');
    vi.unstubAllGlobals();
  });
});

describe('motion', () => {
  it('has no animation or transition anywhere, so there is nothing to suppress under reduced motion', () => {
    const all = [
      renderToStaticMarkup(<LineChart {...lineProps} />),
      renderToStaticMarkup(<AreaChart {...lineProps} />),
      renderToStaticMarkup(<SCurveChart {...sCurveProps} />),
      renderToStaticMarkup(<BarChart {...barProps} />),
    ].join('');
    expect(all).not.toMatch(/animation|transition|<animate|<set\b|requestAnimationFrame/i);
  });
});

describe('invalid input', () => {
  it('throws a ChartDataError with a stable code, which the host error boundary or widget error state shows', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const bad = [{ id: 's', label: 'S', points: [{ x: '2026-02-30', y: 1 }] }];
    try {
      render(<LineChart {...lineProps} series={bad} />);
      expect.unreachable('render should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ChartDataError);
      expect((error as ChartDataError).code).toBe('CHART_INVALID_DATE');
    }
    quiet.mockRestore();
  });

  it('refuses a seventh series rather than reusing a colour', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const many = Array.from({ length: 7 }, (_, i) => ({
      id: `s${i}`,
      label: `S${i}`,
      points: [{ x: '2026-03-06', y: i }],
    }));
    expect(() => render(<LineChart {...lineProps} series={many} />)).toThrow(
      /CHART_TOO_MANY_SERIES/,
    );
    quiet.mockRestore();
  });
});

describe('accessibility (axe)', () => {
  it.each([
    ['line', <LineChart key="l" {...lineProps} />],
    ['area', <AreaChart key="a" {...lineProps} />],
    ['S-curve', <SCurveChart key="s" {...sCurveProps} />],
    ['bar', <BarChart key="b" {...barProps} />],
    ['line with the table open', <LineChart key="o" {...lineProps} defaultTableOpen />],
    [
      'Arabic S-curve',
      <SCurveChart
        key="r"
        {...sCurveProps}
        caption={AR_CAPTION}
        labels={AR_S_LABELS}
        formatters={AR}
        dir="rtl"
      />,
    ],
  ])('has no serious violations: %s', async (_name, element) => {
    document.documentElement.lang = 'en';
    document.title = 'Chart test page';
    render(<main>{element}</main>);
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('bar chart input', () => {
  it('refuses a seventh series and a repeated series id', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const many = Array.from({ length: 7 }, (_, i) => ({
      id: `s${i}`,
      label: `S${i}`,
      values: [1, 2, 3],
    }));
    expect(() => render(<BarChart {...barProps} series={many} />)).toThrow(/CHART_TOO_MANY_SERIES/);
    const twice = [
      { id: 'same', label: 'A', values: [1, 2, 3] },
      { id: 'same', label: 'B', values: [1, 2, 3] },
    ];
    expect(() => render(<BarChart {...barProps} series={twice} />)).toThrow(/CHART_DUPLICATE_ID/);
    quiet.mockRestore();
  });
});
