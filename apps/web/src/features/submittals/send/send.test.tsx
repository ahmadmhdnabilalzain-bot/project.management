import {
  confirmContactRoute,
  createContactRoute,
  createPrintRoute,
  createSendRoute,
  getTransmittalRoute,
  listContactsRoute,
  listSendsRoute,
  retireContactRoute,
  type Contact,
  type PackFailure,
  type RouteContract,
  type Send,
  type SubmittalDetail,
} from '@pm/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CallOptions } from '../../../api/client';
import { TEST_ORGANISATION_ID, TEST_PROJECT } from '../../../test/fake-api';
import { attachment, fakeSubmittals, reviewStep, submittal } from '../../../test/fake-submittals';
import { renderApp } from '../../../test/render-app';

vi.mock('../../document-control/sheet-viewer', () => ({
  SheetViewer: ({ label }: { label: string }) => <p>viewer: {label}</p>,
}));

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${submittal().id}`;
const SHEET = attachment({ id: id('0c001'), filename: 'review sheet.pdf' });
const SUBCONTRACTOR = id('000f1');
const MAY_SEND = [
  'submittal:view',
  'submittal:send_subcontractor',
  'subcontractor_contact:view',
  'subcontractor_contact:manage',
];

const returned = (changes: Partial<SubmittalDetail> = {}) =>
  submittal({
    state: 'returned',
    outcome: 'revise_and_resubmit',
    outcomeCode: 'C',
    ownerOrganisationId: TEST_ORGANISATION_ID,
    subcontractorOrganisationId: SUBCONTRACTOR,
    reviewSteps: [
      reviewStep({
        status: 'decided',
        outcome: 'revise_and_resubmit',
        outcomeCode: 'C',
        decidedAt: '2026-12-20T06:00:00.000Z',
      }),
    ],
    reviewSheets: [
      {
        revisionId: id('0f101'),
        revisionNo: 0,
        stepId: id('0e001'),
        organisationId: id('0000b'),
        organisationName: 'Gulf Design',
        state: 'ready',
        file: { attachmentId: SHEET.id, filename: SHEET.filename },
      },
    ],
    ...changes,
  });

const contact = (changes: Partial<Contact> = {}): Contact => ({
  id: id('0d001'),
  subcontractorOrganisationId: SUBCONTRACTOR,
  subcontractorName: 'Gulf Flooring',
  name: 'Site office',
  email: 'site@example.com',
  addressUnreadable: false,
  state: 'confirmed',
  addedByName: 'Omar',
  addedByMe: false,
  confirmedByName: 'Sara',
  createdAt: '2026-12-21T06:00:00.000Z',
  rowVersion: 2,
  ...changes,
});

const sent = (changes: Partial<Send> = {}): Send => ({
  id: id('0e101'),
  revisionNo: 0,
  contactId: contact().id,
  contactName: 'Site office',
  subcontractorName: 'Gulf Flooring',
  note: 'For your action',
  files: [{ attachmentId: SHEET.id, kind: 'sheet', filename: SHEET.filename, sizeBytes: 100 }],
  state: 'sent',
  failureCode: null,
  sentByName: 'Sara',
  transmittalRef: null,
  createdAt: '2026-12-22T06:00:00.000Z',
  finishedAt: '2026-12-22T06:01:00.000Z',
  ...changes,
});

async function open({
  record = returned(),
  contacts = [contact()],
  sends = [] as Send[],
  permissions = MAY_SEND,
  pack = null as string | null,
  packFailure = null as PackFailure | null,
} = {}) {
  const base = fakeSubmittals({ records: [record], files: [SHEET] });
  const made: { route: string; options: CallOptions }[] = [];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const answer = (status: number, data: unknown) => {
      made.push({ route: route.operationId, options });
      return Promise.resolve({ status, data });
    };
    switch (route.operationId) {
      case listContactsRoute.operationId:
        return answer(200, { data: contacts });
      case listSendsRoute.operationId:
        return answer(200, { data: sends });
      case createPrintRoute.operationId:
        return answer(201, { transmittalId: id('0a007'), transmittalRef: 'TRS-0007' });
      case getTransmittalRoute.operationId:
        return answer(200, { packAttachmentId: pack, packFailure });
      case createSendRoute.operationId:
        return answer(202, sent({ state: 'waiting', finishedAt: null }));
      case createContactRoute.operationId:
        return answer(201, contact({ state: 'unconfirmed', addedByMe: true }));
      case confirmContactRoute.operationId:
        return answer(200, contact());
      case retireContactRoute.operationId:
        return answer(200, contact({ state: 'retired', email: null }));
      default:
        return base.client.call(route, options);
    }
  });
  await renderApp({ path: RECORD, permissions, apiClient: { call } as never });
  await screen.findByRole('heading', { level: 2, name: 'Files' });
  const asked = (route: RouteContract) =>
    made.filter((entry) => entry.route === route.operationId).map((entry) => entry.options);
  return { asked, user: userEvent.setup() };
}

const button = () => screen.queryByRole('button', { name: 'Send to a subcontractor' });
/** Each step is a dialog of its own, so it is looked up again after a step. */
const step = () => screen.getByRole('dialog');
const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'Send to a subcontractor' }));
  return screen.findByRole('dialog');
};

describe('sending the answer to a subcontractor', () => {
  it('shows_what_will_leave_before_it_is_sent', async () => {
    const { user, asked } = await open();
    const dialog = await openDialog(user);
    await user.selectOptions(
      await within(dialog).findByRole('combobox', { name: 'Send to' }),
      contact().id,
    );
    await user.type(within(dialog).getByRole('textbox', { name: /Message/ }), 'For your action');
    await user.click(within(dialog).getByRole('button', { name: 'Preview' }));

    expect(step()).toHaveTextContent('site@example.com');
    expect(step()).toHaveTextContent('Gulf Flooring');
    expect(step()).toHaveTextContent(SHEET.filename);
    expect(step()).toHaveTextContent('For your action');
    expect(asked(createSendRoute)).toHaveLength(0);

    await user.click(within(step()).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(asked(createSendRoute)[0]?.body).toEqual({
      revisionNo: 0,
      contactId: contact().id,
      attachmentIds: [SHEET.id],
      note: 'For your action',
    });
    expect(asked(createSendRoute)[0]?.idempotencyKey).toBeDefined();
  });

  it('asks_before_escape_throws_away_a_note_also_after_preview_and_back', async () => {
    const { user } = await open();
    const dialog = await openDialog(user);
    await user.selectOptions(
      await within(dialog).findByRole('combobox', { name: 'Send to' }),
      contact().id,
    );
    await user.type(within(dialog).getByRole('textbox', { name: /Message/ }), 'For your action');
    await user.click(within(dialog).getByRole('button', { name: 'Preview' }));
    const escape = () => fireEvent(step(), new Event('cancel', { cancelable: true }));

    // On the preview, which holds no field of its own.
    escape();
    expect(within(step()).getByRole('alert')).toHaveTextContent('Discard what you entered?');
    await user.click(within(step()).getByRole('button', { name: 'Keep editing' }));
    // The preview has no field to go back to: the focus stays in the dialog.
    expect(step()).toContainElement(document.activeElement as HTMLElement);
    await user.click(within(step()).getByRole('button', { name: 'Back' }));

    escape();

    expect(within(step()).getByRole('alert')).toHaveTextContent('Discard what you entered?');
    expect(within(step()).getByRole('textbox', { name: /Message/ })).toHaveValue('For your action');
  });

  it.each([
    ['without the right', { permissions: ['submittal:view'] }],
    ['for work of no subcontractor', { record: returned({ subcontractorOrganisationId: null }) }],
    ['for another company', { record: returned({ ownerOrganisationId: id('0000b') }) }],
    ['before the answer', { record: returned({ state: 'in_review' }) }],
  ])('offers_nothing_%s', async (_why, setup) => {
    await open(setup);
    expect(button()).not.toBeInTheDocument();
  });

  it('adds_a_contact_that_someone_else_has_to_confirm', async () => {
    const { user, asked } = await open({ contacts: [] });
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('button', { name: 'Add a contact' }));
    await user.type(within(step()).getByRole('textbox', { name: 'Name' }), 'Site office');
    await user.type(
      within(step()).getByRole('textbox', { name: 'Email address' }),
      'a@example.com',
    );
    await user.click(within(step()).getByRole('button', { name: 'Add' }));
    expect(await within(step()).findByRole('status')).toHaveTextContent('Someone else');
    expect(asked(createContactRoute)[0]?.body).toEqual({
      subcontractorOrganisationId: SUBCONTRACTOR,
      name: 'Site office',
      email: 'a@example.com',
    });
  });

  it('confirms_by_typing_the_address_that_is_not_shown', async () => {
    const waiting = contact({ state: 'unconfirmed', email: null, confirmedByName: null });
    const { user, asked } = await open({ contacts: [waiting] });
    const dialog = await openDialog(user);
    await user.click(await within(dialog).findByRole('button', { name: 'Confirm Site office' }));
    await user.type(
      within(step()).getByRole('textbox', { name: 'Email address' }),
      'a@example.com',
    );
    await user.click(within(step()).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(asked(confirmContactRoute)).toHaveLength(1);
    });
    expect(asked(confirmContactRoute)[0]).toMatchObject({
      body: { email: 'a@example.com' },
      ifMatch: waiting.rowVersion,
    });
  });

  it('asks_before_it_retires_a_contact', async () => {
    const { user, asked } = await open();
    const dialog = await openDialog(user);
    await user.click(await within(dialog).findByRole('button', { name: 'Retire Site office' }));
    expect(asked(retireContactRoute)).toHaveLength(0);
    await user.click(within(step()).getByRole('button', { name: 'Retire and delete the address' }));
    await waitFor(() => {
      expect(asked(retireContactRoute)).toHaveLength(1);
    });
  });
});

describe('what was sent', () => {
  it('says_who_sent_what_to_whom_and_how_it_went', async () => {
    await open({
      sends: [
        sent(),
        sent({ id: id('0e102'), state: 'unknown', failureCode: 'SEND_OUTCOME_UNKNOWN' }),
      ],
    });
    const list = await screen.findByRole('region', { name: 'Sent to the subcontractor' });
    expect(list).toHaveTextContent('Site office');
    expect(list).toHaveTextContent('Sara');
    expect(list).toHaveTextContent(SHEET.filename);
    expect(list).toHaveTextContent('Handed to the mail server');
    expect(list).toHaveTextContent('Not sure it arrived');
  });
});

const toPreview = async (user: ReturnType<typeof userEvent.setup>) => {
  await openDialog(user);
  await user.selectOptions(
    await within(step()).findByRole('combobox', { name: 'Send to' }),
    contact().id,
  );
  await user.click(within(step()).getByRole('button', { name: 'Preview' }));
};

/** From the first step, with the contact chosen. */
const toPreviewFrom = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.selectOptions(
    await within(step()).findByRole('combobox', { name: 'Send to' }),
    contact().id,
  );
  await user.click(within(step()).getByRole('button', { name: 'Preview' }));
};

describe('before it is sent', () => {
  it('says_what_the_answer_was', async () => {
    const { user } = await open();
    await toPreview(user);
    expect(step()).toHaveTextContent('Revise and resubmit');
    expect(step()).toHaveTextContent('Code C');
    expect(step()).toHaveTextContent('Gulf Design');
  });

  it('tells_two_approving_companies_apart', async () => {
    const stamped = (tail: string, company: string, companyId: string) => ({
      revisionId: id('0f101'),
      revisionNo: 0,
      stepId: id('0e001'),
      organisationId: companyId,
      organisationName: company,
      state: 'ready' as const,
      file: { attachmentId: id(tail), filename: 'data sheet (reviewed).pdf' },
      sourceAttachmentId: id('0a001'),
    });
    const { user } = await open({
      record: returned({
        stampedFiles: [
          stamped('0b001', 'Gulf Design', id('0000b')),
          stamped('0b002', 'Delta Consult', id('0000c')),
        ],
      }),
    });
    const dialog = await openDialog(user);
    expect(dialog).toHaveTextContent('Delta Consult');
    expect(dialog).toHaveTextContent('Gulf Design');
    await toPreviewFrom(user);
    expect(step()).toHaveTextContent('Delta Consult');
  });

  it.each([
    ['to_this_contact', sent(), 'This answer was already sent to this contact on 22 Dec 2026'],
    [
      'to_someone_else',
      sent({ contactId: id('0d009') }),
      'This answer was already sent on 22 Dec 2026',
    ],
  ])('says_it_was_already_sent_%s', async (_who, earlier, words) => {
    const { user } = await open({ sends: [earlier] });
    await toPreview(user);
    expect(step()).toHaveTextContent(words);
  });

  it('says_nothing_of_a_send_that_did_not_leave', async () => {
    const { user } = await open({
      sends: [sent({ state: 'failed', failureCode: 'SEND_NEVER_REACHED' })],
    });
    await toPreview(user);
    expect(step()).not.toHaveTextContent('already sent');
  });
});

describe('the dialog', () => {
  it('puts_the_focus_on_the_first_field_of_each_step', async () => {
    const waiting = contact({ id: id('0d002'), name: 'Procurement', state: 'unconfirmed' });
    const { user } = await open({ contacts: [contact(), waiting] });
    await openDialog(user);
    await user.click(await within(step()).findByRole('button', { name: 'Add a contact' }));
    expect(within(step()).getByRole('textbox', { name: 'Name' })).toHaveFocus();
    await user.click(within(step()).getByRole('button', { name: 'Back' }));
    await user.click(within(step()).getByRole('button', { name: 'Confirm Procurement' }));
    expect(within(step()).getByRole('textbox', { name: 'Email address' })).toHaveFocus();
    await user.click(within(step()).getByRole('button', { name: 'Back' }));
    await user.selectOptions(
      within(step()).getByRole('combobox', { name: 'Send to' }),
      contact().id,
    );
    await user.click(within(step()).getByRole('button', { name: 'Preview' }));
    expect(within(step()).getByRole('button', { name: 'Back' })).toHaveFocus();
  });

  it('says_that_the_send_was_recorded', async () => {
    const { user } = await open();
    await toPreview(user);
    await user.click(within(step()).getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/Recorded/)).toHaveAttribute('role', 'status');
  });

  it('is_not_offered_where_no_document_will_come', async () => {
    const [sheet] = returned().reviewSheets;
    if (!sheet) throw new Error('No sheet.');
    await open({ record: returned({ reviewSheets: [{ ...sheet, state: 'failed', file: null }] }) });
    expect(button()).not.toBeInTheDocument();
  });
});

describe('handed over on paper', () => {
  it('records_the_chosen_documents_and_offers_the_one_file_when_it_is_made', async () => {
    const { user, asked } = await open({ pack: id('0c009') });
    await user.click(await screen.findByRole('button', { name: 'Print for the subcontractor' }));
    await user.click(within(step()).getByRole('button', { name: 'Record and make the file' }));
    expect(await screen.findByText(/TRS-0007\. The file is ready/)).toHaveAttribute(
      'role',
      'status',
    );
    expect(screen.getByRole('button', { name: 'Download the file to print' })).toBeInTheDocument();
    expect(asked(createPrintRoute)[0]?.body).toEqual({ revisionNo: 0, attachmentIds: [SHEET.id] });
  });

  it('says_that_the_file_is_still_being_made', async () => {
    const { user } = await open({ pack: null });
    await user.click(await screen.findByRole('button', { name: 'Print for the subcontractor' }));
    await user.click(within(step()).getByRole('button', { name: 'Record and make the file' }));
    expect(await screen.findByText(/The file is being made/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Download the file to print' }),
    ).not.toBeInTheDocument();
  });

  it('says_why_there_will_be_no_file_and_stops_asking', async () => {
    const { user, asked } = await open({ packFailure: 'too_large' });
    await user.click(await screen.findByRole('button', { name: 'Print for the subcontractor' }));
    await user.click(within(step()).getByRole('button', { name: 'Record and make the file' }));
    expect(await screen.findByText(/TRS-0007, but .* too large/)).toHaveAttribute('role', 'alert');
    expect(screen.queryByText(/The file is being made/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check again' })).not.toBeInTheDocument();
    expect(asked(getTransmittalRoute)).toHaveLength(1);
  });
});
