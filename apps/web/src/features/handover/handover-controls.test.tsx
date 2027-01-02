import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { certificate, handoverItem, handoverMeter } from '../../test/fake-handover';
import { renderHandover } from '../../test/render-handover';

const ROOT = `/projects/${TEST_PROJECT.projectId}/handover`;
const ITEM = `${ROOT}/items/${handoverItem().id}`;

describe('what a handover page leaves out', () => {
  it.each([
    [true, 1],
    [false, 0],
  ])('offers to build the checklist only where the server does: %s', async (mayGenerate, count) => {
    await renderHandover(`${ROOT}/items`, { mayGenerate });
    await screen.findByRole('link', { name: 'Pump manual' });

    expect(screen.queryAllByRole('button', { name: 'Build the checklist' })).toHaveLength(count);
  });

  it('shows a statement to who may not state or withdraw one', async () => {
    await renderHandover(ROOT, {
      mayAttest: false,
      attestations: [
        {
          id: '00000000-0000-4000-8000-000000000050',
          kind: 'quality_records',
          reason: 'Kept on paper.',
          attestedBy: { organisationId: 'o', name: 'Owner Co', nameAr: null },
          attestedAt: '2027-01-02T08:00:00.000Z',
          revokedAt: null,
        },
      ],
    });

    expect(await screen.findByText(/Kept on paper\./u)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Withdraw statement' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'State it' })).toBeNull();
  });

  it('says when the list of what blocks is cut', async () => {
    await renderHandover(ROOT, { meter: handoverMeter({ truncated: true }) });

    expect(await screen.findByText('The list is longer than what is shown.')).toBeDefined();
  });

  it('reads the next page of the package', async () => {
    const { sent, user } = await renderHandover(`${ROOT}/items`, { nextCursor: 'page-2' });

    await user.click(await screen.findByRole('button', { name: 'Show more' }));

    await waitFor(() => {
      expect(sent('listCloseoutItems').at(-1)?.query).toEqual({ cursor: 'page-2' });
    });
  });
});

describe('what a handover page sends', () => {
  it('signs no return without a comment', async () => {
    const step = { stepId: '00000000-0000-4000-8000-000000000033', stepKey: 'recommend' };
    const one = certificate({ step: { ...step, rowVersion: 1 } });
    const { sent, user } = await renderHandover(`${ROOT}/certificates/${one.id}`, {
      certificate: one,
    });
    await user.click(await screen.findByRole('button', { name: 'Return and sign' }));

    await user.click(screen.getByRole('button', { name: 'See what is signed' }));

    expect(screen.getByText('This is needed.')).toBeDefined();
    expect(sent('createSignatureChallenge')).toEqual([]);
  });

  it('sends the date of completion that was entered', async () => {
    const one = certificate({ actions: ['record_completion'] });
    const { sent, user } = await renderHandover(`${ROOT}/certificates/${one.id}`, {
      certificate: one,
    });
    await user.click(await screen.findByRole('button', { name: 'Record completion date' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Date of completion/u), '2026-12-20');

    await user.click(dialog.getByRole('button', { name: 'Record completion date' }));

    await waitFor(() => {
      expect(sent('updateToc')[0]?.body).toEqual({ completionDate: '2026-12-20' });
    });
  });

  it('sends the reason for a waiver', async () => {
    const { sent, user } = await renderHandover(ITEM, {
      item: handoverItem({ actions: ['request_waiver'] }),
    });
    await user.click(await screen.findByRole('button', { name: 'Ask for a waiver' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Reason/u), 'No lift in this block.');

    await user.click(dialog.getByRole('button', { name: 'Ask for a waiver' }));

    await waitFor(() => {
      expect(sent('requestCloseoutWaiver')[0]?.body).toEqual({ reason: 'No lift in this block.' });
    });
  });
});
