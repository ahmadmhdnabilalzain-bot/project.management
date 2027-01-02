import { listSubmittalWorkPackagesRoute, updateSubmittalRoute } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { fakeSubmittals, submittal, type FakeSubmittals } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${submittal().id}`;
const part = (code: string, nameEn: string) => ({ code, nameEn, nameAr: null });
const choice = (tail: string, parent: ReturnType<typeof part>) => ({
  id: `0190c7a1-0000-7000-8000-00000000b00${tail}`,
  ...part('L1', 'Slab'),
  parents: [parent],
});
const TOWER = choice('1', part('ST', 'Structure'));
const ANNEX = choice('2', part('ST-2', 'Annex'));
const TOWER_NAME = 'ST · Structure / L1 · Slab';
const ANNEX_NAME = 'ST-2 · Annex / L1 · Slab';

const draft = (change: Parameters<typeof submittal>[0] = {}) =>
  submittal({
    kind: 'shop_drawing',
    state: 'draft',
    ref: null,
    reviewSteps: [],
    actions: ['edit', 'submit'],
    files: [],
    ...change,
  });

const offering = (...packages: (typeof TOWER)[]) => ({
  packages: { [TEST_PROJECT.projectId]: packages },
});

async function edit(server: FakeSubmittals) {
  const submittals = fakeSubmittals(server);
  await renderApp({
    path: RECORD,
    permissions: ['submittal:view'],
    apiClient: submittals.client,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  return { picker: await screen.findByLabelText('Work package'), call: submittals.call };
}

const option = (picker: HTMLElement, name: string) => within(picker).findByRole('option', { name });

describe('the work package picker', () => {
  it('tells_two_packages_that_look_alike_apart_by_what_they_are_part_of', async () => {
    const { picker } = await edit({ records: [draft()], ...offering(TOWER, ANNEX) });
    expect(await option(picker, TOWER_NAME)).toBeVisible();
    expect(await option(picker, ANNEX_NAME)).toBeVisible();
  });

  it('reads_every_page_of_the_list', async () => {
    const { picker } = await edit({
      records: [draft()],
      ...offering(TOWER, ANNEX),
      packagePageSize: 1,
    });
    expect(await option(picker, ANNEX_NAME)).toBeVisible();
    expect(await option(picker, TOWER_NAME)).toBeVisible();
  });

  it('says_that_the_list_is_loading', async () => {
    const { picker } = await edit({
      records: [draft()],
      ...offering(TOWER),
      arePackagesSlow: true,
    });
    expect(picker).toBeDisabled();
    expect(picker).toHaveDisplayValue('Loading work packages…');
  });

  it('offers_to_try_again_after_the_list_failed', async () => {
    const operation = listSubmittalWorkPackagesRoute.operationId;
    const { picker } = await edit({
      records: [draft()],
      ...offering(TOWER),
      failOnce: { [operation]: [refusal(403, 'FORBIDDEN', operation)] },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await option(picker, TOWER_NAME)).toBeVisible();
  });

  it('reads_the_list_again_and_says_why_when_the_chosen_package_was_archived', async () => {
    const operation = updateSubmittalRoute.operationId;
    const server: FakeSubmittals = {
      records: [draft()],
      ...offering(TOWER, ANNEX),
      failOnce: {
        [operation]: [
          refusal(422, 'REFERENCE_INVALID', operation, [{ path: 'wbsNodeId', message: '' }]),
        ],
      },
    };
    const { picker } = await edit(server);
    await userEvent.selectOptions(picker, await option(picker, ANNEX_NAME));
    server.packages = offering(TOWER).packages;
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(picker).toHaveAccessibleDescription(
        'This work package can no longer be chosen. Choose another.',
      );
    });
    await waitFor(() => {
      expect(within(picker).queryByRole('option', { name: ANNEX_NAME })).not.toBeInTheDocument();
    });
    expect(picker).toHaveValue('');
  });
});
