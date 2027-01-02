import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { handoverItem, type FakeHandover } from '../../test/fake-handover';
import { renderHandover } from '../../test/render-handover';

// Unless a test says otherwise, an upload does not end by itself, so that the round can be sent
// while it runs.
const uploadRecordFile = vi.hoisted(() =>
  vi.fn((): Promise<{ id: string }> => new Promise(() => undefined)),
);
vi.mock('../../api/upload-record-file', async (original) => ({
  ...(await original()),
  uploadRecordFile,
}));

const ITEM = `/projects/${TEST_PROJECT.projectId}/handover/items/${handoverItem().id}`;
/** Longer than the page's wait between two looks at a file being checked. */
const NEXT_LOOK_MS = 5000;

const MANUAL = { id: 'a', filename: 'manual.pdf', status: 'clean' } as const;
const SCAN = { id: 'b', filename: 'scan.pdf', status: 'quarantined' } as const;

async function openDialog(server: FakeHandover, category = handoverItem().category) {
  // The fake server reads this object at each request, so a test may change what it answers.
  const page = await renderHandover(
    ITEM,
    Object.assign(server, { item: handoverItem({ actions: ['submit'], category }) }),
  );
  await page.user.click(await screen.findByRole('button', { name: 'Submit for review' }));
  const dialog = within(screen.getByRole('dialog'));
  const box = (name: RegExp) => dialog.findByRole<HTMLInputElement>('checkbox', { name });
  const send = () => page.user.click(dialog.getByRole('button', { name: 'Submit for review' }));
  return { ...page, dialog, box, send };
}

describe('the files of a round', () => {
  it('cannot tick a file that is still being checked', async () => {
    const { box } = await openDialog({ files: [SCAN] });

    const scan = await box(/scan\.pdf\s*Being checked/u);

    expect(scan.disabled).toBe(true);
    expect(scan.checked).toBe(false);
  });

  it.each([
    ['infected', /did not pass the safety check/u, 'Choose at least one file or drawing.'],
    ['quarantined', /Being checked/u, /is still being checked/u],
  ] as const)(
    'does not send a ticked file that turns out %s, and says why',
    async (status, reason, message) => {
      const files: {
        id: string;
        filename: string;
        status: 'clean' | typeof status | 'quarantined';
      }[] = [MANUAL, SCAN];
      const { sent, user, dialog, box, send } = await openDialog({ files });
      await user.click(await box(/manual\.pdf/u));
      await user.click(await box(/shows a price/u));
      files.splice(0, 1, { ...MANUAL, status });

      await waitFor(
        async () => {
          expect((await box(/manual\.pdf/u)).disabled).toBe(true);
        },
        { timeout: NEXT_LOOK_MS },
      );
      const manual = await box(/manual\.pdf/u);
      expect(manual.checked).toBe(false);
      expect(manual.closest('label')?.textContent).toMatch(reason);
      await send();

      expect(dialog.getByText(message)).toBeDefined();
      expect(sent('submitCloseoutItem')).toEqual([]);
    },
    NEXT_LOOK_MS * 2,
  );

  it('does not send the round while a file is uploading, and says why', async () => {
    const { sent, user, dialog, box, send } = await openDialog({});
    await user.click(await box(/manual\.pdf/u));
    await user.click(await box(/shows a price/u));
    await user.upload(dialog.getByLabelText('Add a file'), new File(['x'], 'late.pdf'));

    await send();

    expect(dialog.getByText(/A file is still uploading/u)).toBeDefined();
    expect(sent('submitCloseoutItem')).toEqual([]);
  });

  it('does not send the round when the list did not reload with the file just added', async () => {
    const server: { files?: Error } = {};
    const { sent, user, dialog, box, send } = await openDialog(server);
    await user.click(await box(/manual\.pdf/u));
    await user.click(await box(/shows a price/u));
    uploadRecordFile.mockResolvedValueOnce({ id: 'added' });
    server.files = refusal(500, 'INTERNAL', 'listAttachments');

    await user.upload(dialog.getByLabelText('Add a file'), new File(['x'], 'late.pdf'));
    // The upload has ended and the list says that it did not load; the old rows stay.
    await dialog.findByRole('alert');
    await dialog.findByLabelText('Add a file');
    await send();

    expect(dialog.getByText(/is still being checked/u)).toBeDefined();
    expect(sent('submitCloseoutItem')).toEqual([]);
  });

  it('says for each list that it did not load, with a way to try again', async () => {
    const { sent, user, dialog } = await openDialog(
      {
        files: refusal(500, 'INTERNAL', 'listAttachments'),
        drawings: refusal(500, 'INTERNAL', 'listDrawings'),
      },
      'as_built_drawing',
    );
    await waitFor(() => {
      expect(dialog.getAllByRole('alert')).toHaveLength(2);
    });
    const before = sent('listAttachments').length;

    const [retry] = dialog.getAllByRole('button', { name: /try again|retry/iu });
    if (retry) await user.click(retry);

    await waitFor(() => {
      expect(sent('listAttachments').length).toBeGreaterThan(before);
    });
  });

  it('says when a list stops before its end', async () => {
    const { dialog } = await openDialog({ nextCursor: 'more' }, 'as_built_drawing');

    await waitFor(() => {
      expect(dialog.getAllByText('The list is longer than what is shown.')).toHaveLength(2);
    });
  });
});
