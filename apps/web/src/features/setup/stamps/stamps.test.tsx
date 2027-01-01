import { MAX_STAMP_IMAGE_BYTES, type RouteContract, type Stamp } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../../api/client';
import { seriousViolations } from '../../../test/axe';
import { refusal, testUser } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';

const ADMIN = testUser({
  companyPermissions: ['organisation:view', 'stamp:view', 'stamp:manage', 'stamp:revoke'],
});
const ADMIN_NAME = 'Dev User';
const ADMIN_ID = '0190c7a1-0000-7000-8000-000000000003';
const id = (n: number) => `0190c7a1-0000-7000-8000-000000005${String(n).padStart(3, '0')}`;
const COLLEAGUE = { userId: id(1), name: 'Amal Haddad' };
const SIGNATORY = {
  ...COLLEAGUE,
  roleLabel: 'Document controller',
  validFrom: '2026-12-20T08:00:00.000Z',
  authorisedByName: 'Dev User',
};

const stamp = (changes: Partial<Stamp> = {}): Stamp => ({
  id: id(10),
  purpose: 'submission',
  name: 'Company stamp',
  status: 'draft',
  revocationRequested: null,
  revocation: null,
  versions: [
    {
      versionNo: 1,
      status: 'current',
      textEn: 'Gulf Build LLC',
      textAr: 'الخليج للبناء',
      imageSha256: 'a'.repeat(64),
      createdAt: '2026-12-20T08:00:00.000Z',
      revocation: null,
    },
  ],
  signatories: [],
  rowVersion: 3,
  ...changes,
});

function server(stamps: readonly Stamp[], refused?: ReturnType<typeof refusal>) {
  const call = vi.fn((route: RouteContract, _options?: CallOptions): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    if (route.operationId === 'listOrgStamps') return ok({ items: stamps });
    if (route.operationId === 'listOrgStampCandidates') {
      return ok({ items: [COLLEAGUE, { userId: ADMIN_ID, name: ADMIN_NAME }] });
    }
    if (refused) return Promise.reject(refused);
    return ok(stamp());
  });
  const sent = (operationId: string) =>
    call.mock.calls
      .filter(([route]) => route.operationId === operationId)
      .map(([, options]) => options ?? {});
  return { client: { call } as unknown as ApiClient, sent };
}

const open = (api = server([stamp()]), user = ADMIN, language?: 'ar') =>
  renderApp({
    path: '/set-up/stamps',
    user,
    apiClient: api.client,
    ...(language ? { language } : {}),
  });

const png = (size = 8, type = 'image/png') => new File([new Uint8Array(size)], 's.png', { type });

describe('company stamps', () => {
  it('shows a stamp with its words and image, and nothing serious for a screen reader', async () => {
    await open();

    expect(await screen.findByRole('heading', { name: 'Company stamp' })).toBeInTheDocument();
    expect(screen.getByText('Gulf Build LLC')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Image of the stamp Company stamp' })).toHaveAttribute(
      'src',
      expect.stringContaining(`/v1/org-stamps/${id(10)}/versions/1/image`),
    );
    expect(await seriousViolations()).toEqual([]);
  });

  it('adds a stamp only when everything is filled in, with a PNG within the size', async () => {
    const api = server([]);
    await open(api);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add a stamp' })).at(0) ?? document.body);
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(api.sent('createOrgStamp')).toEqual([]);

    await userEvent.type(dialog.getByLabelText(/^Name/), 'Main stamp');
    await userEvent.type(dialog.getByLabelText(/Wording in English/), 'Gulf Build');
    await userEvent.type(dialog.getByLabelText(/Wording in Arabic/), 'الخليج');
    const image = dialog.getByLabelText('Stamp image');
    await userEvent.upload(image, png(MAX_STAMP_IMAGE_BYTES + 1));
    expect(dialog.getByRole('alert')).toHaveTextContent('larger than 500 KB');
    await userEvent.upload(image, png());
    await waitFor(() => {
      expect(dialog.queryByRole('alert')).not.toBeInTheDocument();
    });
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(api.sent('createOrgStamp')).toMatchObject([
        { body: { purpose: 'submission', name: 'Main stamp', imageBase64: 'AAAAAAAAAAA=' } },
      ]);
    });
    expect(api.sent('createOrgStamp')[0]?.idempotencyKey).toBeDefined();
  });

  it('cannot be put into use before somebody may apply it', async () => {
    await open();
    expect(await screen.findByRole('button', { name: 'Put into use' })).toBeDisabled();
    expect(screen.getByText(/Authorise at least one person/)).toBeInTheDocument();
  });

  it('puts into use against the version shown, and says why it was refused', async () => {
    const api = server(
      [stamp({ signatories: [SIGNATORY] })],
      refusal(409, 'STALE_VERSION', 'activateOrgStamp'),
    );
    await open(api);

    await userEvent.click(await screen.findByRole('button', { name: 'Put into use' }));

    expect(api.sent('activateOrgStamp')).toMatchObject([{ ifMatch: 3 }]);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('authorises a colleague, and never offers oneself', async () => {
    const api = server([stamp()]);
    await open(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Authorise a person' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByRole('option', { name: 'Amal Haddad' })).toBeInTheDocument();
    expect(dialog.queryByRole('option', { name: ADMIN_NAME })).not.toBeInTheDocument();

    await userEvent.selectOptions(dialog.getByLabelText(/^Person/), COLLEAGUE.userId);
    await userEvent.type(dialog.getByLabelText(/Their role/), 'Controller');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    expect(api.sent('authoriseOrgStampSignatory')).toMatchObject([
      { body: { userId: COLLEAGUE.userId, roleLabel: 'Controller' }, ifMatch: 3 },
    ]);
  });

  it('asks before removing a person', async () => {
    const api = server([stamp({ signatories: [SIGNATORY] })]);
    await open(api);

    await userEvent.click(await screen.findByRole('button', { name: 'Remove Amal Haddad' }));
    expect(api.sent('removeOrgStampSignatory')).toEqual([]);
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }),
    );

    expect(api.sent('removeOrgStampSignatory')).toMatchObject([
      { params: { userId: COLLEAGUE.userId }, ifMatch: 3 },
    ]);
  });

  const requested = (byUserId: string) =>
    stamp({
      revocationRequested: {
        reason: 'compromised',
        effectiveFrom: '2026-12-21T08:00:00.000Z',
        byUserId,
        byName: 'Dev User',
      },
    });

  it('lets a second administrator confirm a revocation with the reason first given', async () => {
    const api = server([requested(COLLEAGUE.userId)]);
    await open(api);

    await userEvent.click(await screen.findByRole('button', { name: 'Confirm revocation' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('Reason')).toBeDisabled();
    await userEvent.click(dialog.getByRole('button', { name: 'Revoke' }));

    expect(api.sent('revokeOrgStamp')).toMatchObject([{ body: { reason: 'compromised' } }]);
    expect(screen.queryByRole('button', { name: 'New version' })).not.toBeInTheDocument();
  });

  it('offers the person who asked no way to confirm, whatever their name', async () => {
    await open(server([requested(ADMIN_ID)]));
    await screen.findByRole('heading', { name: 'Company stamp' });
    expect(screen.queryByRole('button', { name: 'Confirm revocation' })).not.toBeInTheDocument();
  });

  it('offers no change to a person who may only look', async () => {
    await open(
      server([stamp({ signatories: [SIGNATORY] })]),
      testUser({ companyPermissions: ['organisation:view', 'stamp:view'] }),
    );
    await screen.findByRole('heading', { name: 'Company stamp' });
    for (const name of [/Remove/, /Revoke/, 'Put into use', 'Add a stamp', 'New version']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('reads in Arabic', async () => {
    await open(server([stamp()]), ADMIN, 'ar');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'أختام الشركة' }),
    ).toBeInTheDocument();
  });
});
