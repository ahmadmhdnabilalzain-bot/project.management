import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_ORGANISATION_ID } from '../../test/fake-api';
import { company, fakeSetup, GUEST_ID, HOST_ADMINISTRATOR, member } from '../../test/fake-setup';
import { renderApp } from '../../test/render-app';

const OWN = `/set-up/companies/${TEST_ORGANISATION_ID}`;
const open = (server: ReturnType<typeof fakeSetup>, path = OWN, language?: 'ar') =>
  renderApp({
    path,
    user: HOST_ADMINISTRATOR,
    apiClient: server.client,
    ...(language ? { language } : {}),
  });

const opened = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Roles of Amal Haddad' }));
  return screen.getByRole('dialog');
};

describe("the roles of a person in the administrator's own company", () => {
  it('offers the roles that work in a company of that kind, and gives one', async () => {
    const server = fakeSetup({ members: [member({ rowVersion: 4 })] });
    await open(server);
    const dialog = await opened();
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual(['Finance (developer)Give', 'Tax officerGive']);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Give: Tax officer' }));

    expect(server.sent('appointCompanyRole')).toMatchObject([
      {
        params: { organisationId: TEST_ORGANISATION_ID, membershipId: member().membershipId },
        body: { roleKey: 'tax_officer' },
        ifMatch: 4,
      },
    ]);
  });

  it('takes a held role away, one the company can no longer give included', async () => {
    const server = fakeSetup({ members: [member({ companyRoles: ['hr_officer'] })] });
    await open(server);
    const dialog = await opened();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Take away: HR officer' }));

    expect(server.sent('removeCompanyRole')).toMatchObject([
      { params: { roleKey: 'hr_officer' }, ifMatch: member().rowVersion },
    ]);
  });

  it('says why when the server refuses', async () => {
    const server = fakeSetup({
      members: [member()],
      refusal: refusal(403, 'FORBIDDEN', 'appointCompanyRole'),
    });
    await open(server);
    const dialog = await opened();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Give: Tax officer' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('permission');
  });

  it("offers nothing on another company's page", async () => {
    await open(fakeSetup({ members: [member()] }), `/set-up/companies/${GUEST_ID}`);
    await screen.findByText('Amal Haddad');
    expect(screen.queryByRole('button', { name: /^Roles of/ })).not.toBeInTheDocument();
  });

  it('offers nothing where no role works, as for a testing laboratory', async () => {
    const own = company({ partyTypes: ['testing_lab'] });
    await open(fakeSetup({ companies: [own], members: [member()] }));
    await screen.findByText('Amal Haddad');
    expect(screen.queryByRole('button', { name: /^Roles of/ })).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    await open(fakeSetup({ members: [member()] }));
    await opened();
    expect(await seriousViolations()).toEqual([]);
  });
});
