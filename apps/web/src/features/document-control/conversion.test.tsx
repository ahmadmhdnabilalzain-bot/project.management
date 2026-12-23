import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { detail, fakeDrawings, type FakeDrawings } from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';

// jsdom cannot draw: the PDF library is replaced at its one seam.
const openSheet = vi.hoisted(() => vi.fn());
vi.mock('./sheet-renderer', () => ({ openSheet }));
openSheet.mockResolvedValue({
  pageCount: 1,
  render: () => ({ done: Promise.resolve(), cancel: () => undefined }),
  destroy: () => undefined,
});

const base = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;
const FILE = '0190c7a1-0000-7000-8000-00000000f11e';
const READY = {
  status: 'ready' as const,
  fileId: FILE,
  failureCode: null,
  problems: [{ kind: 'replaced-font', name: 'romans.shx', count: 3 }],
  fitted: true,
  confirmedAt: null,
  mayConfirm: true,
};

async function open(conversion: FakeDrawings['conversion']) {
  const drawings = fakeDrawings({ detail: detail(), ...(conversion ? { conversion } : {}) });
  await renderApp({ path: base, apiClient: drawings.client, permissions: ['drawing:view'] });
  return drawings;
}

const panel = () => screen.findByRole('region', { name: 'Converted from DXF' }, { timeout: 5000 });

describe('a drawing that was converted', () => {
  it('names what differs and is confirmed by the company that uploaded it', async () => {
    await open(READY);
    const box = await panel();

    expect(within(box).getByText('romans.shx')).toBeInTheDocument();
    expect(box).toHaveTextContent('Font replaced, so text widths differ: romans.shx (3)');
    expect(box).toHaveTextContent('has no scale');
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(
      within(box).getByRole('button', { name: 'I compared the PDF with the drawing' }),
    );

    await waitFor(() => {
      expect(box).toHaveTextContent('confirmed on');
    });
    expect(within(box).queryByRole('button')).not.toBeInTheDocument();
  });

  it('confirms the file it shows, and after a newer one, that one by a request of its own', async () => {
    const server: Parameters<typeof fakeDrawings>[0] = { detail: detail(), conversion: READY };
    const drawings = fakeDrawings(server);
    await renderApp({ path: base, apiClient: drawings.client, permissions: ['drawing:view'] });
    const box = await panel();
    const newer = { ...READY, fileId: '0190c7a1-0000-7000-8000-00000000f22e' };
    const button = () => within(box).getByRole('button', { name: /I compared/ });
    const sent = () =>
      drawings.call.mock.calls
        .filter(([route]) => route.operationId === 'confirmDrawingConversion')
        .map(([, options]) => options);

    // A colleague replaced the drawing after this page was read.
    server.conversion = newer;
    await userEvent.click(button());
    await waitFor(() => {
      expect(box).toHaveTextContent('Not yet compared');
    });
    await userEvent.click(button());

    await waitFor(() => {
      expect(box).toHaveTextContent('confirmed on');
    });
    expect(sent().map((options) => options?.body)).toEqual([
      { fileId: FILE },
      { fileId: newer.fileId },
    ]);
    expect(new Set(sent().map((options) => options?.idempotencyKey)).size).toBe(2);
  });

  it('offers no confirmation to another company', async () => {
    await open({ ...READY, mayConfirm: false });

    expect(within(await panel()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('says why there is no PDF, and what to do instead', async () => {
    await open({ ...READY, status: 'failed', failureCode: 'NOTHING_TO_DRAW', mayConfirm: false });

    expect(await panel()).toHaveTextContent('nothing to draw');
    expect(await panel()).toHaveTextContent('upload that file instead');
    expect(screen.getByText('There is no PDF to show yet.')).toBeInTheDocument();
  });

  it('says nothing about conversion for an uploaded PDF', async () => {
    await open(null);

    expect(
      await screen.findByRole('button', { name: /Fit/ }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Converted from DXF' })).not.toBeInTheDocument();
  });

  it('is asked about again by itself while the PDF is being made', async () => {
    const server: Parameters<typeof fakeDrawings>[0] = {
      detail: detail(),
      conversion: { ...READY, status: 'preparing', mayConfirm: false },
    };
    const drawings = fakeDrawings(server);
    await renderApp({ path: base, apiClient: drawings.client, permissions: ['drawing:view'] });
    const box = await panel();

    server.conversion = READY;

    await waitFor(
      () => {
        expect(box).toHaveTextContent('Not yet compared');
      },
      { timeout: 8000 },
    );
  }, 15_000);
});
