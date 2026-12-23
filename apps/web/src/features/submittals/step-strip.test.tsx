import { render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import { createI18n } from '../../i18n';
import documentControl from '../../locales/en/document-control.json';
import { StepStrip, type ReviewStep } from './step-strip';

const STEPS: readonly ReviewStep[] = [
  { id: 'draft', name: 'Draft', state: 'done', date: '1 Dec 2026' },
  { id: 'check', name: 'Contractor check', state: 'done', code: 'A' },
  {
    id: 'consultant',
    name: 'Consultant',
    organisation: 'Gulf Design (demo)',
    state: 'current',
    due: '20 Dec 2026',
    isOverdue: true,
  },
  { id: 'closed', name: 'Closed', state: 'waiting' },
];

let i18n: Awaited<ReturnType<typeof createI18n>>;

beforeAll(async () => {
  i18n = await createI18n({
    root: document.documentElement,
    storage: window.localStorage,
    browserLanguages: ['en'],
  });
  i18n.addResourceBundle('en', 'document-control', documentControl);
});

const show = () =>
  render(
    <I18nextProvider i18n={i18n}>
      <StepStrip steps={STEPS} />
    </I18nextProvider>,
  );

/** The first list is the phone's, the second the wide screen's; CSS shows one of them. */
const list = () => {
  const [first] = screen.getAllByRole('list', { name: 'Review steps', hidden: true });
  if (!first) throw new Error('No list of steps.');
  return first;
};

describe('the step strip', () => {
  it('shows_the_steps_in_order_and_marks_where_the_review_is', () => {
    show();
    const items = within(list()).getAllByRole('listitem', { hidden: true });
    expect(items.map((item) => item.firstChild?.textContent)).toEqual([
      'Draft',
      'Contractor check',
      'Consultant',
      'Closed',
    ]);
    expect(items[2]).toHaveAttribute('aria-current', 'step');
    expect(items[2]).toHaveTextContent('You are here');
  });

  it('says_in_words_that_a_step_is_overdue', () => {
    show();
    expect(list()).toHaveTextContent('Due 20 Dec 2026 · Overdue');
  });

  it('names_the_current_step_on_the_line_a_phone_shows', () => {
    show();
    expect(screen.getByText('Review steps: now at Consultant')).toBeInTheDocument();
  });
});
