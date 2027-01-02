import {
  closeContractNoticeRoute,
  createContractNoticeRoute,
  createContractTermRoute,
  getContractNoticeRoute,
  getContractRoute,
  listContractEventsRoute,
  listContractMoneyTermsRoute,
  listContractNoticesRoute,
  listContractTermsRoute,
  listMobilisationItemsRoute,
  updateMobilisationItemRoute,
  type NoticeDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { contractRow, id } from '../../test/fake-contracts';
import { renderApp } from '../../test/render-app';

const NOTICES = `/projects/${TEST_PROJECT.projectId}/notices`;
const TERMS = `/projects/${TEST_PROJECT.projectId}/contracts/${id('1')}/terms`;
const CLIENT = { participantId: id('a1'), name: 'Cedar Developments', nameAr: 'سيدار للتطوير' };
const BUILDER = { participantId: id('a2'), name: 'Ironbark', nameAr: 'أيرنبارك' };

const NOTICE: NoticeDetail = {
  id: id('9'),
  contractId: id('1'),
  contractReference: 'CTR-001',
  number: 3,
  kind: 'delay',
  subject: 'Late access to the podium',
  clause: '8.5',
  servedBy: BUILDER,
  servedTo: [CLIENT],
  servedOn: '2026-11-02',
  replyDueOn: '2026-11-16',
  status: 'open',
  closedOn: null,
  overdue: true,
  rowVersion: 1,
  canMarkReplied: false,
  canWithdraw: true,
};
const { canMarkReplied: _replied, canWithdraw: _withdraw, ...LISTED } = NOTICE;

const HOARDING = {
  id: id('81'),
  kind: 'hoarding',
  title: 'Boundary hoarding',
  dueOn: '2026-12-01',
  doneOn: null,
  withdrawn: false,
  late: true,
  doneLate: false,
  firstDueOn: '2026-12-01',
  rowVersion: 4,
} as const;

interface Server {
  /** Who may serve gets the contracts to serve under. */
  readonly canServe?: boolean;
  readonly showsMoney?: boolean;
  /** The checklist line was first due on another date. */
  readonly firstDueOn?: string;
  readonly canAdd?: boolean;
  /** The reader is no party of the contract: its terms are not there for them. */
  readonly hidden?: boolean;
  readonly refuse?: Error;
}

function fakeTerms(server: Server = {}) {
  const call = vi.fn((route: RouteContract, _options: CallOptions = {}): Promise<unknown> => {
    const { operationId } = route;
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    const hidden = () => Promise.reject(refusal(404, 'NOT_FOUND', operationId));
    switch (operationId) {
      case listContractNoticesRoute.operationId:
        return ok({
          items: [LISTED],
          truncated: false,
          contractChoices: server.canServe
            ? [{ id: id('1'), reference: 'CTR-001', title: null, parties: [CLIENT] }]
            : [],
        });
      case getContractNoticeRoute.operationId:
        return ok(NOTICE);
      case createContractNoticeRoute.operationId:
        return server.refuse ? Promise.reject(server.refuse) : ok(NOTICE, 201);
      case closeContractNoticeRoute.operationId:
        return ok(undefined, 204);
      case getContractRoute.operationId: {
        const { parties: _parties, ...contract } = contractRow({
          id: id('1'),
          reference: 'CTR-001',
        });
        return server.hidden ? hidden() : ok(contract);
      }
      case listContractTermsRoute.operationId:
        return server.hidden
          ? hidden()
          : ok({
              items: [
                {
                  id: id('71'),
                  key: 'notice_reply_period_days',
                  days: 14,
                  text: null,
                  effectiveFrom: '2026-01-01',
                  clause: '1.3',
                  inForce: true,
                },
              ],
              canAdd: server.canAdd ?? false,
              showsMoney: server.showsMoney ?? false,
            });
      case listContractMoneyTermsRoute.operationId:
        return ok({
          items: [
            {
              id: id('72'),
              key: 'retention_rate',
              basisPoints: 250,
              amountMinor: null,
              currency: null,
              effectiveFrom: '2026-01-01',
              clause: '14.3',
              inForce: true,
            },
          ],
        });
      case listContractEventsRoute.operationId:
        return ok({ items: [], canAdd: false });
      case createContractTermRoute.operationId:
        return ok(undefined, 204);
      case listMobilisationItemsRoute.operationId:
        return ok({
          items: [{ ...HOARDING, firstDueOn: server.firstDueOn ?? HOARDING.firstDueOn }],
          canAdd: server.canAdd ?? false,
          canEdit: server.canAdd ?? false,
        });
      case updateMobilisationItemRoute.operationId:
        return server.refuse ? Promise.reject(server.refuse) : ok(HOARDING);
      default:
        return Promise.reject(new Error(`Not faked: ${operationId}`));
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}

const PERMISSIONS = ['contract:view', 'contract_notice:view', 'contract_event:view'];

async function open(
  path: string,
  server: Server = {},
  options: { language?: 'en' | 'ar'; disabled?: readonly string[] } = {},
) {
  const api = fakeTerms(server);
  const view = await renderApp({
    path,
    language: options.language ?? 'en',
    apiClient: api.client,
    permissions: PERMISSIONS,
    projects: [TEST_PROJECT],
    disabledModules: options.disabled ?? [],
  });
  return { ...view, calls: () => api.call.mock.calls.map(([route]) => route.operationId), api };
}

const sent = (api: ReturnType<typeof fakeTerms>, route: RouteContract) =>
  api.call.mock.calls.find(([called]) => called.operationId === route.operationId)?.[1];

describe('the notices register', () => {
  it('lists a notice with its contract, number and overdue mark', async () => {
    await open(NOTICES);
    await screen.findByRole('link', { name: NOTICE.subject });
    const table = screen.getByRole('table', { name: 'Notices served' });

    expect(table).toHaveTextContent('CTR-001 · 3');
    expect(table).toHaveTextContent('Reply overdue');
    expect(screen.queryByRole('button', { name: 'Record a notice' })).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('serves a notice on the ticked companies, once every field is filled', async () => {
    const user = userEvent.setup();
    const view = await open(NOTICES, { canServe: true });
    await user.click(await screen.findByRole('button', { name: 'Record a notice' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Record' }));
    expect(view.calls()).not.toContain(createContractNoticeRoute.operationId);

    await user.click(within(dialog).getByRole('checkbox', { name: 'Cedar Developments' }));
    await user.selectOptions(within(dialog).getByLabelText(/Kind/), 'delay');
    await user.type(within(dialog).getByLabelText(/Subject/), 'Late access');
    await user.type(within(dialog).getByLabelText(/Clause/), '8.5');
    await user.type(within(dialog).getByLabelText(/Served on/), '2026-11-02');
    await user.click(within(dialog).getByRole('button', { name: 'Record' }));

    await waitFor(() => {
      expect(view.calls()).toContain(createContractNoticeRoute.operationId);
    });
    expect(sent(view.api, createContractNoticeRoute)?.body).toEqual({
      contractId: id('1'),
      kind: 'delay',
      subject: 'Late access',
      clause: '8.5',
      servedOn: '2026-11-02',
      servedTo: [CLIENT.participantId],
    });
  });

  it('says in words why a notice was not saved', async () => {
    const user = userEvent.setup();
    await open(NOTICES, {
      canServe: true,
      refuse: refusal(422, 'CONTRACT_NOTICE_TERM_MISSING', 'createContractNotice'),
    });
    await user.click(await screen.findByRole('button', { name: 'Record a notice' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Cedar Developments' }));
    await user.selectOptions(within(dialog).getByLabelText(/Kind/), 'delay');
    await user.type(within(dialog).getByLabelText(/Subject/), 'Late access');
    await user.type(within(dialog).getByLabelText(/Clause/), '8.5');
    await user.type(within(dialog).getByLabelText(/Served on/), '2026-11-02');
    await user.click(within(dialog).getByRole('button', { name: 'Record' }));

    expect(await within(dialog).findByText(/no such period on the day served/)).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await open(NOTICES, {}, { language: 'ar' });

    expect(await screen.findByRole('table', { name: 'الإشعارات المرسلة' })).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('is not there when the module is off', async () => {
    const view = await open(NOTICES, {}, { disabled: ['commercial-terms'] });

    await screen.findByRole('heading', { level: 1 });
    expect(view.calls()).not.toContain(listContractNoticesRoute.operationId);
    expect(screen.queryByRole('link', { name: 'Notices' })).not.toBeInTheDocument();
  });
});

describe('one notice', () => {
  it('offers only what the server allows, and closes at the version shown', async () => {
    const user = userEvent.setup();
    const view = await open(`${NOTICES}/${NOTICE.id}`);
    await screen.findByRole('heading', { level: 1, name: 'Notice 3' });

    expect(screen.getByText('Ironbark')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record the reply' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Withdraw the notice' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Date of the withdrawal/), '2026-11-20');
    await user.click(within(dialog).getByRole('button', { name: 'Record' }));

    await waitFor(() => {
      expect(sent(view.api, closeContractNoticeRoute)).toMatchObject({
        ifMatch: 1,
        body: { status: 'withdrawn', on: '2026-11-20' },
      });
    });
  });
});

describe('the terms of a contract', () => {
  it('never asks for rates or amounts when they are not the reader’s to see', async () => {
    const view = await open(TERMS);
    await screen.findByText('14 days');

    expect(screen.queryByRole('heading', { name: 'Rates and amounts' })).not.toBeInTheDocument();
    expect(view.calls()).not.toContain(listContractMoneyTermsRoute.operationId);
    expect(screen.queryByRole('button', { name: 'Add a term' })).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows the money side its rates', async () => {
    await open(TERMS, { showsMoney: true, canAdd: true });

    expect(await screen.findByText('2.5%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a rate or amount' })).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('adds a period as a whole number of days', async () => {
    const user = userEvent.setup();
    const view = await open(TERMS, { canAdd: true });
    await user.click(await screen.findByRole('button', { name: 'Add a term' }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(/^Term/), 'payment_period_days');
    await user.type(within(dialog).getByLabelText(/Number of days|Days/), '56');
    await user.type(within(dialog).getByLabelText(/Effective from/), '2026-02-01');
    await user.type(within(dialog).getByLabelText(/Clause/), '14.7');
    await user.click(within(dialog).getByRole('button', { name: 'Record' }));

    await waitFor(() => {
      expect(sent(view.api, createContractTermRoute)?.body).toEqual({
        key: 'payment_period_days',
        days: 56,
        effectiveFrom: '2026-02-01',
        clause: '14.7',
      });
    });
  });

  it('is not found for a company that is no party of the contract', async () => {
    await open(TERMS, { hidden: true });

    expect(
      await screen.findByRole('heading', { level: 1, name: /not found/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText('14 days')).not.toBeInTheDocument();
  });
});

describe('the mobilisation checklist', () => {
  const show = async (server: Server = {}, permissions = [...PERMISSIONS, 'mobilisation:view']) => {
    const api = fakeTerms(server);
    await renderApp({
      path: TERMS,
      language: 'en',
      apiClient: api.client,
      permissions,
      projects: [TEST_PROJECT],
    });
    return api;
  };

  it('says in words what is late, and offers a reader no change', async () => {
    await show();
    const card = await screen.findByRole('region', { name: 'Mobilisation' });
    await within(card).findByText('Boundary hoarding');

    expect(card).toHaveTextContent('Late');
    expect(card).not.toHaveTextContent('First due');
    expect(within(card).queryByRole('button')).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('keeps the first due date in sight once it was moved', async () => {
    await show({ firstDueOn: '2026-11-01' });
    const card = await screen.findByRole('region', { name: 'Mobilisation' });

    expect(await within(card).findByText(/First due:.*Nov/)).toBeInTheDocument();
  });

  it('is not asked for without the permission', async () => {
    const api = await show({}, PERMISSIONS);
    await screen.findByRole('region', { name: 'Periods and wordings' });

    expect(screen.queryByRole('region', { name: 'Mobilisation' })).not.toBeInTheDocument();
    expect(api.call.mock.calls.map(([route]) => route.operationId)).not.toContain(
      listMobilisationItemsRoute.operationId,
    );
  });

  it('sends the done date against the version the form opened with', async () => {
    const user = userEvent.setup();
    const api = await show({ canAdd: true });
    await user.click(await screen.findByRole('button', { name: 'Update Boundary hoarding' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Done on/), '2026-12-03');
    await user.click(within(dialog).getByRole('button', { name: 'Record' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(sent(api, updateMobilisationItemRoute)).toMatchObject({
      ifMatch: 4,
      body: { dueOn: '2026-12-01', doneOn: '2026-12-03', withdrawn: false },
    });
  });
});
