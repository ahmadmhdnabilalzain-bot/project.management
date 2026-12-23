/** The chat preview in the real app: each company's own conversations, and nothing to type into. */
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/chat/conversations`;
const as = (partyType: string) => [{ ...TEST_PROJECT, partyType }];
const DEVELOPER = as('developer');
const CONSULTANT = as('lead_consultant');

const list = () => screen.findByRole('navigation', { name: 'Conversations' });
const titles = async () =>
  within(await list())
    .getAllByRole('link')
    .map((link) => link.textContent);

describe('the chat preview', () => {
  it('shows_the_developer_their_conversations_under_the_preview_mark', async () => {
    await renderApp({ path: base, projects: DEVELOPER });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Conversations' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(await titles()).toHaveLength(8);
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });

  it.each(['developer', 'lead_consultant', 'supervision_consultant', 'main_contractor'])(
    'keeps_the_channels_of_others_from_%s',
    async (partyType) => {
      await renderApp({ path: base, projects: as(partyType) });
      const shown = (await titles()).join(' ');

      // Who is in each team channel.
      expect(shown.includes('Client team')).toBe(partyType === 'developer');
      expect(shown.includes('Design team')).toBe(partyType === 'lead_consultant');
    },
  );

  it('does_not_open_a_conversation_of_another_company', async () => {
    // chn-005 is the client's own team.
    await renderApp({ path: `${base}/chn-005`, projects: CONSULTANT });

    expect(await screen.findByRole('heading', { level: 1 })).not.toHaveTextContent('Conversations');
    expect(screen.queryByText(/Before each weekly meeting/)).not.toBeInTheDocument();
  });

  it('shows_nothing_to_a_party_without_a_side', async () => {
    await renderApp({ path: base, projects: as('authority') });

    expect(await screen.findByRole('heading', { level: 1 })).not.toHaveTextContent('Conversations');
  });

  it('opens_a_record_thread_with_its_attachment_task_and_link', async () => {
    await renderApp({ path: `${base}/thr-001`, projects: CONSULTANT });

    expect(await screen.findByText('Camera power supply schedule.xlsx')).toBeInTheDocument();
    expect(screen.getByText('ACT-LH-103')).toBeInTheDocument();
    const record = screen.getByRole('link', { name: /CCTV cameras and network video recorder/ });
    expect(record.getAttribute('href')).toContain('/document-control/submittals?q=');
    expect(await seriousViolations()).toEqual([]);
  });

  it('has_no_field_and_no_button_that_would_send', async () => {
    await renderApp({ path: `${base}/thr-001`, projects: CONSULTANT });
    await screen.findByRole('navigation', { name: 'Conversations' });
    const main = screen.getByRole('main');

    expect(within(main).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(main).queryByRole('button')).not.toBeInTheDocument();
  });

  it('reads_in_arabic_from_right_to_left', async () => {
    await renderApp({ path: base, projects: DEVELOPER, language: 'ar' });

    expect(await screen.findByRole('heading', { level: 1, name: 'المحادثات' })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByText('معاينة')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });
});
