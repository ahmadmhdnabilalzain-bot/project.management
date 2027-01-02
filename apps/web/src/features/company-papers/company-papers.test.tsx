import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { testUser } from '../../test/fake-api';
import {
  fakePapers,
  HOLDER_PERMISSIONS,
  licence,
  paperId,
  passport,
  person,
  SUB_ID,
  type FakePapers,
} from '../../test/fake-papers';
import { TEST_ORGANISATION_ID } from '../../test/fake-ids';
import { renderApp } from '../../test/render-app';

const PERSON = `/company/people/${person().id}`;

interface Options {
  readonly companyPermissions?: readonly string[];
  readonly language?: 'en' | 'ar';
}

async function open(
  path: string,
  server: FakePapers = {},
  { companyPermissions = HOLDER_PERMISSIONS, language = 'en' }: Options = {},
) {
  const papers = fakePapers(server);
  await renderApp({
    path,
    language,
    apiClient: papers.client,
    user: testUser({ companyPermissions: [...companyPermissions] }),
  });
  return papers;
}
const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });

describe('staff papers', () => {
  it('says_that_a_person_has_left_and_offers_no_change', async () => {
    await open(PERSON, { people: [person({ status: 'offboarded' })] });

    await heading(person().fullName);

    expect(await screen.findByText('Left the company. This record is closed.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Change job details' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a paper' })).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('says_that_leaving_cannot_be_undone_before_it_is_confirmed', async () => {
    const actor = userEvent.setup();
    const papers = await open(PERSON, { personAfterChange: person({ status: 'offboarded' }) });
    await heading(person().fullName);

    await actor.click(await screen.findByRole('button', { name: 'Record as left' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/This cannot be undone/)).toBeVisible();
    await actor.click(dialog.getByRole('button', { name: 'Confirm that they left' }));
    expect(papers.sent('offboardPerson')).toEqual([]);
    await actor.type(dialog.getByLabelText(/Last day of work/), '2026-05-31');
    await actor.click(dialog.getByRole('button', { name: 'Confirm that they left' }));

    expect(await screen.findByText('Left the company. This record is closed.')).toBeVisible();
    expect(papers.sent('offboardPerson')).toMatchObject([
      { body: { endOfServiceAt: '2026-05-31' }, ifMatch: person().rowVersion },
    ]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Papers' })).toHaveFocus();
    });
  });

  it('offers_no_one_without_the_permission_to_record_a_departure', async () => {
    await open(
      PERSON,
      {},
      {
        companyPermissions: HOLDER_PERMISSIONS.filter((each) => each !== 'worker:offboard'),
      },
    );

    await screen.findByRole('button', { name: 'Change job details' });

    expect(screen.queryByRole('button', { name: 'Record as left' })).not.toBeInTheDocument();
  });

  it('lists_people_with_their_company_job_and_the_state_of_their_papers', async () => {
    await open('/company/people', {
      people: [
        person(),
        person({
          id: paperId('0b002'),
          fullName: 'Ravi Nair',
          staffRoleId: null,
          papers: { onFile: 0, expired: 0, expiringSoon: 0, next: null },
        }),
      ],
    });

    const rowOf = (link: HTMLElement) => within(link.closest('tr') ?? document.body);
    const imran = rowOf(await screen.findByRole('link', { name: 'Imran Qureshi' }));
    expect(await imran.findByText('Delta Steel')).toBeVisible();
    expect(imran.getByText('Site engineer')).toBeVisible();
    expect(imran.getByText('3 papers on file')).toBeVisible();
    expect(imran.getByText('1 expired')).toBeVisible();
    expect(imran.getByText('1 due within 90 days')).toBeVisible();
    const ravi = rowOf(screen.getByRole('link', { name: 'Ravi Nair' }));
    expect(ravi.getByText('Job not entered yet')).toBeVisible();
    expect(ravi.getByText('No papers on file')).toBeVisible();
    expect(await seriousViolations()).toEqual([]);
  });

  it('adds_a_person_for_a_subcontractor_it_holds', async () => {
    const server = await open('/company/people');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a person' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(server.sent('createPersonRecord')).toHaveLength(0);

    await userEvent.type(dialog.getByRole('textbox', { name: /Name/ }), 'Sami Haddad');
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: 'Company' }), SUB_ID);
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /Job/ }), 'Site engineer');
    // Neither set of rules is guessed for a person: both have to be chosen.
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(server.sent('createPersonRecord')).toHaveLength(0);
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /Emirate rules/ }), 'dubai');
    await userEvent.selectOptions(
      dialog.getByRole('combobox', { name: /Residency/ }),
      'expatriate',
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    expect(server.sent('createPersonRecord')[0]?.body).toMatchObject({
      fullName: 'Sami Haddad',
      employerOrganisationId: SUB_ID,
      emirateProfile: 'dubai',
      residencyRegime: 'expatriate',
    });
  });

  it('shows_one_person_with_each_paper_and_only_the_mask_of_its_number', async () => {
    await open(PERSON, {
      papers: [passport(), passport({ id: paperId('0c002'), state: 'draft', expiryDate: null })],
    });

    expect(await heading('Imran Qureshi')).toBeVisible();
    const table = await screen.findByRole('table', { name: 'Papers' });
    expect(await within(table).findAllByText('Passport')).toHaveLength(2);
    expect(within(table).getAllByText('••••1905')).toHaveLength(2);
    expect(within(table).getByText('Expired')).toBeVisible();
    expect(within(table).getByRole('button', { name: 'Renew Passport' })).toBeVisible();
    expect(within(table).getByRole('button', { name: 'Submit Passport' })).toBeVisible();
    expect(await seriousViolations()).toEqual([]);
  });

  it('renews_a_paper_with_the_new_expiry_date_and_submits_it', async () => {
    const server = await open(PERSON);
    await userEvent.click(await screen.findByRole('button', { name: 'Renew Passport' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Save and submit' }));
    expect(server.sent('renewPersonDocument')).toHaveLength(0);

    await userEvent.type(dialog.getByRole('textbox', { name: /Number/ }), 'Y1234567');
    await userEvent.type(dialog.getByLabelText(/Expiry date/), '2031-05-01');
    await userEvent.click(dialog.getByRole('button', { name: 'Save and submit' }));

    expect(server.sent('renewPersonDocument')[0]?.body).toMatchObject({
      number: 'Y1234567',
      expiryDate: '2031-05-01',
      submit: true,
    });
    // One request, so a refusal leaves no draft behind.
    expect(server.sent('submitPersonDocument')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps_what_was_typed_beside_a_refusal', async () => {
    await open(PERSON, {
      refuses: {
        operationId: 'renewPersonDocument',
        status: 422,
        code: 'DOCUMENT_ALREADY_SUPERSEDED',
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Renew Passport' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByRole('textbox', { name: /Number/ }), 'Y1234567');
    await userEvent.type(dialog.getByLabelText(/Expiry date/), '2031-05-01');
    await userEvent.click(dialog.getByRole('button', { name: 'Save and submit' }));

    expect(await dialog.findByText(/renewal is already open/)).toBeVisible();
    expect(dialog.getByText('Nothing was saved.')).toBeVisible();
    expect(dialog.queryByText(/page could not be shown/i)).toBeNull();
    expect(dialog.getByRole('textbox', { name: /Number/ })).toHaveValue('Y1234567');
  });

  it('leaves_focus_on_the_papers_when_the_renewed_row_loses_its_button', async () => {
    await open(PERSON, { papersAfterSubmit: [passport({ state: 'superseded' })] });
    await userEvent.click(await screen.findByRole('button', { name: 'Renew Passport' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByRole('textbox', { name: /Number/ }), 'Y1234567');
    await userEvent.type(dialog.getByLabelText(/Expiry date/), '2031-05-01');
    dialog.getByRole('button', { name: 'Save and submit' }).focus();
    await userEvent.keyboard('{Enter}');

    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Papers' })).toHaveFocus();
    });
  });

  it('draws_no_footer_under_a_table_with_nothing_more_to_show', async () => {
    await open('/company/people');
    const table = await screen.findByRole('table', { name: 'Staff papers' });

    expect(table.parentElement?.querySelector(':scope > .border-t')).toBeNull();
  });

  it('says_the_names_could_not_be_loaded_instead_of_leaving_them_blank', async () => {
    await open('/company/people', {
      refuses: { operationId: 'listHeldCompanies', status: 500, code: 'INTERNAL_ERROR' },
    });

    expect(await screen.findByText('This could not be loaded')).toBeVisible();
  });

  it('offers_no_change_to_somebody_who_may_only_read', async () => {
    await open(PERSON, {}, { companyPermissions: ['worker:view', 'person_document:view'] });

    expect(await screen.findByRole('table', { name: 'Papers' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Renew|Add a paper|job details/ })).toBeNull();
  });
});

describe('company papers', () => {
  it('shows_the_companys_own_and_those_of_a_subcontractor_it_holds', async () => {
    const server = await open('/company/papers', {
      company: [
        licence(),
        licence({ id: paperId('0f002'), companyOrganisationId: SUB_ID, referenceNo: 'DED-2002' }),
      ],
    });

    expect(await screen.findByText('DED-1001')).toBeVisible();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Company' }), SUB_ID);
    expect(await screen.findByText('DED-2002')).toBeVisible();
    expect(screen.queryByText('DED-1001')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add a company paper' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.selectOptions(
      dialog.getByRole('combobox', { name: /Type/ }),
      'Employer liability',
    );
    await userEvent.type(dialog.getByLabelText(/Expiry date/), '2031-05-01');
    await userEvent.click(dialog.getByRole('button', { name: 'Save and submit' }));
    expect(server.sent('createCompanyDocument')[0]?.body).toMatchObject({
      companyOrganisationId: SUB_ID,
      expiryDate: '2031-05-01',
    });
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('a trade licence', () => {
  it('is_saved_without_an_expiry_date_which_the_companys_record_holds', async () => {
    const server = await open('/company/papers');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a company paper' }));
    const dialog = within(screen.getByRole('dialog'));
    const types = dialog.getByRole('combobox', { name: /Type/ });
    expect(within(types).queryByRole('option', { name: 'Held elsewhere' })).toBeNull();

    await userEvent.selectOptions(types, 'Trade licence');

    expect(dialog.queryByLabelText(/Expiry date/)).toBeNull();
    expect(dialog.getByText(/kept on the company’s record/)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Save and submit' }));
    expect(server.sent('createCompanyDocument')[0]?.body).toMatchObject({ expiryDate: null });
  });
});

describe('a subcontractor that left the project', () => {
  it('keeps_its_name_and_takes_no_new_records', async () => {
    await open('/company/papers', {
      subcontractorHasLeft: true,
      company: [licence({ companyOrganisationId: SUB_ID, referenceNo: 'DED-2002' })],
    });

    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Company' }), SUB_ID);

    expect(await screen.findByText('DED-2002')).toBeVisible();
    expect(screen.getByRole('option', { name: 'Delta Steel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add a company paper|Renew/ })).toBeNull();
  });

  it('is_named_for_its_people_and_not_offered_for_a_new_one', async () => {
    await open('/company/people', { subcontractorHasLeft: true });
    expect(await screen.findByText('Delta Steel')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Add a person' }));

    expect(
      within(screen.getByRole('dialog')).queryByRole('combobox', { name: 'Company' }),
    ).toBeNull();
  });
});

describe('what expires', () => {
  const item = (tail: string, days: number, personName: string | null) => ({
    kind: personName === null ? ('company' as const) : ('person' as const),
    documentId: paperId(tail),
    typeCode: personName === null ? 'O-TRADE' : 'P-PASSPORT',
    expiryDate: new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10),
    companyOrganisationId: TEST_ORGANISATION_ID,
    personId: personName === null ? null : paperId('0b001'),
    personName,
  });

  it('groups_by_the_days_left_and_links_to_whose_it_is', async () => {
    await open('/company/expiry', {
      expiry: [
        item('0c001', -5, 'Imran Qureshi'),
        item('0f001', 20, null),
        item('0c003', 75, 'Ravi Nair'),
      ],
    });

    const expired = within(await screen.findByRole('table', { name: 'Expired' }));
    expect(expired.getByRole('link', { name: 'Imran Qureshi' })).toHaveAttribute('href', PERSON);
    const month = within(screen.getByRole('table', { name: 'Due within 30 days' }));
    expect(await month.findByRole('link', { name: 'Gulf Build' })).toBeVisible();
    expect(screen.getByRole('table', { name: 'Due in 61 to 90 days' })).toBeVisible();
    expect(screen.queryByRole('table', { name: 'Due in 31 to 60 days' })).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('who sees these pages', () => {
  it.each(['/company/people', PERSON, '/company/papers', '/company/expiry'])(
    'is_not_there_without_a_company_role: %s',
    async (path) => {
      const server = await open(path, {}, { companyPermissions: [] });

      expect(await heading(/not found|not here/i)).toBeVisible();
      expect(server.sent('listPersonRecords')).toHaveLength(0);
      expect(screen.queryByRole('link', { name: 'Staff papers' })).toBeNull();
    },
  );

  it('puts_them_in_the_menu_for_the_holder_in_arabic', async () => {
    await open('/company/people', {}, { language: 'ar' });

    expect(await heading('وثائق العاملين')).toBeVisible();
    expect(await screen.findByText('3 وثائق')).toBeVisible();
    expect(screen.getByText('دلتا للحديد')).toBeVisible();
    const menu = within(screen.getByRole('navigation', { name: 'التنقل الرئيسي' }));
    expect(menu.getByRole('link', { name: 'وثائق الشركات' })).toHaveAttribute(
      'href',
      '/company/papers',
    );
    expect(await seriousViolations()).toEqual([]);
  });
});
