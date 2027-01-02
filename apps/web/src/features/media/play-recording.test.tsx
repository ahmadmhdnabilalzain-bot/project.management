import { downloadAttachmentRoute } from '@pm/contracts';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blocker, fakeBlockers, file } from '../../test/fake-blockers';
import { TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const RECORD = `/projects/${TEST_PROJECT.projectId}/blockers/${blocker().id}`;

const clip = file({ filename: 'slab.mp4', contentType: 'video/mp4', status: 'clean' });

async function open(files = [clip], language: 'en' | 'ar' = 'en') {
  const fake = fakeBlockers({ files });
  await renderApp({
    path: RECORD,
    permissions: ['blocker:view', 'blocker:create', 'attachment:add'],
    language,
    apiClient: fake.client,
  });
  await screen.findByText(files[0]?.filename ?? '');
  const linksAsked = () =>
    fake.call.mock.calls.filter(
      ([route]) => route.operationId === downloadAttachmentRoute.operationId,
    ).length;
  return { linksAsked };
}

const storageAnswers = (status: number) => {
  const read = vi.fn(() => Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status })));
  vi.stubGlobal('fetch', read);
  return read;
};

const addresses = () => {
  const made: Blob[] = [];
  const dropped = vi.fn();
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    made.push(blob as Blob);
    return 'blob:recording';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(dropped);
  return { made, dropped };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a recording in the files of a record', () => {
  it('is fetched only when asked for, and played from the page under its declared type', async () => {
    const user = userEvent.setup();
    const read = storageAnswers(200);
    const { made, dropped } = addresses();
    const { linksAsked } = await open();
    expect(linksAsked()).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Play slab.mp4' }));

    const player = await screen.findByLabelText('Video: slab.mp4');
    expect(player.tagName).toBe('VIDEO');
    expect(player).toHaveAttribute('src', 'blob:recording');
    expect(read).toHaveBeenCalledOnce();
    expect(made.map((blob) => blob.type)).toEqual(['video/mp4']);

    await user.click(screen.getByRole('button', { name: 'Close slab.mp4' }));

    expect(screen.queryByLabelText('Video: slab.mp4')).not.toBeInTheDocument();
    expect(dropped).toHaveBeenCalledWith('blob:recording');
  });

  it('uses a sound player for a voice note', async () => {
    const user = userEvent.setup();
    storageAnswers(200);
    addresses();
    await open([file({ filename: 'note.m4a', contentType: 'audio/x-m4a', status: 'clean' })]);

    await user.click(screen.getByRole('button', { name: 'Play note.m4a' }));

    expect((await screen.findByLabelText('Voice note: note.m4a')).tagName).toBe('AUDIO');
  });

  it('says so when storage does not give the file, and offers to try again', async () => {
    const user = userEvent.setup();
    storageAnswers(403);
    const { linksAsked } = await open();

    await user.click(screen.getByRole('button', { name: 'Play slab.mp4' }));

    expect(await screen.findByText('The recording could not be loaded')).toBeVisible();
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(linksAsked()).toBe(2);
  });

  it('offers no player for other files or for one still being checked', async () => {
    await open([
      file({ filename: 'plan.pdf', contentType: 'application/pdf', status: 'clean' }),
      file({
        id: '0190c7a1-0000-7000-8000-000000009999',
        filename: 'slab.mp4',
        contentType: 'video/mp4',
        status: 'quarantined',
      }),
    ]);

    expect(screen.queryByRole('button', { name: /^Play / })).not.toBeInTheDocument();
  });

  it('is offered in Arabic', async () => {
    await open([clip], 'ar');

    expect(await screen.findByRole('button', { name: 'تشغيل slab.mp4' })).toBeVisible();
  });
});
