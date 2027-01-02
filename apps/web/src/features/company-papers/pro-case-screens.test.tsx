import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { testUser } from '../../test/fake-api';
import {
  CASE_ID,
  caseItem,
  fakeCases,
  HR_CASE_PERMISSIONS,
  ITEM_ID,
  PRO_CASE_PERMISSIONS,
  PRO_ID,
  proCase,
  type FakeCases,
} from '../../test/fake-cases';
import { HOLDER_PERMISSIONS, paperId, person } from '../../test/fake-papers';
import { renderApp } from '../../test/render-app';

const CASE = `/company/pro-cases/${CASE_ID}`;
const ME = testUser().userId;

async function open(
  path: string,
  permissions: readonly string[],
  server: FakeCases = {},
  language: 'en' | 'ar' = 'en',
) {
  const cases = fakeCases(server);
  await renderApp({
    path,
    language,
    apiClient: cases.client,
    user: testUser({ companyPermissions: [...permissions] }),
  });
  return cases;
}

const dialog = () => within(screen.getByRole('dialog'));
const button = (name: string) => screen.queryByRole('button', { name });
const mine = { assignedProUserId: ME, assignedProName: 'Dev User' };

describe('the list of cases', () => {
  it('names_whose_case_it_is_and_says_that_it_is_late', async () => {
    const server = await open('/company/pro-cases', PRO_CASE_PERMISSIONS);

    const row = (await screen.findByRole('link', { name: 'Imran Qureshi' })).closest('tr');
    expect(row).toHaveTextContent('Gulf Build');
    expect(row).toHaveTextContent('Renew the residence visa');
    expect(row).toHaveTextContent('Overdue');
    expect(row).toHaveTextContent('Nobody yet');

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'State' }), 'blocked');
    await waitFor(() => {
      expect(server.sent('listProCases').at(-1)?.query).toMatchObject({ status: 'blocked' });
    });
  });

  it('is_not_a_page_without_the_right_to_see_cases', async () => {
    await open('/company/pro-cases', HOLDER_PERMISSIONS);

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });
});

describe('a case, for the PRO', () => {
  it('is_started_with_the_version_that_was_read', async () => {
    const server = await open(CASE, PRO_CASE_PERMISSIONS);

    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));

    await waitFor(() => {
      expect(server.sent('changeProCase')[0]).toMatchObject({
        params: { caseId: CASE_ID, command: 'start' },
        ifMatch: 4,
        body: {},
      });
    });
    // Handing over and cancelling are the company's.
    expect(button('Choose the PRO')).not.toBeInTheDocument();
    expect(button('Cancel the case')).not.toBeInTheDocument();
    // Nothing is uploaded to a case nobody has.
    expect(button('Add the renewed Passport')).not.toBeInTheDocument();
    expect(screen.getByText('Start the case to add the renewed paper.')).toBeInTheDocument();
  });

  it('is_blocked_only_with_a_reason', async () => {
    const server = await open(CASE, PRO_CASE_PERMISSIONS);

    await userEvent.click(await screen.findByRole('button', { name: 'Mark as blocked' }));
    await userEvent.click(dialog().getByRole('button', { name: 'Confirm' }));
    expect(server.sent('changeProCase')).toHaveLength(0);
    await userEvent.type(dialog().getByRole('textbox', { name: /Reason/ }), 'No photo yet');
    await userEvent.click(dialog().getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(server.sent('changeProCase')[0]).toMatchObject({
        params: { command: 'block' },
        body: { note: 'No photo yet' },
      });
    });
  });

  it('takes_the_renewed_paper_as_a_draft', async () => {
    const server = await open(CASE, PRO_CASE_PERMISSIONS, {
      found: proCase({ status: 'in_progress', ...mine }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Add the renewed Passport' }));
    await userEvent.type(dialog().getByRole('textbox', { name: /Number/ }), 'N1234567');
    const expiry = dialog().getByLabelText(/Expiry date/);
    await userEvent.type(expiry, '2031-01-01');
    await userEvent.click(dialog().getByRole('button', { name: 'Save draft' }));

    await waitFor(() => {
      expect(server.sent('renewPersonDocumentForProCase')[0]).toMatchObject({
        params: { caseId: CASE_ID, itemId: ITEM_ID },
        body: { number: 'N1234567', expiryDate: '2031-01-01' },
      });
    });
    expect(server.sent('renewPersonDocumentForProCase')[0]?.body).not.toHaveProperty('submit');
  });

  it('asks_for_one_renewal_of_a_paper_and_says_who_submits_it', async () => {
    await open(CASE, PRO_CASE_PERMISSIONS, {
      found: proCase({
        status: 'in_progress',
        ...mine,
        items: [caseItem(), caseItem({ id: 'draft', role: 'renewal', state: 'draft' })],
      }),
    });

    expect(await screen.findByText(/Submit the renewed paper/)).toBeInTheDocument();
    expect(button('Add the renewed Passport')).not.toBeInTheDocument();
  });

  it('changes_nothing_on_a_case_of_another_PRO', async () => {
    await open(CASE, [...PRO_CASE_PERMISSIONS, ...HR_CASE_PERMISSIONS], {
      found: proCase({ status: 'in_progress', assignedProUserId: PRO_ID }),
    });

    await screen.findByRole('button', { name: 'Files of Passport' });
    expect(button('Add the renewed Passport')).not.toBeInTheDocument();
  });
});

describe('a case, for HR', () => {
  it('is_handed_to_a_PRO_or_back_to_the_pool', async () => {
    const server = await open(CASE, HR_CASE_PERMISSIONS);

    await userEvent.click(await screen.findByRole('button', { name: 'Choose the PRO' }));
    await userEvent.selectOptions(
      await dialog().findByRole('combobox', { name: 'PRO' }),
      await dialog().findByRole('option', { name: 'Priya Officer' }),
    );
    await userEvent.click(dialog().getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(server.sent('assignProCase')[0]).toMatchObject({
        body: { proUserId: PRO_ID },
        ifMatch: 4,
      });
    });
    expect(button('Start')).not.toBeInTheDocument();
    // The files are read on the person's own page.
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument();
    expect(button('Files of Passport')).not.toBeInTheDocument();
    expect(screen.getByText('Before the site visit')).toBeInTheDocument();
  });

  it('leads_to_the_papers_of_the_person_when_they_may_read_them', async () => {
    await open(CASE, [...HR_CASE_PERMISSIONS, 'person_document:view']);

    expect(await screen.findByRole('link', { name: 'Open their papers' })).toHaveAttribute(
      'href',
      `/company/people/${person().id}`,
    );
  });

  it('takes_one_of_two_papers_off_the_case_with_a_reason', async () => {
    const two = proCase({
      items: [caseItem(), caseItem({ id: paperId('0ca05'), typeCode: 'P-EID' })],
    });
    const { sent } = await open(CASE, HR_CASE_PERMISSIONS, { found: two });

    const [first] = await screen.findAllByRole('button', { name: /^Take off the case:/ });
    if (first === undefined) throw new Error('No paper can be taken off.');
    await userEvent.click(first);
    await userEvent.click(dialog().getByRole('button', { name: 'Confirm' }));
    expect(sent('removeProCaseItem')).toHaveLength(0);
    await userEvent.type(dialog().getByRole('textbox', { name: /Reason/ }), 'Renewed elsewhere');
    await userEvent.click(dialog().getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(sent('removeProCaseItem')[0]).toMatchObject({
        params: { caseId: CASE_ID, itemId: ITEM_ID },
        body: { reason: 'Renewed elsewhere' },
        ifMatch: 4,
      });
    });
  });

  it('offers_nothing_on_a_closed_case', async () => {
    await open(CASE, HR_CASE_PERMISSIONS, { found: proCase({ status: 'completed' }) });

    await screen.findByRole('heading', { name: 'History' });
    expect(button('Choose the PRO')).not.toBeInTheDocument();
    expect(button('Cancel the case')).not.toBeInTheDocument();
  });

  it('names_in_the_history_the_paper_a_line_is_about', async () => {
    const line = proCase().timeline[0];
    if (line === undefined) throw new Error('The fake case has no history.');
    const removed = {
      ...line,
      kind: 'paper_removed',
      note: 'Wrong paper',
      paper: { nameEn: 'Residence visa', nameAr: 'تأشيرة الإقامة' },
    };
    await open(CASE, HR_CASE_PERMISSIONS, { found: proCase({ timeline: [removed] }) });

    const history = await screen.findByRole('list', { name: 'History' });

    expect(history).toHaveTextContent('Residence visa');
  });

  it('reads_in_Arabic_without_a_serious_accessibility_fault', async () => {
    await open(CASE, HR_CASE_PERMISSIONS, {}, 'ar');

    expect(await screen.findByRole('heading', { name: 'السجل' })).toBeInTheDocument();
    expect(screen.getByText(/الخليج للبناء/)).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('send to PRO', () => {
  const PERSON = `/company/people/${person().id}`;

  it('sends_a_current_paper_and_opens_the_case', async () => {
    const server = await open(PERSON, [...HOLDER_PERMISSIONS, ...HR_CASE_PERMISSIONS]);

    await userEvent.click(await screen.findByRole('button', { name: 'Send Passport to the PRO' }));
    await userEvent.type(dialog().getByRole('textbox', { name: /Note/ }), 'Urgent');
    await userEvent.click(dialog().getByRole('button', { name: 'Send to PRO' }));

    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument();
    expect(server.sent('sharePersonDocumentWithPro')[0]).toMatchObject({
      params: { personId: person().id },
      body: { note: 'Urgent' },
    });
    // Left alone, the server reads the renewal from the paper.
    expect(server.sent('sharePersonDocumentWithPro')[0]?.body).not.toHaveProperty(
      'requestedAction',
    );
  });

  it('offers_instead_of_renewing_only_to_cancel_correct_or_other_with_a_note', async () => {
    const server = await open(PERSON, [...HOLDER_PERMISSIONS, ...HR_CASE_PERMISSIONS]);
    await userEvent.click(await screen.findByRole('button', { name: 'Send Passport to the PRO' }));
    const action = dialog().getByRole('combobox', { name: 'What is needed' });

    expect([...action.querySelectorAll('option')].map((option) => option.value)).toEqual([
      '',
      'cancel_document',
      'correct_document',
      'other',
    ]);
    await userEvent.selectOptions(action, 'other');
    expect(dialog().getByRole('textbox', { name: /Note/ })).toBeRequired();
    await userEvent.click(dialog().getByRole('button', { name: 'Send to PRO' }));

    expect(server.sent('sharePersonDocumentWithPro')).toHaveLength(0);
  });

  it('is_not_offered_without_the_right_to_open_cases', async () => {
    await open(PERSON, HOLDER_PERMISSIONS);

    await screen.findByRole('button', { name: 'Renew Passport' });
    expect(button('Send Passport to the PRO')).not.toBeInTheDocument();
  });
});
