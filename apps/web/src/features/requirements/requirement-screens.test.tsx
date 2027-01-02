import {
  importRequirementsRoute,
  issueRequirementRoute,
  saveRequirementDraftRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  draft,
  fakeRequirements,
  SYSTEM,
  type FakeRequirements,
} from '../../test/fake-requirements';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/document-control/requirements`;
const DRAFT = `${REGISTER}/drafts/FA-1`;
const ISSUED = `${REGISTER}/${SYSTEM.id}`;
const READER = ['requirement:view'];
const AUTHOR = [...READER, 'requirement:manage'];
const ISSUER = [...AUTHOR, 'requirement:issue'];

async function open(path: string, server: FakeRequirements = {}, permissions = ISSUER) {
  const fake = fakeRequirements(server);
  const app = await renderApp({ path, permissions, apiClient: fake.client });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the register of specified requirements', () => {
  it('shows a reader what is issued, without drafts or actions', async () => {
    await open(REGISTER, {}, READER);

    const table = await screen.findByRole('table', { name: 'Issued' });
    expect(await within(table).findByRole('row', { name: /CHW-1/ })).toHaveTextContent(
      'Chilled water pumps',
    );
    expect(screen.queryByRole('table', { name: /Drafts/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New system' })).not.toBeInTheDocument();
  });

  it('starts a draft only with a code that is free and a whole heading', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'New system' }));
    const dialog = screen.getByRole('dialog', { name: 'New system' });
    await screen.findByRole('row', { name: /FA-1/ });

    await userEvent.type(within(dialog).getByLabelText(/^System code/), 'fa-1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    expect(within(dialog).getByText('This code is already used')).toBeInTheDocument();
    expect(sent(saveRequirementDraftRoute)).toEqual([]);

    await userEvent.clear(within(dialog).getByLabelText(/^System code/));
    await userEvent.type(within(dialog).getByLabelText(/^System code/), 'fa-2');
    await userEvent.type(within(dialog).getByLabelText(/^Name in English/), 'Voice alarm');
    await userEvent.type(within(dialog).getByLabelText(/^Name in Arabic/), 'الإنذار الصوتي');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Discipline/), 'ELE');
    await within(dialog).findByRole('option', { name: '\u206628 31 00\u2069 Fire detection' });
    await userEvent.selectOptions(
      within(dialog).getByLabelText(/^Specification section/),
      '\u206628 31 00\u2069 Fire detection',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }));

    expect(await screen.findByRole('heading', { name: 'Draft: FA-2' })).toBeInTheDocument();
    expect(sent(saveRequirementDraftRoute)).toHaveLength(1);
    expect(sent(saveRequirementDraftRoute)[0]).not.toHaveProperty('ifMatch');
  });

  it('loads the two files and says what was read', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'Load files' }));
    const dialog = screen.getByRole('dialog', { name: 'Load files' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Load' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose the clauses file.');
    await userEvent.upload(
      within(dialog).getByLabelText('Clauses file'),
      new File(['system_code,clause\nFA-1,1'], 'clauses.csv', { type: 'text/csv' }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Load' }));

    expect(await within(dialog).findByText('FA-1: clauses 2, makers 1')).toBeInTheDocument();
    expect(sent(importRequirementsRoute)[0]?.body).toEqual({
      clausesCsv: 'system_code,clause\nFA-1,1',
    });
  });

  it('words the file choosers itself, in the language of the screen', async () => {
    await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'Load files' }));
    const dialog = screen.getByRole('dialog', { name: 'Load files' });
    expect(within(dialog).getAllByText('Choose file')).toHaveLength(2);
    expect(within(dialog).getAllByText('No file chosen')).toHaveLength(2);

    await userEvent.upload(
      within(dialog).getByLabelText('Clauses file'),
      new File(['x'], 'clauses.csv', { type: 'text/csv' }),
    );

    expect(within(dialog).getByText('clauses.csv')).toBeInTheDocument();
    expect(within(dialog).getAllByText('No file chosen')).toHaveLength(1);
  });

  it('names the bad lines of a file', async () => {
    const wrong = new ApiError({
      code: 'VALIDATION_FAILED',
      status: 400,
      operation: 'importRequirements',
      message: 'x',
      problem: {
        type: 'about:blank',
        title: 'x',
        status: 400,
        code: 'VALIDATION_FAILED',
        errors: [{ path: 'clausesCsv.line.4.value', message: 'x' }],
      },
    } as ConstructorParameters<typeof ApiError>[0]);
    await open(REGISTER, { refuseChanges: wrong });
    await userEvent.click(await screen.findByRole('button', { name: 'Load files' }));
    const dialog = screen.getByRole('dialog', { name: 'Load files' });
    await userEvent.upload(
      within(dialog).getByLabelText('Clauses file'),
      new File(['x'], 'clauses.csv', { type: 'text/csv' }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Load' }));

    expect(await within(dialog).findByText(/Clauses file, line 4/)).toHaveTextContent('value');
  });
});

describe('the editor of a draft', () => {
  it('saves what was changed with the version that was read', async () => {
    const { sent } = await open(DRAFT);
    const value = await screen.findByLabelText(/^Value/);

    await userEvent.clear(value);
    await userEvent.type(value, '90');
    expect(screen.getByRole('button', { name: 'Issue' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
    const [request] = sent(saveRequirementDraftRoute);
    expect(request?.ifMatch).toBe(3);
    expect(request?.body).toMatchObject({ body: { clauses: [{ value: 90 }] } });
    expect(screen.getByRole('button', { name: 'Issue' })).toBeEnabled();
  });

  it('keeps what is typed while a save runs, and the place of the writer', async () => {
    let release: () => void = () => undefined;
    const holdSaves = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { sent } = await open(DRAFT, { holdSaves });
    const name = await screen.findByLabelText(/^Name in English/);
    await userEvent.type(name, ' panel');
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    await userEvent.type(name, ' two');
    release();

    expect(await screen.findByText('Not saved yet. Save before issuing.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Save draft/ })).not.toHaveAttribute('aria-busy');
    });
    expect(screen.queryByText('Draft saved')).not.toBeInTheDocument();
    expect(name).toBeInTheDocument();
    expect(name).toHaveValue('Fire alarm panel two');
    expect(screen.getByRole('button', { name: 'Issue' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
    expect(sent(saveRequirementDraftRoute)[1]?.ifMatch).toBe(4);
  });

  it('keeps the marks of a refused save with their rows', async () => {
    await open(DRAFT);
    const add = await screen.findByRole('button', { name: 'Add a clause' });
    await userEvent.click(add);
    await userEvent.click(add);
    const third = screen.getByRole('group', { name: 'Clause 3' });
    await userEvent.type(within(third).getByLabelText(/^Clause number/), '3');
    await userEvent.type(within(third).getByLabelText(/^Text in English/), 'c');
    await userEvent.type(within(third).getByLabelText(/^Text in Arabic/), 'ج');
    await userEvent.type(within(third).getByLabelText(/^Value/), '1');
    await userEvent.type(within(third).getByLabelText(/^Unit/), 'm');
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(screen.getAllByText('Fill this in').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('button', { name: 'Remove: Clause 2' }));

    expect(screen.queryByText('Fill this in')).not.toBeInTheDocument();
    expect(screen.queryByText(/The draft was not saved/)).not.toBeInTheDocument();
  });

  it('moves the focus to the next row, or to the add button, when a row is removed', async () => {
    await open(DRAFT);
    const add = await screen.findByRole('button', { name: 'Add a clause' });
    await userEvent.click(add);

    await userEvent.click(screen.getByRole('button', { name: 'Remove: Clause 1' }));
    const now = screen.getByRole('group', { name: 'Clause 1' });
    expect(within(now).getByLabelText(/^Clause number/)).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Remove: Clause 1' }));
    expect(add).toHaveFocus();
  });

  it('keeps the form when a save fails and the draft cannot be read again', async () => {
    const down = refusal(500, 'INTERNAL', 'saveRequirementDraft');
    await open(DRAFT, { refuseChanges: down, failReadsAfterChange: down });
    await userEvent.type(await screen.findByLabelText(/^Name in English/), ' panel');

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    await screen.findByRole('alert');
    expect(screen.getByLabelText(/^Name in English/)).toHaveValue('Fire alarm panel');
  });

  it('offers no reload for a failure that is not a conflict', async () => {
    await open(DRAFT, {
      refuseChanges: refusal(422, 'REFERENCE_INVALID', 'saveRequirementDraft'),
    });
    await userEvent.type(await screen.findByLabelText(/^Name in English/), ' panel');

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    await screen.findByRole('alert');
    expect(
      screen.queryByRole('button', { name: /Load the saved draft again/ }),
    ).not.toBeInTheDocument();
  });

  it('adds a clause of another kind and marks what is missing', async () => {
    const { sent } = await open(DRAFT);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a clause' }));
    const second = screen.getByRole('group', { name: 'Clause 2' });
    await userEvent.selectOptions(
      within(second).getByLabelText(/^What is compared/),
      'Conforms to standards',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(sent(saveRequirementDraftRoute)).toEqual([]);
    expect(within(second).getByLabelText(/^Standards/)).toHaveAccessibleDescription(/Fill this in/);
    await userEvent.click(within(second).getByRole('button', { name: 'Remove: Clause 2' }));
    expect(screen.queryByRole('group', { name: 'Clause 2' })).not.toBeInTheDocument();
  });

  it('asks before unsaved changes are left behind', async () => {
    await open(DRAFT);
    await userEvent.type(await screen.findByLabelText(/^Name in English/), ' panel');

    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    await userEvent.click(within(crumbs).getByRole('link', { name: 'Specified requirements' }));
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stay here' }));

    expect(screen.getByLabelText(/^Name in English/)).toHaveValue('Fire alarm panel');
  });

  it('issues a new system without a reason, and shows the revision', async () => {
    const { sent } = await open(DRAFT, { systems: [SYSTEM] });
    await userEvent.click(await screen.findByRole('button', { name: 'Issue' }));
    const dialog = screen.getByRole('dialog', { name: 'Issue' });
    expect(within(dialog).queryByLabelText(/^Reason/)).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Issue now' }));

    await waitFor(() => {
      expect(sent(issueRequirementRoute)).toHaveLength(1);
    });
    expect(sent(issueRequirementRoute)[0]?.body).toEqual({});
    expect(await screen.findByRole('heading', { name: 'Chilled water pumps' })).toBeInTheDocument();
  });

  it('asks the reason of a change to issued requirements', async () => {
    const { sent } = await open(`${REGISTER}/drafts/CHW-1`, {
      drafts: [draft({ systemCode: 'CHW-1' })],
    });
    const button = await screen.findByRole('button', { name: 'Issue' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    await userEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: 'Issue' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Issue now' }));
    expect(sent(issueRequirementRoute)).toEqual([]);
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Wrong head');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Issue now' }));

    await waitFor(() => {
      expect(sent(issueRequirementRoute)[0]?.body).toEqual({ reason: 'Wrong head' });
    });
  });

  it('edits the draft started after an issue, not the one that was issued', async () => {
    const { sent } = await open(`${REGISTER}/drafts/CHW-1`, {
      drafts: [draft({ systemCode: 'CHW-1' })],
    });
    const button = await screen.findByRole('button', { name: 'Issue' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    await userEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: 'Issue' });
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Wrong head');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Issue now' }));
    const start = await screen.findByRole('button', { name: 'Start a change' });
    await waitFor(() => {
      expect(start).toBeEnabled();
    });
    await userEvent.click(start);

    await userEvent.type(await screen.findByLabelText(/^Name in English/), ' again');
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => {
      expect(sent(saveRequirementDraftRoute)).toHaveLength(2);
    });
    // The new draft is at its first version; the issued one was at its third.
    expect(sent(saveRequirementDraftRoute)[1]?.ifMatch).toBe(1);
  });

  it('is not offered the issue without the permission', async () => {
    await open(DRAFT, {}, AUTHOR);

    await screen.findByRole('button', { name: 'Save draft' });
    expect(screen.queryByRole('button', { name: 'Issue' })).not.toBeInTheDocument();
  });

  it('keeps what was typed when the draft changed meanwhile, until it is loaded again', async () => {
    await open(DRAFT, {
      refuseChanges: refusal(409, 'STALE_VERSION', 'saveRequirementDraft'),
    });
    const name = await screen.findByLabelText(/^Name in English/);
    await userEvent.type(name, ' panel');
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    const reload = await screen.findByRole('button', { name: /Load the saved draft again/ });
    expect(name).toHaveValue('Fire alarm panel');
    await userEvent.click(reload);
    const question = screen.getByRole('dialog', { name: 'Drop your changes?' });
    await userEvent.click(within(question).getByRole('button', { name: 'Stay here' }));
    expect(name).toHaveValue('Fire alarm panel');

    await userEvent.click(reload);
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }));

    await waitFor(() => {
      expect(screen.getByLabelText(/^Name in English/)).toHaveValue('Fire alarm');
    });
  });
});

describe('an issued revision', () => {
  it('shows what an offer must meet and what changed', async () => {
    await open(ISSUED, {}, READER);

    expect(await screen.findByText('At least 85 dB')).toBeInTheDocument();
    expect(screen.getByText('Changed')).toBeInTheDocument();
    expect(screen.getByText('Added')).toBeInTheDocument();
    expect(screen.getByText('Clause 9.9 was removed')).toBeInTheDocument();
    expect(screen.getByText('The head was wrong')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start a change' })).not.toBeInTheDocument();
  });

  it('opens an earlier revision', async () => {
    await open(ISSUED, {}, READER);

    await userEvent.selectOptions(await screen.findByLabelText('Revision'), '1');

    await waitFor(() => {
      expect(screen.queryByText('The head was wrong')).not.toBeInTheDocument();
    });
  });

  it('starts a change from the latest revision', async () => {
    const { sent } = await open(ISSUED, { drafts: [] });
    const start = await screen.findByRole('button', { name: 'Start a change' });
    await waitFor(() => {
      expect(start).toBeEnabled();
    });
    await userEvent.click(start);

    expect(await screen.findByRole('heading', { name: 'Draft: CHW-1' })).toBeInTheDocument();
    expect(sent(saveRequirementDraftRoute)[0]?.body).toMatchObject({
      nameEn: 'Chilled water pumps',
      disciplineCode: 'MEC',
    });
    expect(sent(saveRequirementDraftRoute)[0]).not.toHaveProperty('ifMatch');
  });

  it('opens the draft already started instead of starting another', async () => {
    await open(ISSUED, { drafts: [draft({ systemCode: 'CHW-1' })] });

    expect(await screen.findByRole('link', { name: 'Open the draft' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start a change' })).not.toBeInTheDocument();
  });
});
