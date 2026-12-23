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
const READY = {
  status: 'ready' as const,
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
});
