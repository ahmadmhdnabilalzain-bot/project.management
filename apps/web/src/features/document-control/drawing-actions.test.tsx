import {
  createRevisionRoute,
  getDrawingOptionsRoute,
  getDrawingRoute,
  getDrawingConversionRoute,
  getDrawingRevisionFileRoute,
  issueForConstructionRoute,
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
      case issueForConstructionRoute.operationId:
        return shareFailure
          ? Promise.reject(refusal(422, shareFailure, route.operationId))
          : ok(shown);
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

describe('issuing a design drawing for construction', () => {
  const design = () =>
    own({ drawingType: 'detailed_design', actions: ['issue-for-construction'], rowVersion: 4 });

  it('says what follows and sends the version it read, once confirmed', async () => {
    const server = fakeServer(design());
    await open(server);

    await userEvent.click(await button('Issue for construction'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('next revision is C01');
    expect(dialog).toHaveTextContent('cannot be undone');
    expect(server.of(issueForConstructionRoute)).toHaveLength(0);
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Issue for construction' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(server.of(issueForConstructionRoute)).toMatchObject([{ ifMatch: 4 }]);
  });

  it('keeps the dialog and says why when the server refuses', async () => {
    await open(fakeServer(design(), 'STALE_VERSION'));
    await userEvent.click(await button('Issue for construction'));
    const dialog = screen.getByRole('dialog');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Issue for construction' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'not issued for construction',
    );
  });

  it.each([
    ['the server does not offer it', own({ actions: ['add-revision'] }), EVERY],
    ['the person may not publish', design(), ['drawing:view', 'drawing:create']],
    [
      'the company did not originate it',
      detail({ originatorOrgId: OTHER_ORGANISATION_ID, actions: ['issue-for-construction'] }),
      EVERY,
    ],
  ])('is not offered when %s', async (_why, shown, permissions) => {
    await open(fakeServer(shown), permissions);

    expect(await screen.findByRole('heading', { level: 1 }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Issue for construction' })).toBeNull();
  });

  it.each([
    ['its own company', 'Dana Nasser', /Dana Nasser/],
    ['another company', null, /2026/],
  ])('shows %s when, and the person only inside the company', async (_who, byName, shows) => {
    const at = '2026-12-14T06:00:00.000Z';
    await open(fakeServer(own({ constructionIssue: { at, byName } })));

    const label = await screen.findByText('Issued for construction', { selector: 'dt' });

    expect(label.nextElementSibling).toHaveTextContent(shows);
    expect(label.nextElementSibling).toHaveTextContent('14');
  });
});
