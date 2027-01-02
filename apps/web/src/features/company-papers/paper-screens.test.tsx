import { focusManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { testUser } from '../../test/fake-api';
import {
  fakePapers,
  HOLDER_PERMISSIONS,
  licence,
  paperId,
  passport,
  person,
  type FakePapers,
} from '../../test/fake-papers';
import { renderApp } from '../../test/render-app';

const PERSON = `/company/people/${person().id}`;

async function open(path: string, server: FakePapers = {}) {
  const papers = fakePapers(server);
  await renderApp({
    path,
    language: 'en',
    apiClient: papers.client,
    user: testUser({ companyPermissions: [...HOLDER_PERMISSIONS] }),
  });
  return papers;
}

const openDialog = () => within(screen.getByRole('dialog'));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a draft that was left behind', () => {
  const draft = passport({ id: paperId('0c002'), state: 'draft', rowVersion: 4 });

  it('can_be_removed_after_a_question', async () => {
    const server = await open(PERSON, { papers: [draft] });

    await userEvent.click(await screen.findByRole('button', { name: 'Remove Passport draft' }));
    expect(server.sent('removePersonDocument')).toHaveLength(0);
    await userEvent.click(openDialog().getByRole('button', { name: 'Remove draft' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(server.sent('removePersonDocument')[0]).toMatchObject({
      params: { documentId: draft.id },
      ifMatch: 4,
    });
  });

  it('keeps_focus_on_the_papers_when_the_last_one_is_removed', async () => {
    await open(PERSON, { papers: [draft] });
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Passport draft' }));

    await userEvent.click(openDialog().getByRole('button', { name: 'Remove draft' }));

    expect(await screen.findByText('No papers on file')).toBeVisible();
    expect(screen.getByRole('group', { name: 'Papers' })).toHaveFocus();
  });

  it('keeps_focus_on_the_papers_when_a_submitted_draft_loses_its_button', async () => {
    await open(PERSON, { papers: [draft], papersAfterSubmit: [passport({ id: draft.id })] });

    await userEvent.click(await screen.findByRole('button', { name: 'Submit Passport' }));

    expect(await screen.findByRole('button', { name: 'Renew Passport' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Papers' })).toHaveFocus();
  });

  it('is_not_offered_for_a_submitted_paper', async () => {
    await open(PERSON);

    expect(await screen.findByRole('button', { name: 'Renew Passport' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });
});

describe('the state of a trade licence', () => {
  const undated = licence({ expiryDate: null });
  const show = async (licenceExpiry: string | null) => {
    await open('/company/papers', { company: [undated], licenceExpiry });
    return within(await screen.findByRole('table', { name: 'Company papers' }));
  };

  it('follows_the_date_on_the_companys_record', async () => {
    const table = await show('2020-01-31');

    expect(await table.findByText('Expired')).toBeVisible();
    expect(table.getByText('31 Jan 2020')).toBeVisible();
    expect(table.queryByText('Valid')).toBeNull();
  });

  it('claims_nothing_when_the_record_has_no_date', async () => {
    const table = await show(null);

    expect(await table.findByText('No date on record')).toBeVisible();
    expect(table.queryByText('Valid')).toBeNull();
  });
});

describe('a change of job details that somebody else got to first', () => {
  it('keeps_what_was_chosen_says_what_changed_and_asks_before_saving_over_it', async () => {
    const server = await open(PERSON, {
      personAfterChange: person({ rowVersion: 3, emirateProfile: 'abu_dhabi' }),
      refuses: { operationId: 'updatePersonRecord', status: 409, code: 'STALE_VERSION' },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Change job details' }));
    const dialog = openDialog();
    await userEvent.selectOptions(
      dialog.getByRole('combobox', { name: /Residency/ }),
      'uae_national',
    );

    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    expect(await dialog.findByText(/Somebody else changed this record/)).toBeVisible();
    expect(dialog.getByText(/Emirate rules: now Abu Dhabi/)).toBeVisible();
    expect(dialog.getByRole('combobox', { name: /Residency/ })).toHaveValue('uae_national');
    expect(server.sent('updatePersonRecord')[0]?.ifMatch).toBe(2);
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();

    await userEvent.click(dialog.getByRole('button', { name: 'Save my changes' }));
    // Only what was changed here goes on top of what is there now.
    expect(server.sent('updatePersonRecord')[1]).toMatchObject({
      ifMatch: 3,
      body: { emirateProfile: 'abu_dhabi', residencyRegime: 'uae_national' },
    });
  });
});

describe('a record that changes in another tab while the dialog is open', () => {
  it('is_not_saved_over_with_the_new_version_without_a_word', async () => {
    let now = person();
    const server = await open(PERSON, { personNow: () => now });
    await userEvent.click(await screen.findByRole('button', { name: 'Change job details' }));
    await userEvent.selectOptions(
      openDialog().getByRole('combobox', { name: /Residency/ }),
      'uae_national',
    );

    now = person({ rowVersion: 3, emirateProfile: 'abu_dhabi' });
    // Coming back to the tab reads the record again.
    focusManager.setFocused(false);
    focusManager.setFocused(true);

    expect(await openDialog().findByText(/Somebody else changed this record/)).toBeVisible();
    expect(openDialog().getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(server.sent('updatePersonRecord')).toHaveLength(0);
    focusManager.setFocused(undefined);
  });
});

describe('a person of a company that left the project', () => {
  it('is_read_only', async () => {
    await open(PERSON, {
      subcontractorHasLeft: true,
      papers: [passport(), passport({ id: paperId('0c002'), state: 'draft' })],
    });

    expect(await screen.findByText(/has left the project/)).toBeVisible();
    expect(await screen.findByRole('table', { name: 'Papers' })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /Renew|Add a paper|job details|Submit|Remove/ }),
    ).toBeNull();
  });
});

describe('typed text in a dialog', () => {
  const typeSomething = async () => {
    await open('/company/people');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a person' }));
    await userEvent.type(openDialog().getByRole('textbox', { name: /Name/ }), 'Sami');
  };

  it('is_not_dropped_by_cancel_without_a_question', async () => {
    await typeSomething();

    await userEvent.click(openDialog().getByRole('button', { name: 'Cancel' }));
    expect(openDialog().getByText('Discard what you entered?')).toBeVisible();
    await userEvent.click(openDialog().getByRole('button', { name: 'Keep editing' }));
    expect(openDialog().getByRole('textbox', { name: /Name/ })).toHaveValue('Sami');

    await userEvent.click(openDialog().getByRole('button', { name: 'Close' }));
    await userEvent.click(openDialog().getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('saves_nothing_when_the_person_keeps_editing', async () => {
    await typeSomething();
    await userEvent.click(openDialog().getByRole('button', { name: 'Cancel' }));

    await userEvent.click(openDialog().getByRole('button', { name: 'Keep editing' }));

    // A footer button reused as the submit button would have sent the form with that click.
    expect(openDialog().queryByText('Fill in this field.')).toBeNull();
  });

  it('puts_focus_on_keeping_the_text', async () => {
    await typeSomething();

    await userEvent.keyboard('{Tab}');
    await userEvent.click(openDialog().getByRole('button', { name: 'Cancel' }));

    expect(openDialog().getByRole('button', { name: 'Keep editing' })).toHaveFocus();
  });

  it('holds_back_a_reload', async () => {
    await typeSomething();

    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);

    expect(leaving.defaultPrevented).toBe(true);
  });

  it('asks_nothing_when_nothing_was_typed', async () => {
    await open('/company/people');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a person' }));
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);

    await userEvent.click(openDialog().getByRole('button', { name: 'Cancel' }));

    expect(leaving.defaultPrevented).toBe(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('the people on a phone', () => {
  it('are_a_list_with_name_job_and_the_next_paper_to_expire', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 599px)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));

    await open('/company/people');

    const list = await screen.findByRole('list', { name: 'Staff papers' });
    const row = await within(list).findByRole('link', { name: /Imran Qureshi/ });
    expect(row).toHaveAttribute('href', PERSON);
    await waitFor(() => {
      expect(row).toHaveTextContent(/Site engineer/);
    });
    expect(row).toHaveTextContent(/Passport/);
    expect(row).toHaveTextContent(/1 Jun 2020/);
    expect(row).toHaveTextContent(/Expired/);
    expect(screen.queryByRole('table')).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('the search for a person', () => {
  it('asks_the_server_in_the_body_and_says_when_nobody_is_found', async () => {
    const server = await open('/company/people');
    const field = await screen.findByRole('searchbox', { name: 'Search by name or number' });

    await userEvent.type(field, 'Nobody{Enter}');

    expect(await screen.findByText('Nobody found')).toBeVisible();
    expect(server.sent('searchPersonRecords')[0]).toMatchObject({ body: { q: 'Nobody' } });
  });
});
