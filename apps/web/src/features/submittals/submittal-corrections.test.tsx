import {
  createAttachmentRoute,
  completeAttachmentRoute,
  decideWorkflowStepRoute,
  downloadAttachmentRoute,
  listSubmittalsRoute,
  listSubmittalWorkPackagesRoute,
  removeSubmittalFileRoute,
  setSubmittalFileRoute,
  updateSubmittalRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { OTHER_PROJECT, refusal, TEST_ORGANISATION_ID, TEST_PROJECT } from '../../test/fake-api';
import {
  attachment,
  fakeSubmittals,
  namedFile,
  reviewStep,
  submittal,
  type FakeSubmittals,
} from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';
import type * as Transfer from '../../api/upload-transfer';
import { sendFile } from '../../api/upload-transfer';

vi.mock('../../api/upload-transfer', async (load) => ({
  ...(await load<typeof Transfer>()),
  sendFile: vi.fn(),
  sha256Of: vi.fn(() => Promise.resolve('a'.repeat(64))),
}));
// The viewer draws on a canvas with a worker; what matters here is which file it is given.
vi.mock('../document-control/sheet-viewer', () => ({
  SheetViewer: ({ label }: { label: string }) => <div role="region" aria-label={label} />,
}));

const REGISTER = `/projects/${TEST_PROJECT.projectId}/document-control/submittals`;
const RECORD = `${REGISTER}/${submittal().id}`;
const SHEET = attachment();

const draft = (changes = {}) =>
  submittal({
    state: 'draft',
    ref: null,
    reviewSteps: [],
    actions: ['edit', 'submit'],
    files: [namedFile(SHEET.id, 'datasheet')],
    ...changes,
  });

async function open(server: FakeSubmittals, path = RECORD) {
  const submittals = fakeSubmittals(server);
  const app = await renderApp({
    path,
    permissions: ['submittal:view', 'submittal:create'],
    projects: [TEST_PROJECT, OTHER_PROJECT],
    apiClient: submittals.client,
  });
  const sent = (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

beforeEach(() => {
  vi.mocked(sendFile).mockReset().mockResolvedValue();
});

describe('a save refused because someone else changed the draft', () => {
  const colleague = draft({ rowVersion: 5, specSection: '09 66 00' });
  const stale = () => refusal(409, 'STALE_VERSION', updateSubmittalRoute.operationId);

  async function editTitle(value: string) {
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit' });
    const title = within(dialog).getByLabelText('Title in English');
    await userEvent.clear(title);
    await userEvent.type(title, value);
    return dialog;
  }
  const save = (dialog: HTMLElement) =>
    userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

  it('never_undoes_the_colleagues_change_on_a_second_save', async () => {
    const server: FakeSubmittals = { records: [draft()], files: [SHEET] };
    const { sent } = await open(server);
    const dialog = await editTitle('Tile, slip rated');
    server.records = [colleague];
    server.failOnce = { [updateSubmittalRoute.operationId]: [stale()] };
    await save(dialog);
    expect(await within(dialog).findByText(/changed this while you were editing/i)).toBeVisible();
    expect(dialog).toHaveTextContent('09 66 00');
    await save(dialog);
    expect(sent(updateSubmittalRoute)).toHaveLength(1);

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Continue with the newer version' }),
    );
    expect(within(dialog).getByLabelText('Specification section')).toHaveValue('09 66 00');
    expect(sent(updateSubmittalRoute)).toHaveLength(1);
    await save(dialog);
    await waitFor(() => {
      expect(sent(updateSubmittalRoute)).toHaveLength(2);
    });
    expect(sent(updateSubmittalRoute)[1]).toMatchObject({
      body: { titleEn: 'Tile, slip rated' },
      ifMatch: 5,
    });
    expect(sent(updateSubmittalRoute)[1]?.body).not.toHaveProperty('specSection');
  });

  it('asks_field_by_field_where_both_changed_the_same_one', async () => {
    const server: FakeSubmittals = { records: [draft()], files: [SHEET] };
    const { sent } = await open(server);
    const dialog = await editTitle('Mine');
    server.records = [draft({ rowVersion: 5, titleEn: 'Theirs' })];
    server.failOnce = { [updateSubmittalRoute.operationId]: [stale()] };
    await save(dialog);
    const carryOn = await within(dialog).findByRole('button', {
      name: 'Continue with the newer version',
    });
    expect(carryOn).toBeDisabled();
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Keep theirs: Theirs' }));
    await userEvent.click(carryOn);
    expect(within(dialog).getByLabelText('Title in English')).toHaveValue('Theirs');
    await save(dialog);
    // Nothing of mine is left to send.
    expect(sent(updateSubmittalRoute)).toHaveLength(1);
  });

  it('can_be_dropped_for_the_newer_version', async () => {
    const server: FakeSubmittals = { records: [draft()], files: [SHEET] };
    await open(server);
    const dialog = await editTitle('Mine');
    server.records = [colleague];
    server.failOnce = { [updateSubmittalRoute.operationId]: [stale()] };
    await save(dialog);
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Discard my changes' }),
    );
    expect(within(dialog).getByLabelText('Title in English')).toHaveValue('Porcelain floor tile');
    expect(within(dialog).getByLabelText('Specification section')).toHaveValue('09 66 00');
  });
});

describe('a colleague decides first', () => {
  const choices = [
    { outcome: 'revise_and_resubmit', outcomeCode: 'C', commentRequired: true },
  ] as const;
  const open_ = submittal({ reviewSteps: [reviewStep({ choices: [...choices] })] });

  it('keeps_the_typed_reason_in_view_and_says_why_it_was_not_recorded', async () => {
    const server: FakeSubmittals = { records: [open_] };
    const { sent } = await open(server);
    await userEvent.click(await screen.findByRole('radio', { name: 'C · Revise and resubmit' }));
    await userEvent.type(screen.getByRole('textbox'), 'Grout colour is missing.');
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    server.records = [
      submittal({
        state: 'returned',
        rowVersion: 5,
        reviewSteps: [
          reviewStep({
            status: 'decided',
            outcome: 'revise_and_resubmit',
            outcomeCode: 'C',
            comment: 'Wrong thickness.',
            rowVersion: 4,
          }),
        ],
      }),
    ];
    server.failOnce = {
      [decideWorkflowStepRoute.operationId]: [
        refusal(409, 'STALE_VERSION', decideWorkflowStepRoute.operationId),
      ],
    };
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Record decision' })).getByRole('button', {
        name: 'Record decision',
      }),
    );
    expect(await screen.findByText(/no longer open for your decision/i)).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('Grout colour is missing.');
    expect(screen.queryByRole('dialog', { name: 'Record decision' })).not.toBeInTheDocument();
    expect(sent(decideWorkflowStepRoute)).toHaveLength(1);
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Discard my text' }));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('the work package of a shop drawing', () => {
  const choice = (code: string, nameEn: string) => ({
    id: `0190c7a1-0000-7000-8000-00000000b00${code}`,
    code,
    nameEn,
    nameAr: null,
    parents: [],
  });
  const packages = {
    [TEST_PROJECT.projectId]: [choice('1', 'Tower structure')],
    [OTHER_PROJECT.projectId]: [choice('2', 'Quay wall')],
  };

  it('offers_only_the_packages_of_the_forms_own_project', async () => {
    const { sent } = await open(
      { records: [draft({ kind: 'shop_drawing', countryOfOrigin: null, files: [] })], packages },
      RECORD,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const picker = await screen.findByLabelText('Work package');
    await within(picker).findByRole('option', { name: '1 · Tower structure' });
    expect(within(picker).queryByRole('option', { name: /Quay wall/ })).not.toBeInTheDocument();
    for (const call of sent(listSubmittalWorkPackagesRoute)) {
      expect(call?.params).toEqual({ projectId: TEST_PROJECT.projectId });
    }
    await userEvent.selectOptions(picker, '1 · Tower structure');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(updateSubmittalRoute)[0]?.body).toEqual({
        wbsNodeId: '0190c7a1-0000-7000-8000-00000000b001',
      });
    });
  });

  it('keeps_a_package_the_list_no_longer_offers', async () => {
    const kept = '0190c7a1-0000-7000-8000-00000000b009';
    await open({
      records: [
        draft({
          kind: 'shop_drawing',
          files: [],
          wbsNodeId: kept,
          workPackage: { code: 'OLD', nameEn: 'Old works', nameAr: null, parents: [] },
        }),
      ],
      packages,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const picker = await screen.findByLabelText('Work package');
    await within(picker).findByRole('option', { name: 'OLD · Old works' });
    expect(picker).toHaveValue(kept);
  });

  it('says_when_the_list_cannot_be_loaded', async () => {
    await open({
      records: [draft({ kind: 'shop_drawing', files: [] })],
      failOnce: {
        [listSubmittalWorkPackagesRoute.operationId]: [
          refusal(403, 'FORBIDDEN', listSubmittalWorkPackagesRoute.operationId),
        ],
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByText('The work packages could not be loaded')).toBeVisible();
    expect(screen.queryByText(/your role cannot list/i)).not.toBeInTheDocument();
  });
});

describe('trying again after a failed upload', () => {
  async function choose() {
    await userEvent.selectOptions(
      await screen.findByLabelText('What the file is'),
      'compliance_statement',
    );
    await userEvent.upload(
      screen.getByLabelText('Choose a file'),
      new File(['%PDF-1.7'], 'compliance.pdf', { type: 'application/pdf' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
  }
  const keys = (calls: readonly ({ idempotencyKey?: string } | undefined)[]) =>
    new Set(calls.map((call) => call?.idempotencyKey)).size;

  it.each([
    ['confirming', completeAttachmentRoute],
    ['naming', setSubmittalFileRoute],
  ])('does_not_add_the_file_twice_after_%s_failed', async (_step, route) => {
    const server: FakeSubmittals = {
      records: [draft()],
      files: [SHEET],
      failOnce: { [route.operationId]: [refusal(503, 'SERVICE_UNAVAILABLE', route.operationId)] },
    };
    const { sent } = await open(server);
    await choose();
    await screen.findByText('The file was not added');
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => {
      expect(screen.getByText('No file chosen')).toBeInTheDocument();
    });
    expect(keys(sent(createAttachmentRoute))).toBe(1);
    expect(sendFile).toHaveBeenCalledTimes(1);
    const named = sent(setSubmittalFileRoute).map((call) => call?.params?.['attachmentId']);
    expect(new Set(named).size).toBe(1);
  });
});

describe('the link to a file', () => {
  it('is_fetched_once_whatever_else_changes_on_the_page', async () => {
    const extra = attachment({
      id: '0190c7a1-0000-7000-8000-00000000a002',
      filename: 'old-photo.jpg',
      contentType: 'image/jpeg',
    });
    const server: FakeSubmittals = {
      records: [
        draft({
          files: [namedFile(SHEET.id, 'datasheet'), namedFile(extra.id, 'sample_photo')],
        }),
      ],
      files: [SHEET, extra],
    };
    const { sent } = await open(server);
    await screen.findByRole('region', { name: /tile-data-sheet\.pdf/ });
    expect(sent(downloadAttachmentRoute)).toHaveLength(1);
    server.records = [draft({ rowVersion: 5 })];
    // Removing a file retires its upload, so the list no longer holds it.
    server.files = [SHEET];
    const [, removeSecond] = await screen.findAllByRole('button', { name: 'Remove' });
    if (!removeSecond) throw new Error('Two files were expected.');
    await userEvent.click(removeSecond);
    await waitFor(() => {
      expect(sent(removeSubmittalFileRoute)).toHaveLength(1);
    });
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1);
    });
    expect(sent(downloadAttachmentRoute)).toHaveLength(1);
  });
});

describe('the queue of what waits for us', () => {
  const ours = (tail: string, openedAt: string, dueAt: string, title: string) =>
    submittal({
      id: `0190c7a1-0000-7000-8000-0000000f0${tail}`,
      titleEn: title,
      reviewSteps: [
        reviewStep({
          organisationId: TEST_ORGANISATION_ID,
          openedAt,
          dueAt,
          choices: [{ outcome: 'approved', outcomeCode: 'A', commentRequired: false }],
        }),
      ],
    });

  it('puts_the_longest_wait_first_and_says_what_is_late', async () => {
    await open(
      {
        records: [
          ours('01', '2026-12-20T06:00:00.000Z', '2099-01-01T06:00:00.000Z', 'Newer one'),
          ours('02', '2026-12-01T06:00:00.000Z', '2026-12-05T06:00:00.000Z', 'Older one'),
        ],
      },
      REGISTER,
    );
    const queue = await screen.findByRole('list', { name: 'Submittal register' });
    const rows = within(queue).getAllByRole('listitem');
    expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual([
      'Older one',
      'Newer one',
    ]);
    expect(rows[0]).toHaveTextContent(/Waiting since/);
    expect(rows[0]).toHaveTextContent(/Late by \d+ days?/);
    expect(rows[1]).not.toHaveTextContent(/Late by/);
  });

  it('reads_every_page_before_it_says_which_is_oldest', async () => {
    const { sent } = await open(
      {
        pageSize: 1,
        records: [
          ours('01', '2026-12-20T06:00:00.000Z', '2099-01-01T06:00:00.000Z', 'Newer one'),
          ours('02', '2026-12-01T06:00:00.000Z', '2099-01-01T06:00:00.000Z', 'Older one'),
        ],
      },
      REGISTER,
    );
    const queue = await screen.findByRole('list', { name: 'Submittal register' });
    expect(within(queue).getAllByRole('link')[0]).toHaveTextContent('Older one');
    expect(sent(listSubmittalsRoute)).toHaveLength(2);
  });
});
