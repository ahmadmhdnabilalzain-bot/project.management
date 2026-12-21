import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import { renderUi } from '../../test/render-ui';
import { physicalDirectionClasses, seriousViolations } from '../../test/axe';
import { KpiTile } from './kpi-tile';
import { WidgetFrame, type WidgetFrameProps } from './widget-frame';

const ready = (extra: Partial<Extract<WidgetFrameProps, { status: 'ready' }>> = {}) => (
  <WidgetFrame title="Progress" status="ready" {...extra}>
    <p>Body</p>
  </WidgetFrame>
);

describe('WidgetFrame', () => {
  it('is_a_region_named_by_its_title_and_shows_the_body_when_ready', async () => {
    await renderUi(ready());
    const region = screen.getByRole('region', { name: 'Progress' });
    expect(region).toHaveTextContent('Body');
  });

  it('announces_loading_and_marks_the_body_busy_without_showing_the_body', async () => {
    const { container } = await renderUi(
      <WidgetFrame title="Progress" status="loading" loadingLabel="Loading progress" />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading progress');
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText('Body')).not.toBeInTheDocument();
  });

  it.each([
    [
      'loading',
      <WidgetFrame key="l" title="P" status="loading" loadingLabel="L" minBodyRem={14} />,
    ],
    ['empty', <WidgetFrame key="e" title="P" status="empty" emptyTitle="E" minBodyRem={14} />],
    ['error', <WidgetFrame key="x" title="P" status="error" minBodyRem={14} />],
    [
      'ready',
      <WidgetFrame key="r" title="P" status="ready" minBodyRem={14}>
        x
      </WidgetFrame>,
    ],
  ])(
    'reserves_the_body_height_when_%s_so_a_late_result_does_not_shift_the_page',
    async (_s, element) => {
      const { container } = await renderUi(element);
      const body = container.querySelector('section > div:last-child');
      expect(body?.getAttribute('style')).toContain('min-block-size: 14rem');
    },
  );

  it('shows_an_empty_state_with_a_next_step', async () => {
    await renderUi(
      <WidgetFrame
        title="Progress"
        status="empty"
        emptyTitle="No baseline yet"
        emptyDescription="Import a baseline to see the S-curve."
        emptyAction={<button type="button">Import baseline</button>}
      />,
    );
    expect(screen.getByRole('heading', { name: 'No baseline yet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import baseline' })).toBeInTheDocument();
  });

  it('keeps_the_heading_outline_in_order_below_the_widget_title', async () => {
    await renderUi(
      <WidgetFrame title="Progress" headingLevel={3} status="empty" emptyTitle="Nothing" />,
    );
    expect(screen.getByRole('heading', { name: 'Progress' }).tagName).toBe('H3');
    expect(screen.getByRole('heading', { name: 'Nothing' }).tagName).toBe('H4');
  });

  it('shows_a_retry_and_the_correlation_id_on_error_and_never_the_internal_message', async () => {
    const onRetry = vi.fn();
    const error = new ApiError({
      code: 'HTTP_500',
      operation: 'getWidget',
      status: 500,
      requestId: 'req-7f3a',
      message: 'SELECT * FROM secret_table failed: connection refused at 10.0.0.5',
    });
    const { container } = await renderUi(
      <WidgetFrame title="Progress" status="error" error={error} onRetry={onRetry} />,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(/req-7f3a/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/secret_table|10\.0\.0\.5|connection refused/);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows_an_explicit_correlation_id_when_there_is_no_api_error', async () => {
    await renderUi(<WidgetFrame title="P" status="error" correlationId="corr-1" />);
    expect(screen.getByText(/corr-1/)).toBeInTheDocument();
  });

  describe('freshness', () => {
    it('shows_quiet_updated_text_when_fresh_and_nothing_in_the_live_region', async () => {
      await renderUi(ready({ freshness: { staleness: 'fresh', updatedLabel: 'Updated 14:05' } }));
      expect(screen.getByText('Updated 14:05')).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('says_stale_in_words_with_an_icon_inside_a_polite_live_region', async () => {
      const { container } = await renderUi(
        ready({
          freshness: {
            staleness: 'stale',
            updatedLabel: 'Updated 14:05',
            warning: 'Updated 25 min ago, may be out of date',
          },
        }),
      );
      const live = screen.getByRole('status');
      expect(live).toHaveAttribute('aria-live', 'polite');
      expect(live).toHaveTextContent('may be out of date');
      expect(live.querySelector('svg')).not.toBeNull();
      expect(container.querySelector('button')).toBeNull();
    });

    it('keeps_the_last_good_value_and_offers_a_retry_with_the_error_code_when_failed', async () => {
      const onRetry = vi.fn();
      await renderUi(
        ready({
          onRetry,
          freshness: {
            staleness: 'failed',
            updatedLabel: 'Updated 13:05',
            warning: 'Could not refresh',
            errorCode: 'RECOMPUTE_FAILED',
            retryLabel: 'Retry',
          },
        }),
      );
      expect(screen.getByText('Body')).toBeInTheDocument();
      expect(screen.getByText('RECOMPUTE_FAILED')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    ['ready', ready({ freshness: { staleness: 'fresh', updatedLabel: 'Updated 14:05' } })],
    ['loading', <WidgetFrame key="l" title="P" status="loading" loadingLabel="Loading" />],
    ['empty', <WidgetFrame key="e" title="P" status="empty" emptyTitle="Nothing" />],
    [
      'error',
      <WidgetFrame key="x" title="P" status="error" correlationId="c1" onRetry={() => undefined} />,
    ],
  ])('has_no_serious_axe_violations_when_%s', async (_state, element) => {
    await renderUi(<main>{element}</main>);
    expect(await seriousViolations()).toEqual([]);
  });

  it('uses_no_physical_direction_classes_so_arabic_mirrors', async () => {
    const { container } = await renderUi(
      ready({ freshness: { staleness: 'fresh', updatedLabel: 'U' } }),
      {
        language: 'ar',
      },
    );
    expect(physicalDirectionClasses(container)).toEqual([]);
  });
});

describe('KpiTile', () => {
  it('reads_as_a_label_and_value_pair', async () => {
    await renderUi(<KpiTile label="Open RFIs" value="12" unit="items" />);
    const term = screen.getByText('Open RFIs');
    expect(term.tagName).toBe('DT');
    expect(screen.getByText('12').closest('dd')).toHaveTextContent('12items');
  });

  it('says_the_change_in_words_and_hides_the_arrow_from_assistive_technology', async () => {
    const { container } = await renderUi(
      <KpiTile
        label="Open RFIs"
        value="12"
        delta={{ text: '3 fewer than last week', direction: 'down', tone: 'success' }}
      />,
    );
    expect(screen.getByText('3 fewer than last week')).toBeInTheDocument();
    expect(container.querySelector('dd svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows_a_status_as_a_badge_with_words', async () => {
    await renderUi(
      <KpiTile label="Progress" value="48%" status={{ tone: 'warning', label: 'Behind plan' }} />,
    );
    expect(screen.getByText('Behind plan')).toBeInTheDocument();
  });

  it('shows_digits_exactly_as_the_caller_formatted_them', async () => {
    await renderUi(<KpiTile label="الطلبات المفتوحة" value="١٢" />, { language: 'ar' });
    expect(screen.getByText('١٢')).toBeInTheDocument();
  });

  it('has_no_serious_axe_violations', async () => {
    await renderUi(
      <main>
        <KpiTile
          label="Progress"
          value="48"
          unit="%"
          delta={{ text: '+3 this week', direction: 'up', tone: 'success' }}
          status={{ tone: 'warning', label: 'Behind plan' }}
        />
      </main>,
    );
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('within the frame', () => {
  it('keeps_the_body_inside_the_titled_region', async () => {
    await renderUi(ready());
    const region = screen.getByRole('region', { name: 'Progress' });
    expect(within(region).getByText('Body')).toBeInTheDocument();
  });
});
