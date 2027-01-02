import {
  createRevisionRoute,
  getDrawingOptionsRoute,
  getDrawingRoute,
  getDrawingConversionRoute,
  getDrawingRevisionFileRoute,
  publishRevisionRoute,
  shareRevisionRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import {
  OTHER_ORGANISATION_ID,
  refusal,
  TEST_ORGANISATION_ID,
  TEST_PROJECT,
} from '../../test/fake-api';
import { detail, revision } from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';

// jsdom cannot draw: the PDF library is replaced at its one seam.
const openSheet = vi.hoisted(() => vi.fn());
vi.mock('./sheet-renderer', () => ({ openSheet }));
openSheet.mockResolvedValue({
  pageCount: 1,
  render: () => ({ done: Promise.resolve(), cancel: () => undefined }),
  destroy: () => undefined,
});

const RECIPIENT = '0190c7a1-0000-7000-8000-00000000cc01';
const base = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;

const wip = revision({ container: 'wip', actions: ['share'], publishedAt: null, rowVersion: 3 });
const own = (changes: Parameters<typeof detail>[0] = {}) =>
  detail({ originatorOrgId: TEST_ORGANISATION_ID, ...changes });

function fakeServer(shown: ReturnType<typeof detail>, shareFailure?: string) {
  const calls: [string, CallOptions][] = [];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    calls.push([route.operationId, options]);
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    switch (route.operationId) {
      case getDrawingRoute.operationId:
        return ok(shown);
      case getDrawingConversionRoute.operationId:
        return ok({ conversion: null });
      case getDrawingRevisionFileRoute.operationId:
        return ok({
          url: 'https://files.example/drawing.pdf',
          expiresAt: '2026-12-22T12:00:00.000Z',
          filename: 'drawing.pdf',
          contentType: 'application/pdf',
        });
      case getDrawingOptionsRoute.operationId:
        return ok({
          drawingTypes: ['shop_drawing'],
          locations: [],
          recipients: [{ organisationId: RECIPIENT, name: 'Cobalt Grove' }],
          acceptsDxf: false,
        });
      case shareRevisionRoute.operationId:
        return shareFailure
          ? Promise.reject(refusal(422, shareFailure, route.operationId))
          : ok(wip);
      case publishRevisionRoute.operationId:
      case createRevisionRoute.operationId:
        return ok(wip, 201);
      default:
        return Promise.reject(new Error(`Not faked: ${route.operationId}`));
    }
  });
  const of = (route: RouteContract) =>
    calls.filter(([operation]) => operation === route.operationId).map(([, options]) => options);
  return { client: { call } as unknown as ApiClient, of };
}

const EVERY = ['drawing:view', 'drawing:create', 'drawing:submit', 'drawing:publish'];
const open = (server: ReturnType<typeof fakeServer>, permissions: string[] = EVERY) =>
  renderApp({ path: base, apiClient: server.client, permissions });

const button = (name: string | RegExp) => screen.findByRole('button', { name }, { timeout: 5000 });

describe('what the originator does with a drawing', () => {
  it('sends a revision to the companies it chooses, with the version it read', async () => {
    const server = fakeServer(own({ revisions: [wip], currentRevision: null }));
    await open(server);

    await userEvent.click(await button('Send for review'));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('at least one company');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Cobalt Grove' }));
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(server.of(shareRevisionRoute)).toHaveLength(1);
    });
    expect(server.of(shareRevisionRoute)[0]).toMatchObject({
      body: { recipientOrgIds: [RECIPIENT] },
      ifMatch: 3,
    });
  });

  it('keeps the dialog and says why when the server refuses', async () => {
    const shown = own({ revisions: [wip], currentRevision: null });
    await open(fakeServer(shown, 'DRAWING_CONVERSION_NOT_CONFIRMED'));
    await userEvent.click(await button('Send for review'));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Cobalt Grove' }));

    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));

    expect(await within(dialog).findByText(/Compare the PDF/)).toBeInTheDocument();
  });

  it('says what a new revision replaces and asks for its reason and file', async () => {
    const server = fakeServer(own());
    await open(server);

    await userEvent.click(await button('New revision'));
    expect(screen.getByText(/will replace C02/)).toBeInTheDocument();
    await userEvent.click(await button('Upload'));

    expect(screen.getByText('Fill this in')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the file');
    expect(server.of(createRevisionRoute)).toHaveLength(0);
  });

  it('offers nothing to a company that did not originate it', async () => {
    await open(fakeServer(detail({ originatorOrgId: OTHER_ORGANISATION_ID, revisions: [wip] })));

    expect(await screen.findByRole('heading', { level: 1 }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /review|revision|Publish/ })).toBeNull();
  });

  it('offers a reader of the own company nothing either', async () => {
    await open(fakeServer(own({ revisions: [wip] })), ['drawing:view']);

    expect(await screen.findByRole('heading', { level: 1 }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /review|revision|Publish/ })).toBeNull();
  });
});

describe('issuing a design drawing for tender', () => {
  const inReview = revision({
    container: 'shared',
    actions: ['publish'],
    publishedAt: null,
    rowVersion: 2,
  });
  const design = own({
    drawingType: 'detailed_design',
    revisions: [inReview],
    currentRevision: null,
  });
  const MARK = /Issue for tender/;

  const openPublish = async (server: ReturnType<typeof fakeServer>) => {
    await open(server);
    await userEvent.click(await button(/^Publish /));
    return screen.findByRole('dialog');
  };

  const published = async (server: ReturnType<typeof fakeServer>, dialog: HTMLElement) => {
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      expect(server.of(publishRevisionRoute)).toHaveLength(1);
    });
    return server.of(publishRevisionRoute)[0]?.body;
  };

  it('is a box in the publish dialog, not ticked until the person ticks it', async () => {
    const server = fakeServer(design);
    const dialog = await openPublish(server);

    expect(within(dialog).getByRole('checkbox', { name: MARK })).not.toBeChecked();

    expect(await published(server, dialog)).toEqual({});
  });

  it('is sent with the publish once ticked', async () => {
    const server = fakeServer(design);
    const dialog = await openPublish(server);

    await userEvent.click(within(dialog).getByRole('checkbox', { name: MARK }));

    expect(await seriousViolations()).toEqual([]);
    expect(await published(server, dialog)).toEqual({ issueForTender: true });
  });

  it('is not offered on a shop drawing', async () => {
    const dialog = await openPublish(
      fakeServer(own({ revisions: [inReview], currentRevision: null })),
    );

    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('is said beside the revision that carries the mark', async () => {
    const marked = revision({ statusCode: 'IFT' });

    await open(fakeServer(own({ revisions: [marked] })));

    expect(await screen.findByText('Issued for tender', {}, { timeout: 5000 })).toBeVisible();
  });
});
