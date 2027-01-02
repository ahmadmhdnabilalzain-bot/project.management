import {
  createRevisionRoute,
  getDrawingOptionsRoute,
  getDrawingRoute,
  MAX_ISSUE_RECIPIENTS,
  listAttachmentsRoute,
  listDrawingNotesRoute,
  getDrawingConversionRoute,
  getDrawingRevisionFileRoute,
  issueForConstructionRoute,
  issueRevisionRoute,
  publishRevisionRoute,
  shareRevisionRoute,
  type RouteContract,
} from '@pm/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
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
        // A copy each time, so that a test can change what the next read says.
        return ok({ ...shown });
      // The page asks for notes too; this story has none.
      case listDrawingNotesRoute.operationId:
        return ok({
          revisionId: shown.revisions[0]?.id,
          canvasFileId: null,
          editable: false,
          myDraftLayerId: null,
          data: [],
        });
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
      case issueForConstructionRoute.operationId:
        return shareFailure
          ? Promise.reject(refusal(422, shareFailure, route.operationId))
          : ok(shown);
      case issueRevisionRoute.operationId:
        return shareFailure
          ? Promise.reject(refusal(422, shareFailure, route.operationId))
          : ok(revision());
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

  it('sends the code for tender only when the person ticks it', async () => {
    const server = fakeServer(own({ actions: ['add-revision', 'issue-for-tender'] }));
    await open(server);
    await userEvent.click(await button('New revision'));
    await userEvent.type(screen.getByLabelText('Reason for issue'), 'Out to tender');
    const tick = screen.getByRole('checkbox', { name: 'Issued for tender' });
    expect(tick).not.toBeChecked();
    await userEvent.click(tick);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(input as HTMLInputElement, new File(['%PDF'], 'plan.pdf'));

    await userEvent.click(await button('Upload'));

    await waitFor(() => {
      expect(server.of(createRevisionRoute)[0]?.body).toEqual({
        reasonForIssue: 'Out to tender',
        statusCode: 'IFT',
      });
    });
  });

  it('has no tick where the server does not offer a tender issue', async () => {
    await open(fakeServer(own({ actions: ['add-revision'] })));

    await userEvent.click(await button('New revision'));

    expect(screen.queryByRole('checkbox', { name: 'Issued for tender' })).toBeNull();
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

describe('a published drawing some companies were not given', () => {
  const LATE = { organisationId: '0190c7a1-0000-7000-8000-00000000cc02', name: 'Late Joiner' };
  const missing = own({ currentRevisionMissing: [LATE] });

  it('is said to its originator, who gives it to the companies they choose', async () => {
    const server = fakeServer(missing);
    await open(server);

    expect(
      await screen.findByText(/has not been given to every company/, {}, { timeout: 5000 }),
    ).toHaveTextContent('C02');
    await userEvent.click(await button('Give it to them'));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Give' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('at least one company');
    expect(server.of(issueRevisionRoute)).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Late Joiner' }));
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Give' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(server.of(issueRevisionRoute)).toMatchObject([
      {
        params: { revisionId: missing.currentRevision?.id },
        body: { recipientOrgIds: [LATE.organisationId] },
      },
    ]);
    // The drawing is read again, which is what takes the notice away.
    expect(server.of(getDrawingRoute).length).toBeGreaterThan(1);
  });

  it('keeps the dialog and says why when the server refuses', async () => {
    await open(fakeServer(missing, 'DRAWING_RECIPIENT_NOT_ACTIVE'));
    await userEvent.click(await button('Give it to them'));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Late Joiner' }));

    await userEvent.click(within(dialog).getByRole('button', { name: 'Give' }));

    expect(await within(dialog).findByText('The drawing was not given')).toBeInTheDocument();
  });

  const OTHER = { organisationId: '0190c7a1-0000-7000-8000-00000000cc03', name: 'Other Joiner' };
  const checkbox = (name: string) =>
    within(screen.getByRole('dialog')).getByRole('checkbox', { name });

  it('does not open again by itself when the read after giving ends before the rest', async () => {
    const shown = own({ currentRevisionMissing: [LATE] });
    const server = fakeServer(shown);
    const call = server.client.call.bind(server.client);
    let isGiven = false;
    const slow = (route: RouteContract, options?: CallOptions) => {
      if (route.operationId === issueRevisionRoute.operationId) {
        isGiven = true;
        shown.currentRevisionMissing = [];
      }
      // Another read of the drawing's family that does not come back in time.
      return isGiven && route.operationId === getDrawingConversionRoute.operationId
        ? new Promise<never>(() => undefined)
        : call(route, options);
    };
    const { queryClient } = await open({ ...server, client: { call: slow } as ApiClient });
    await userEvent.click(await button('Give it to them'));
    await userEvent.click(checkbox('Late Joiner'));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Give' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Give it to them' })).toBeNull();
    });

    shown.currentRevisionMissing = [OTHER];
    void queryClient.invalidateQueries();

    await button('Give it to them');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('drops the refusal once the choice is changed', async () => {
    await open(fakeServer(missing, 'DRAWING_RECIPIENT_NOT_ACTIVE'));
    await userEvent.click(await button('Give it to them'));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(checkbox('Late Joiner'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Give' }));
    await within(dialog).findByText('The drawing was not given');

    await userEvent.click(checkbox('Late Joiner'));

    await waitFor(() => {
      expect(within(dialog).queryByText('The drawing was not given')).toBeNull();
    });
  });

  it('sends no company that has left the list since it was chosen', async () => {
    const shown = own({ currentRevisionMissing: [LATE, OTHER] });
    const server = fakeServer(shown);
    const { queryClient } = await open(server);
    await userEvent.click(await button('Give it to them'));
    await userEvent.click(checkbox('Late Joiner'));

    shown.currentRevisionMissing = [OTHER];
    void queryClient.invalidateQueries();
    await waitFor(() => {
      expect(screen.queryByRole('checkbox', { name: 'Late Joiner' })).toBeNull();
    });
    await userEvent.click(checkbox('Other Joiner'));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Give' }));

    await waitFor(() => {
      expect(server.of(issueRevisionRoute)).toMatchObject([
        { body: { recipientOrgIds: [OTHER.organisationId] } },
      ]);
    });
  });

  /** A server that holds its answer to giving until the test releases it. */
  function heldServer() {
    const server = fakeServer(own({ currentRevisionMissing: [LATE, OTHER] }));
    const call = server.client.call.bind(server.client);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const client = {
      call: async (route: RouteContract, options?: CallOptions) => {
        const answer = call(route, options);
        if (route.operationId === issueRevisionRoute.operationId) await held;
        return answer;
      },
    } as ApiClient;
    return {
      ...server,
      client,
      release: () => {
        release();
      },
    };
  }

  /** Returns the button pressed: while it waits it is named by what it does. */
  const sendToLateJoiner = async () => {
    await userEvent.click(await button('Give it to them'));
    await userEvent.click(checkbox('Late Joiner'));
    const give = within(screen.getByRole('dialog')).getByRole('button', { name: 'Give' });
    await userEvent.click(give);
    return give;
  };

  it('takes no change of the choice while it is being sent', async () => {
    const server = heldServer();
    await open(server);
    const give = await sendToLateJoiner();

    await userEvent.click(checkbox('Other Joiner'));

    expect(checkbox('Other Joiner')).toBeDisabled();
    await userEvent.click(give);
    expect(server.of(issueRevisionRoute)).toHaveLength(1);
  });

  it('leaves a dialog opened since then alone when an earlier one succeeds late', async () => {
    const server = heldServer();
    await open(server);
    await sendToLateJoiner();
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    await userEvent.click(await button('Give it to them'));
    await userEvent.click(checkbox('Other Joiner'));
    const reads = server.of(getDrawingRoute).length;

    server.release();

    // The read after the success shows that the answer has been taken in.
    await waitFor(() => {
      expect(server.of(getDrawingRoute).length).toBeGreaterThan(reads);
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(checkbox('Other Joiner')).toBeChecked();
  });

  it('lets no more be chosen than one request takes', async () => {
    const many = Array.from({ length: MAX_ISSUE_RECIPIENTS + 1 }, (_, n) => ({
      organisationId: `0190c7a1-0000-7000-8000-0000000d${String(n).padStart(4, '0')}`,
      name: `Company ${String(n)}`,
    }));
    await open(fakeServer(own({ currentRevisionMissing: many })));
    await userEvent.click(await button('Give it to them'));
    const boxes = within(screen.getByRole('dialog')).getAllByRole('checkbox');

    for (const box of boxes.slice(0, MAX_ISSUE_RECIPIENTS)) fireEvent.click(box);

    expect(boxes[MAX_ISSUE_RECIPIENTS]).toBeDisabled();
    expect(boxes[0]).toBeEnabled();
  });

  it('offers nothing to a person who may not publish, and says nothing when all hold it', async () => {
    await open(fakeServer(missing), ['drawing:view', 'drawing:create']);
    await screen.findByRole('heading', { level: 1 }, { timeout: 5000 });
    expect(screen.queryByText(/has not been given to every company/)).toBeNull();
    cleanup();

    await open(fakeServer(own()));
    await screen.findByRole('heading', { level: 1 }, { timeout: 5000 });
    expect(screen.queryByText(/has not been given to every company/)).toBeNull();
  });
});
