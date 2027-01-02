import { fireEvent, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { refusal, TEST_ORGANISATION_ID, testUser } from '../../test/fake-api';
import { fakeSetup, GUEST_ID, HOST_ADMINISTRATOR, invitation, member } from '../../test/fake-setup';
import { seriousViolations } from '../../test/axe';
import { renderApp } from '../../test/render-app';

const open = (path: string, server = fakeSetup(), user = HOST_ADMINISTRATOR, language?: 'ar') =>
  renderApp({ path, user, apiClient: server.client, ...(language ? { language } : {}) });
const guestPage = `/set-up/companies/${GUEST_ID}`;

describe('the register of companies', () => {
  it('lists them, and lets the host add one', async () => {
    const server = fakeSetup();
    await open('/set-up/companies', server);
    expect(await screen.findByRole('link', { name: 'Gulf Build' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add a company' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(server.sent('createCompany')).toEqual([]);

    await userEvent.type(within(dialog).getByLabelText(/Name in English/), 'New Works');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Main contractor' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(server.sent('createCompany')).toMatchObject([
      { body: { legalNameEn: 'New Works', partyTypes: ['main_contractor'], legalNameAr: null } },
    ]);
    expect(server.sent('createCompany')[0]?.idempotencyKey).toBeDefined();
  });

  it('cannot be closed while it saves, so that a failure is seen', async () => {
    const server = fakeSetup({ holds: 'createCompany' });
    await open('/set-up/companies', server);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a company' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Name in English/), 'New Works');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Main contractor' }));

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(dialog).toHaveAttribute('open');
    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('says what to do when there is no company, with the button to do it', async () => {
    await open('/set-up/companies', fakeSetup({ companies: [] }));
    await screen.findByRole('heading', { name: 'No companies yet' });
    const empty = screen.getByRole('cell');
    expect(empty).toHaveTextContent('Add the consultant, the contractor');

    await userEvent.click(within(empty).getByRole('button', { name: 'Add a company' }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('offers no new company to a person without that permission', async () => {
    await open('/set-up/companies', fakeSetup(), testUser({ companyPermissions: [] }));
    expect(await screen.findByRole('link', { name: 'Gulf Build' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a company' })).not.toBeInTheDocument();
  });

  it('shows the Arabic name in Arabic', async () => {
    await open('/set-up/companies', fakeSetup(), HOST_ADMINISTRATOR, 'ar');
    expect(await screen.findByRole('link', { name: 'تطوير المضيف' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'الشركات' })).toBeInTheDocument();
  });
});

describe('the menu', () => {
  it('leads to the companies and stays marked on every set-up page', async () => {
    await open('/set-up');
    expect(await screen.findByRole('link', { name: 'Gulf Build' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).getByRole('link', { name: 'Set-up' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});

describe('one company', () => {
  it("makes another company's first administrator, and shows the link once", async () => {
    const server = fakeSetup();
    await open(guestPage, server);
    await userEvent.click(await screen.findByRole('button', { name: 'Invite an administrator' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Name/), 'Omar Said');
    await userEvent.type(within(dialog).getByLabelText(/Email address/), 'omar@example.test');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make the link' }));

    expect(await within(dialog).findByLabelText('Link')).toHaveValue(
      'https://example.test/invitation#one-time',
    );
    expect(server.sent('inviteCompanyMember')).toMatchObject([
      {
        params: { companyId: GUEST_ID },
        body: {
          displayName: 'Omar Said',
          email: 'omar@example.test',
          companyRole: 'organisation_admin',
        },
      },
    ]);
  });

  it('keeps Cancel still while the invitation is made', async () => {
    await open(guestPage, fakeSetup({ holds: 'inviteCompanyMember' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Invite an administrator' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Name/), 'Omar Said');
    await userEvent.type(within(dialog).getByLabelText(/Email address/), 'omar@example.test');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Make the link' }));

    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('offers no invitation once another company has its own administrator', async () => {
    await open(guestPage, fakeSetup({ members: [member()] }));
    expect(await screen.findByText(/has its own administrators/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Invite/ })).not.toBeInTheDocument();
  });

  it('asks for the address again to send a new link', async () => {
    const server = fakeSetup({
      invitations: [invitation({ companyRoles: ['organisation_admin'] })],
    });
    await open(guestPage, server);
    await userEvent.click(await screen.findByRole('button', { name: 'Send again' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Email address/), 'sara@example.test');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make the link' }));

    expect(await within(dialog).findByLabelText('Link')).toBeInTheDocument();
    expect(server.sent('renewCompanyInvitation')).toMatchObject([
      { params: { invitationId: invitation().invitationId }, body: { email: 'sara@example.test' } },
    ]);
  });

  it("offers a new link only for the administrator's invitation on another company's page", async () => {
    const server = fakeSetup({
      invitations: [
        invitation({ companyRoles: ['organisation_admin'] }),
        invitation({
          invitationId: '0190c7a1-0000-7000-8000-0000000000d9',
          displayName: 'Hadi Karim',
        }),
      ],
    });
    await open(guestPage, server);
    const row = (name: string) => screen.getByText(name).closest('tr') ?? document.body;
    await screen.findByText('Hadi Karim');

    expect(within(row('Sara Nasser')).getByRole('button', { name: 'Send again' })).toBeVisible();
    expect(
      within(row('Hadi Karim')).queryByRole('button', { name: 'Send again' }),
    ).not.toBeInTheDocument();
    expect(within(row('Hadi Karim')).getByRole('button', { name: 'Withdraw' })).toBeVisible();
  });

  it("offers a new link for every open invitation on the person's own company", async () => {
    await open(
      `/set-up/companies/${TEST_ORGANISATION_ID}`,
      fakeSetup({ invitations: [invitation()] }),
    );
    expect(await screen.findByRole('button', { name: 'Send again' })).toBeVisible();
  });

  it('says what a removal takes before it is made', async () => {
    const server = fakeSetup({ members: [member()] });
    await open(guestPage, server);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove Amal Haddad?' });
    expect(within(dialog).getByText(/every seat on every project/)).toBeInTheDocument();
    expect(server.sent('removeCompanyMember')).toEqual([]);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

    expect(server.sent('removeCompanyMember')).toMatchObject([
      { params: { membershipId: member().membershipId } },
    ]);
  });

  it('keeps the dialog open and says why when the server refuses', async () => {
    const server = fakeSetup({
      invitations: [invitation()],
      refusal: refusal(403, 'FORBIDDEN', 'withdrawCompanyInvitation'),
    });
    await open(guestPage, server);
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('permission');
  });

  it('has no accessibility violations', async () => {
    await open(guestPage, fakeSetup({ members: [member()], invitations: [invitation()] }));
    await screen.findByText('Sara Nasser');
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('a set-up page the server refuses', () => {
  it.each([
    ['the register', '/set-up/companies'],
    ['a company', guestPage],
  ])('is_not_found_on_%s', async (_page, path) => {
    await open(path, fakeSetup({ readRefusal: refusal(404, 'NOT_FOUND', 'listCompanies') }));

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers_to_try_again_on_any_other_failure', async () => {
    const failure = refusal(409, 'CONFLICT', 'listCompanies');
    await open('/set-up/companies', fakeSetup({ readRefusal: failure }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});

describe('the tab of a refused page', () => {
  it.each([
    ['the register', '/set-up/companies'],
    ['a company', guestPage],
  ])('stays_not_found_on_%s_after_the_language_changes', async (_page, path) => {
    await renderApp({
      path,
      user: HOST_ADMINISTRATOR,
      apiClient: fakeSetup({ readRefusal: refusal(404, 'NOT_FOUND', 'listCompanies') }).client,
    });
    await screen.findByRole('heading', { name: 'Page not found' });

    await userEvent.click(screen.getByRole('button', { name: 'Switch language to العربية' }));

    await waitFor(() => {
      expect(document.title).toContain('الصفحة غير موجودة');
    });
  });
});
