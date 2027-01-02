import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { refusal, testUser } from '../../test/fake-api';
import {
  fakeSetup,
  GUEST_ID,
  HOST_ADMINISTRATOR,
  member,
  secondFactorReset,
} from '../../test/fake-setup';
import { seriousViolations } from '../../test/axe';
import { renderApp } from '../../test/render-app';

const guestPage = `/set-up/companies/${GUEST_ID}`;
const open = (server = fakeSetup(), user = HOST_ADMINISTRATOR, language?: 'ar') =>
  renderApp({
    path: guestPage,
    user,
    apiClient: server.client,
    ...(language ? { language } : {}),
  });
const withPerson = (changes: Parameters<typeof fakeSetup>[0] = {}) =>
  fakeSetup({ members: [member()], ...changes });

const openDialog = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Reset second factor' }));
  return screen.getByRole('dialog');
};
const confirmIn = (dialog: HTMLElement) =>
  within(dialog).getByRole('button', { name: 'Reset second factor' });

describe("resetting a person's second factor", () => {
  it('says what it does, asks once, and then says it is being made', async () => {
    const server = withPerson();
    await open(server);
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('after you checked that it is really them');
    expect(server.sent('requestSecondFactorReset')).toEqual([]);

    await userEvent.click(confirmIn(dialog));

    expect(await within(dialog).findByText('The reset is being made.')).toBeInTheDocument();
    expect(server.sent('requestSecondFactorReset')).toMatchObject([
      { params: { companyId: GUEST_ID, membershipId: member().membershipId } },
    ]);
    expect(
      within(dialog).queryByRole('button', { name: 'Reset second factor' }),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeEnabled();
  });

  it('says how the last one ended, and lets it be asked again', async () => {
    const reset = secondFactorReset({
      status: 'failed',
      failureCode: 'RESET_PROVIDER_UNAVAILABLE',
      completedAt: null,
    });
    await open(withPerson({ reset }));

    const dialog = await openDialog();

    expect(await within(dialog).findByText(/did not happen/)).toHaveTextContent(
      'RESET_PROVIDER_UNAVAILABLE',
    );
    expect(confirmIn(dialog)).toBeEnabled();
  });

  it('shows a refusal, and keeps the dialog open', async () => {
    await open(withPerson({ refusal: refusal(403, 'FORBIDDEN', 'requestSecondFactorReset') }));
    const dialog = await openDialog();

    await userEvent.click(confirmIn(dialog));

    expect(await within(dialog).findByText('The change was not made')).toBeInTheDocument();
    expect(confirmIn(dialog)).toBeEnabled();
  });

  it('is not offered for a person who never signed in', async () => {
    await open(fakeSetup({ members: [member({ signedIn: false })] }));

    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset second factor' })).not.toBeInTheDocument();
  });

  it('is not offered without the permission, nor for oneself', async () => {
    const viewer = testUser({ companyPermissions: ['organisation:view', 'user:view'] });
    await open(withPerson(), viewer);
    expect(await screen.findByText('Amal Haddad')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset second factor' })).not.toBeInTheDocument();
  });

  it('is not offered on one\u2019s own row', async () => {
    await open(fakeSetup({ members: [member({ userId: HOST_ADMINISTRATOR.userId ?? '' })] }));

    expect(await screen.findByText('Amal Haddad')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset second factor' })).not.toBeInTheDocument();
  });

  it('reads in Arabic, with nothing a screen reader would stumble on', async () => {
    await open(withPerson(), HOST_ADMINISTRATOR, 'ar');

    await userEvent.click(await screen.findByRole('button', { name: 'إعادة ضبط العامل الثاني' }));
    const dialog = screen.getByRole('dialog');

    expect(dialog).toHaveTextContent('Amal Haddad');
    expect(await seriousViolations()).toEqual([]);
  });
});
