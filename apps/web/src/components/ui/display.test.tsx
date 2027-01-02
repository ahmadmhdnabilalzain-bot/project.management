import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import { renderUi } from '../../test/render-ui';
import { Badge } from './badge';
import { Card } from './card';
import { EmptyState } from './empty-state';
import { ErrorState } from './error-state';
import { PageHeader } from './page-header';
import { Skeleton } from './skeleton';

describe('Card', () => {
  it('is_a_region_named_by_its_title_when_it_has_one', async () => {
    await renderUi(
      <Card title="Summary" headingLevel={3}>
        Body
      </Card>,
    );
    const region = screen.getByRole('region', { name: 'Summary' });
    expect(within(region).getByRole('heading', { level: 3, name: 'Summary' })).toBeInTheDocument();
    expect(region).toHaveTextContent('Body');
  });

  it('is_a_plain_container_without_a_title', async () => {
    await renderUi(<Card>Body</Card>);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.getByText('Body')).toBeInTheDocument();
  });

  it('shows_actions_beside_the_title', async () => {
    await renderUi(
      <Card title="Summary" actions={<button type="button">Edit</button>}>
        Body
      </Card>,
    );
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });
});

describe('Badge', () => {
  it('says_the_status_in_words_for_every_tone', async () => {
    await renderUi(
      <>
        <Badge>Draft</Badge>
        <Badge tone="info">Open</Badge>
        <Badge tone="success">Approved</Badge>
        <Badge tone="warning">Overdue</Badge>
        <Badge tone="danger">Rejected</Badge>
      </>,
    );
    ['Draft', 'Open', 'Approved', 'Overdue', 'Rejected'].forEach((text) => {
      expect(screen.getByText(text)).toBeVisible();
    });
  });
});

describe('Skeleton', () => {
  it('is_hidden_from_assistive_technology', async () => {
    const { container } = await renderUi(<Skeleton />);
    expect(container.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
  });

  it('stops_pulsing_for_people_who_prefer_reduced_motion', async () => {
    const { container } = await renderUi(<Skeleton />);
    // The pulse is only applied under `motion-safe:`, so reduced-motion users get a static block.
    expect(container.querySelector('[aria-hidden="true"]')?.className).toContain(
      'motion-safe:animate-pulse',
    );
  });
});

describe('EmptyState', () => {
  it('shows_a_heading_a_description_and_a_next_step', async () => {
    await renderUi(
      <EmptyState
        title="Nothing here"
        description="Add one to begin."
        action={<button type="button">Add</button>}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Nothing here' })).toBeInTheDocument();
    expect(screen.getByText('Add one to begin.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('uses_the_heading_level_the_page_chooses', async () => {
    await renderUi(<EmptyState title="Nothing here" headingLevel={3} />);
    expect(screen.getByRole('heading', { level: 3 })).toBeInTheDocument();
  });
});

describe('ErrorState', () => {
  it('announces_a_generic_safe_message_by_default', async () => {
    await renderUi(<ErrorState />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong');
    expect(alert).toHaveTextContent('Try again, and contact support');
  });

  const forbidden = new ApiError({
    code: 'FORBIDDEN',
    message: 'internal detail that must not be shown',
    operation: 'getReady',
    status: 403,
    requestId: 'req-7',
    problem: {
      type: 'about:blank',
      title: 'Server English that must not be shown',
      status: 403,
      code: 'FORBIDDEN',
      requestId: 'req-7',
    },
  });

  it.each([
    ['en', 'You do not have permission to do this.', 'Reference: req-7'],
    ['ar', 'ليست لديكم صلاحية لهذا الإجراء.', 'req-7'],
  ] as const)(
    'shows_the_words_for_the_problem_code_and_the_request_id_in_%s',
    async (language, words, reference) => {
      await renderUi(<ErrorState error={forbidden} />, { language });
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(words);
      expect(alert).toHaveTextContent(reference);
      expect(alert).not.toHaveTextContent('internal detail');
      expect(alert).not.toHaveTextContent('Server English');
    },
  );

  it('never_renders_the_message_or_stack_of_an_unknown_error', async () => {
    const error = new Error('SELECT * FROM users failed');
    await renderUi(<ErrorState error={error} />);
    expect(screen.getByRole('alert')).not.toHaveTextContent('SELECT');
    expect(screen.getByRole('alert')).not.toHaveTextContent('at ');
  });

  it('prefers_an_explicit_correlation_id', async () => {
    await renderUi(<ErrorState correlationId="corr-1" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Reference: corr-1');
  });

  it('offers_retry_only_when_a_handler_is_given', async () => {
    const onRetry = vi.fn();
    const { unmount } = await renderUi(<ErrorState onRetry={onRetry} />);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    unmount();

    await renderUi(<ErrorState />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('renders_in_arabic', async () => {
    await renderUi(<ErrorState correlationId="c-1" onRetry={() => undefined} />, {
      language: 'ar',
    });
    expect(screen.getByRole('heading', { name: 'حدث خطأ ما' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'حاولوا مرة أخرى' })).toBeInTheDocument();
  });
});

describe('PageHeader', () => {
  it('renders_the_single_h1_description_and_actions', async () => {
    await renderUi(
      <PageHeader
        title="RFIs"
        description="Requests for information"
        actions={<button type="button">New RFI</button>}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'RFIs' })).toBeInTheDocument();
    expect(screen.getByText('Requests for information')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New RFI' })).toBeInTheDocument();
  });

  it('renders_breadcrumbs_as_a_labelled_list_with_the_current_page_marked', async () => {
    await renderUi(
      <PageHeader
        title="Detail"
        breadcrumbs={[
          { label: 'Home', to: '/' },
          { label: 'Status', to: '/status' },
          { label: 'Detail' },
        ]}
      />,
    );
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getAllByRole('listitem')).toHaveLength(3);
    expect(within(nav).getByRole('link', { name: 'Status' })).toHaveAttribute('href', '/status');
    expect(within(nav).getByText('Detail')).toHaveAttribute('aria-current', 'page');
  });

  it('has_no_breadcrumb_landmark_without_breadcrumbs', async () => {
    await renderUi(<PageHeader title="Detail" />);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('labels_the_breadcrumbs_in_arabic', async () => {
    await renderUi(
      <PageHeader
        title="التفاصيل"
        breadcrumbs={[{ label: 'الرئيسية', to: '/' }, { label: 'التفاصيل' }]}
      />,
      { language: 'ar' },
    );
    expect(screen.getByRole('navigation', { name: 'مسار التنقل' })).toBeInTheDocument();
  });
});

describe('ErrorState for a refusal that names what to look at', () => {
  const refusal = new ApiError({
    code: 'PROGRAMME_BASELINE_NOT_LEAF',
    status: 422,
    message: 'x',
    operation: 'x',
    problem: {
      type: 'about:blank',
      title: 'Activities Above The Lowest Level',
      status: 422,
      code: 'PROGRAMME_BASELINE_NOT_LEAF',
      params: { nodes: 'SUB, SUP' },
    } as never,
  });

  it.each(['en', 'ar'] as const)('puts the names into the sentence (%s)', async (language) => {
    await renderUi(<ErrorState error={refusal} />, { language });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('SUB, SUP');
    expect(alert).not.toHaveTextContent('{{');
  });
});
