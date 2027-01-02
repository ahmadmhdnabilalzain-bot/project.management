import { createModelLinkRoute, removeModelLinkRoute, type ModelLink } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TEST_ORGANISATION_ID, TEST_PROJECT } from '../../../test/fake-api';
import { blocker } from '../../../test/fake-blockers';
import type { FakeDrawings } from '../../../test/fake-drawings';
import { open, page, ready, view } from './model-page-harness';

vi.mock('./model-view', async () => (await import('./model-page-harness')).modelViewModule);

const COLUMN = {
  globalId: '0000000000000000000002',
  ifcClass: 'IfcColumn',
  name: 'Column A',
  tag: 'T-1',
};
const EVERYTHING = [
  'drawing:view',
  'drawing_pin:view',
  'drawing_pin:create',
  'drawing_pin:edit',
  'blocker:view',
];
const mine = blocker({ blockedOrgId: TEST_ORGANISATION_ID });
const link = (changes: Partial<ModelLink> = {}): ModelLink => ({
  id: '55555555-5555-4555-8555-555555555555',
  elementId: COLUMN.globalId,
  revisionId: '44444444-4444-4444-8444-444444444444',
  record: {
    type: 'blocker',
    id: mine.id,
    reference: 'MT1-BLK-0009',
    titleEn: 'Ceiling void not ready',
    titleAr: null,
    closed: false,
  },
  mayChange: true,
  rowVersion: 3,
  ...changes,
});

/** The model page with the column pressed. */
async function pressed(server: Partial<FakeDrawings>, permissions = EVERYTHING) {
  view.pick.mockReturnValue(COLUMN);
  view.elements.mockReturnValue([COLUMN]);
  const shown = await open(ready(), page, permissions, { blockers: [mine], ...server });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('application'));
  const card = (await screen.findByRole('heading', { name: 'Element' })).closest('section');
  if (!card) throw new Error('The element card is not there.');
  const sent = (operationId: string) =>
    shown.drawings.call.mock.calls.filter(([route]) => route.operationId === operationId);
  return { ...shown, user, card: within(card), sent };
}

describe('the records a model element is linked to', () => {
  it('names_them_on_the_card_with_the_way_to_the_record', async () => {
    const { card } = await pressed({ links: [link()] });

    expect(await card.findByText('MT1-BLK-0009')).toBeVisible();
    expect(card.getByRole('link', { name: 'Open the blocker' })).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/blockers/${mine.id}`,
    );
  });

  it('links_a_blocker_of_my_company_to_the_pressed_element', async () => {
    const { user, card, sent } = await pressed({ mayLink: true });

    await user.click(await card.findByRole('button', { name: 'Link a blocker' }));
    await user.selectOptions(await card.findByLabelText('Blocker'), mine.id);
    await user.click(card.getByRole('button', { name: 'Link' }));

    expect(await card.findByText(mine.ref)).toBeVisible();
    const [, options] = sent(createModelLinkRoute.operationId)[0] ?? [];
    expect(options?.body).toEqual({
      elementId: COLUMN.globalId,
      recordType: 'blocker',
      recordId: mine.id,
    });
    expect(options?.idempotencyKey).toEqual(expect.any(String));
  });

  it('removes_a_link_only_after_asking_and_on_the_version_read', async () => {
    const { user, card, sent } = await pressed({ links: [link()] });

    await user.click(await card.findByRole('button', { name: 'Remove link' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove this link?' });
    expect(sent(removeModelLinkRoute.operationId)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Remove link' }));

    expect(await card.findByText('Nothing is linked to this element.')).toBeVisible();
    const [, options] = sent(removeModelLinkRoute.operationId)[0] ?? [];
    expect(options).toMatchObject({ params: { linkId: link().id }, ifMatch: 3 });
  });

  it('offers_no_change_that_the_server_would_refuse', async () => {
    const { card } = await pressed({ links: [link({ mayChange: false })] });

    expect(await card.findByText('MT1-BLK-0009')).toBeVisible();
    expect(card.queryByRole('button', { name: 'Remove link' })).not.toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Link a blocker' })).not.toBeInTheDocument();
  });

  it('asks_for_nothing_without_the_right_to_see_pins', async () => {
    const { card, drawings } = await pressed({ links: [link()] }, ['drawing:view']);

    await card.findByText('Column A');
    expect(card.queryByText('Linked records')).not.toBeInTheDocument();
    expect(drawings.call.mock.calls.map(([route]) => route.operationId)).not.toContain(
      'listModelLinks',
    );
  });

  it('says_which_linked_element_this_revision_no_longer_has', async () => {
    const gone = link({ id: '77777777-7777-4777-8777-777777777777', elementId: 'x'.repeat(22) });
    const { user } = await pressed({ links: [link(), gone] });

    await user.click(await screen.findByText('Linked elements'));

    await waitFor(() => {
      expect(screen.getByText(/This element is not in this revision/)).toHaveTextContent(
        'x'.repeat(22),
      );
    });
    expect(screen.getAllByText(/This element is not in this revision/)).toHaveLength(1);
  });
});
