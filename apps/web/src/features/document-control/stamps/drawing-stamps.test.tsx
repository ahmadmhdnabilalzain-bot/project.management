import {
  drawingStampImageRoute,
  listDrawingStampsRoute,
  placeDrawingStampRoute,
  type DrawingStamp,
  type DrawingStampList,
  type RouteContract,
} from '@pm/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../../api/client';
import { refusal, TEST_PROJECT } from '../../../test/fake-api';
import { detail, fakeDrawings } from '../../../test/fake-drawings';
import { renderApp } from '../../../test/render-app';

const openSheet = vi.hoisted(() => vi.fn());
vi.mock('../sheet-renderer', () => ({ openSheet }));
/** An A4 sheet, lying: its size in points is what the box of a stamp is measured against. */
const drawn = { width: 842, height: 595, isSharp: true, natural: { width: 842, height: 595 } };

beforeEach(() => {
  openSheet.mockReset();
  openSheet.mockImplementation(() =>
    Promise.resolve({
      pageCount: 1,
      render: () => ({ done: Promise.resolve(drawn), cancel: () => undefined }),
      destroy: () => undefined,
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

const path = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;

const placed = (changes: Partial<DrawingStamp> = {}): DrawingStamp => ({
  id: '0190c7a1-0000-7000-8000-00000000f001',
  companyName: 'Alpha Contracting',
  purpose: 'submission',
  page: 1,
  x: 0.25,
  y: 0.5,
  width: 0.152,
  height: 0.1714,
  appliedAt: '2027-01-02T08:00:00.000Z',
  appliedBy: 'Mona',
  ...changes,
});

const MINE = {
  stampId: '0190c7a1-0000-7000-8000-00000000f002',
  name: 'Site stamp',
  purpose: 'submission' as const,
};

interface Server {
  stamps: DrawingStampList;
  placeFailure?: Error;
}

async function open(server: Server, language: 'en' | 'ar' = 'en') {
  const drawings = fakeDrawings({ detail: detail() });
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    if (route.operationId === listDrawingStampsRoute.operationId) {
      return Promise.resolve({ status: 200, data: server.stamps });
    }
    if (route.operationId === placeDrawingStampRoute.operationId) {
      if (server.placeFailure) return Promise.reject(server.placeFailure);
      server.stamps = { ...server.stamps, items: [placed()] };
      return Promise.resolve({ status: 201, data: placed() });
    }
    return drawings.client.call(route, options);
  });
  const file = vi.fn<ApiClient['file']>((route, options) =>
    route.operationId === drawingStampImageRoute.operationId
      ? Promise.resolve({ blob: new Blob(['png']), headers: new Headers() })
      : drawings.client.file(route, options),
  );
  await renderApp({
    path,
    apiClient: { ...drawings.client, call, file } as unknown as ApiClient,
    permissions: ['drawing:view'],
    language,
  });
  const sent = () =>
    call.mock.calls
      .filter(([route]) => route.operationId === placeDrawingStampRoute.operationId)
      .map(([, options]) => options);
  return { sent, file, user: userEvent.setup() };
}

const card = () => screen.findByRole('region', { name: 'Company stamps' });

/** The surface that takes a tap, given a size: the test DOM has none. */
function surface() {
  const element = screen.getByTestId('stamp-placing');
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200));
  return element;
}

async function startPlacing(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Place: Site stamp' }));
  return screen.findByTestId('stamp-placing');
}

describe('company stamps on a drawing', () => {
  it('shows no card where there is nothing to see or place', async () => {
    await open({ stamps: { items: [], mine: [] } });

    await screen.findByRole('region', { name: /^Sheet of/ });
    expect(screen.queryByRole('region', { name: 'Company stamps' })).not.toBeInTheDocument();
  });

  it('lists the stamps and draws each where it stands', async () => {
    const { file } = await open({
      stamps: { items: [placed({ appliedBy: null })], mine: [] },
    });

    expect(within(await card()).getByText('Alpha Contracting')).toBeInTheDocument();
    expect(within(await card()).queryByText('Placed by')).not.toBeInTheDocument();
    const picture = await screen.findByRole('img', { name: 'Stamp of Alpha Contracting' });
    expect(picture).toHaveStyle({ insetInlineStart: '25%', insetBlockStart: '50%' });
    // A `data:` address: the content security policy of the page refuses `blob:` pictures.
    await waitFor(() => {
      expect(screen.getByAltText('Stamp of Alpha Contracting').getAttribute('src')).toMatch(
        /^data:.*;base64,/,
      );
    });
    expect(file).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Place:/ })).not.toBeInTheDocument();
  });

  it('places a stamp where the sheet was tapped, once the person confirms', async () => {
    const server: Server = { stamps: { items: [], mine: [MINE] } };
    const { sent, user } = await open(server);
    await startPlacing(user);
    expect(screen.getByRole('button', { name: 'Stamp here' })).toBeDisabled();

    fireEvent.click(surface(), { clientX: 100, clientY: 50 });

    // The box has the printed size of a stamp on this sheet.
    expect(screen.getByTestId('stamp-draft')).toHaveStyle({
      insetInlineStart: '25%',
      insetBlockStart: '25%',
      inlineSize: `${String((128 / 842) * 100)}%`,
    });
    expect(sent()).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Stamp here' }));
    await waitFor(() => {
      expect(screen.queryByTestId('stamp-placing')).not.toBeInTheDocument();
    });
    expect(sent()[0]?.body).toEqual({ stampId: MINE.stampId, page: 1, x: 0.25, y: 0.25 });
    expect(sent()[0]?.idempotencyKey).toEqual(expect.any(String));
    expect(screen.getByText('The stamp was placed.')).toBeInTheDocument();
  });

  it('places and moves with the keys alone, and gives up with Escape', async () => {
    const { sent, user } = await open({ stamps: { items: [], mine: [MINE] } });
    await startPlacing(user);
    const sheet = screen.getByRole('region', { name: /^Sheet of/ });

    fireEvent.keyDown(sheet, { key: 'Enter' });
    const first = screen.getByTestId('stamp-draft').style.insetInlineStart;
    fireEvent.keyDown(sheet, { key: 'ArrowRight', shiftKey: true });
    expect(screen.getByTestId('stamp-draft').style.insetInlineStart).not.toBe(first);
    fireEvent.keyDown(sheet, { key: 'Escape' });

    expect(screen.queryByTestId('stamp-draft')).not.toBeInTheDocument();
    expect(sent()).toHaveLength(0);
  });

  it('says why a place was refused and lets the person choose again', async () => {
    const server: Server = {
      stamps: { items: [], mine: [MINE] },
      placeFailure: refusal(422, 'STAMP_PLACE_TAKEN', 'placeDrawingStamp'),
    };
    const { user } = await open(server);
    await startPlacing(user);
    fireEvent.click(surface(), { clientX: 100, clientY: 50 });

    await user.click(screen.getByRole('button', { name: 'Stamp here' }));

    expect(await screen.findByText('The stamp was not placed')).toBeInTheDocument();
    expect(screen.getByTestId('stamp-draft')).toBeInTheDocument();
  });

  it('speaks Arabic', async () => {
    await open({ stamps: { items: [placed()], mine: [MINE] } }, 'ar');

    expect(await screen.findByRole('region', { name: 'أختام الشركات' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'وضع: Site stamp' })).toBeInTheDocument();
  });
});
