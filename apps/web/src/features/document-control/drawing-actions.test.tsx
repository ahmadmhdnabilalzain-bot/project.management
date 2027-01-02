import {
  createRevisionRoute,
  getDrawingOptionsRoute,
  getDrawingRoute,
  listAttachmentsRoute,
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

/** A file of the revision as the attachment list gives it. */
const upload = (
  filename: string,
  status: 'clean' | 'infected' | 'quarantined' | 'scan_failed' | 'deleted' | 'pending_upload',
  refusalReason: 'encrypted' | null = null,
) => ({
  id: crypto.randomUUID(),
  projectId: TEST_PROJECT.projectId,
  recordType: 'drawing_revision',
  recordId: wip.id,
  filename,
  contentType: 'application/pdf',
  sizeBytes: 10,
  status,
  refusalReason,
  createdAt: '2026-12-22T08:00:00.000Z',
});

function fakeServer(
  shown: ReturnType<typeof detail>,
  shareFailure?: string,
  files: readonly ReturnType<typeof upload>[] = [],
) {
  const calls: [string, CallOptions][] = [];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    calls.push([route.operationId, options]);
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    switch (route.operationId) {
      case getDrawingRoute.operationId:
        return ok(shown);
      case listAttachmentsRoute.operationId:
        return ok({ items: files.slice(0, Number(options.query?.['limit'])), nextCursor: null });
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

  it('is not offered on a drawing issued for construction', async () => {
    const dialog = await openPublish(fakeServer({ ...design, drawingType: 'ifc' }));

    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('says why it cannot replace the revision issued for construction', async () => {
    const current = {
      id: '0190c7a1-0000-7000-8000-0000000000aa',
      code: 'C01',
      statusCode: null,
      publishedAt: null,
    };
    const dialog = await openPublish(fakeServer({ ...design, currentRevision: current }));

    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(
      within(dialog).getByText('Not for tender: C01 is issued for construction.'),
    ).toBeVisible();
  });

  it('is warned of at the top of the page', async () => {
    await open(fakeServer(own({ revisions: [revision({ statusCode: 'IFT' })] })));

    const warning = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(warning).toHaveTextContent('Issued for tender - not for construction.');
  });

  it('is said beside the revision that carries the mark', async () => {
    const marked = revision({ statusCode: 'IFT' });

    await open(fakeServer(own({ revisions: [marked] })));

    expect(await screen.findByText('Issued for tender', {}, { timeout: 5000 })).toBeVisible();
  });
});

describe('a file the virus check refused', () => {
  const shown = own({ revisions: [wip], currentRevision: null });

  it('is said to be refused to its own company, with the way to add another', async () => {
    const server = fakeServer(shown, undefined, [upload('plan-l3.pdf', 'infected')]);
    await open(server);

    const refused = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(refused).toHaveTextContent('plan-l3.pdf was refused by the virus check.');
    await userEvent.click(within(refused).getByRole('button', { name: 'Upload another file' }));

    expect(await button('Upload')).toBeInTheDocument();
    expect(server.of(listAttachmentsRoute)[0]?.query).toMatchObject({
      recordType: 'drawing_revision',
      recordId: wip.id,
    });
  });

  it('offers nothing that needs a file while there is none', async () => {
    const server = fakeServer(shown, undefined, [upload('plan-l3.pdf', 'infected')]);
    await open(server, [...EVERY, 'drawing:download']);

    await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(screen.getByText('This revision has no file yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download|Print|Send for review/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add or replace the file' })).toBeNull();
  });

  it('keeps showing the earlier file when a later one was refused', async () => {
    const files = [upload('plan-l3-v2.pdf', 'infected'), upload('plan-l3.pdf', 'clean')];
    await open(fakeServer(shown, undefined, files));

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent('v2');
    expect(await button('Send for review')).toBeInTheDocument();
    expect(screen.queryByText('This revision has no file yet.')).toBeNull();
  });

  const needingTheFile = /Download|Print|Send for review|Publish/;

  it('says a password-protected file was refused and offers nothing that needs it', async () => {
    const files = [
      upload('locked.pdf', 'scan_failed', 'encrypted'),
      upload('plan-l3.pdf', 'clean'),
    ];
    await open(fakeServer(shown, undefined, files), [...EVERY, 'drawing:download']);

    const refused = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(refused).toHaveTextContent('locked.pdf is password protected and was refused');
    expect(
      within(refused).getByRole('button', { name: 'Upload another file' }),
    ).toBeInTheDocument();
    expect(screen.getByText('This revision has no file yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: needingTheFile })).toBeNull();
  });

  it.each(['quarantined', 'scan_failed'] as const)(
    'offers nothing while the file under the refused one is %s, and does not call it missing',
    async (status) => {
      const files = [upload('late.pdf', 'infected'), upload('plan-l3.pdf', status)];
      await open(fakeServer(shown, undefined, files), [...EVERY, 'drawing:download']);

      await screen.findByRole('alert', {}, { timeout: 5000 });
      expect(screen.getByText(/has not passed the virus check yet/)).toBeInTheDocument();
      expect(screen.queryByText('This revision has no file yet.')).toBeNull();
      expect(screen.queryByRole('button', { name: needingTheFile })).toBeNull();
    },
  );

  it('stays said while an upload that never arrived lies above the refused file', async () => {
    const files = [
      upload('abandoned.pdf', 'pending_upload'),
      upload('late.pdf', 'infected'),
      upload('plan-l3.pdf', 'clean'),
    ];
    await open(fakeServer(shown, undefined, files), [...EVERY, 'drawing:download']);

    const refused = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(refused).toHaveTextContent('late.pdf');
    // The server holds the move back for the upload still on its way.
    expect(screen.queryByRole('button', { name: needingTheFile })).toBeNull();
    expect(screen.queryByText('This revision has no file yet.')).toBeNull();
  });

  it('finds the good file under more refused uploads than one page of ten', async () => {
    const refusedOnes = Array.from({ length: 11 }, (_, n) =>
      upload(`late-${String(n)}.pdf`, 'infected'),
    );
    const files = [...refusedOnes, upload('plan-l3.pdf', 'clean')];
    await open(fakeServer(shown, undefined, files), [...EVERY, 'drawing:download']);

    await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(screen.queryByText('This revision has no file yet.')).toBeNull();
  });

  it('does not count a removed upload', async () => {
    const files = [upload('gone.pdf', 'deleted'), upload('late.pdf', 'infected')];
    await open(fakeServer(shown, undefined, files));

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent('late.pdf');
  });

  it('offers no publishing without a file', async () => {
    const publishable = revision({ container: 'wip', actions: ['publish'], publishedAt: null });
    const server = fakeServer(own({ revisions: [publishable], currentRevision: null }), undefined, [
      upload('plan-l3.pdf', 'infected'),
    ]);
    await open(server);

    await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(screen.queryByRole('button', { name: /Publish/ })).toBeNull();
  });

  it('is not asked about on a void drawing', async () => {
    const voided = own({ status: 'void', revisions: [wip], currentRevision: null });
    const server = fakeServer(voided, undefined, [upload('plan-l3.pdf', 'infected')]);
    await open(server);

    expect(await screen.findByRole('heading', { level: 1 }, { timeout: 5000 })).toBeInTheDocument();
    expect(server.of(listAttachmentsRoute)).toHaveLength(0);
    expect(screen.queryByText(/was refused/)).toBeNull();
  });

  it('is said to a reader of the own company, without an offer to upload', async () => {
    const server = fakeServer(shown, undefined, [upload('plan-l3.pdf', 'infected')]);
    await open(server, ['drawing:view']);

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent('refused');
    expect(screen.queryByRole('button', { name: 'Upload another file' })).toBeNull();
  });

  it('is not said once a later file took its place', async () => {
    const files = [upload('plan-l3-v2.pdf', 'clean'), upload('plan-l3.pdf', 'infected')];
    const server = fakeServer(shown, undefined, files);
    await open(server);

    await waitFor(() => {
      expect(server.of(listAttachmentsRoute)).not.toHaveLength(0);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is not asked about once the revision has left work in progress', async () => {
    const shared = revision({ container: 'shared', actions: [], publishedAt: null });
    const server = fakeServer(own({ revisions: [shared], currentRevision: null }), undefined, [
      upload('plan-l3.pdf', 'infected'),
    ]);
    await open(server);

    expect(await screen.findByRole('heading', { level: 1 }, { timeout: 5000 })).toBeInTheDocument();
    expect(server.of(listAttachmentsRoute)).toHaveLength(0);
    expect(screen.queryByText(/was refused/)).toBeNull();
  });

  it('is asked about by no other company', async () => {
    const theirs = detail({ originatorOrgId: OTHER_ORGANISATION_ID, revisions: [wip] });
    const server = fakeServer(theirs, undefined, [upload('plan-l3.pdf', 'infected')]);
    await open(server);

    expect(await screen.findByRole('heading', { level: 1 }, { timeout: 5000 })).toBeInTheDocument();
    expect(server.of(listAttachmentsRoute)).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
