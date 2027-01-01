import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  fakeSetup,
  HOST_ADMINISTRATOR,
  member,
  participation,
  PROJECT_RECORD,
  seat,
} from '../../test/fake-setup';
import { seriousViolations } from '../../test/axe';
import { renderApp } from '../../test/render-app';

const PAGE = `/set-up/projects/${PROJECT_RECORD.id}/companies/${participation().participantId}`;
const open = (server: ReturnType<typeof fakeSetup>, language?: 'ar') =>
  renderApp({
    path: PAGE,
    user: HOST_ADMINISTRATOR,
    apiClient: server.client,
    ...(language ? { language } : {}),
  });
const active = participation({ status: 'active', waitingFor: null });
const engineer = { roleKey: 'site_engineer', needsDisciplines: true, needsLocations: true };

describe('the people of a company on a project', () => {
  it('adds a person with the roles the server offers, for all only when told so', async () => {
    const server = fakeSetup({
      participations: [active],
      members: [member()],
      assignable: [engineer],
    });
    await open(server);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a person' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(/Person/), member().userId);
    expect(await within(dialog).findByText(/can be limited/)).toBeVisible();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Site engineer *' }));
    // Nothing is chosen for them: saving now sends nothing.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(server.sent('seatPerson')).toEqual([]);
    await userEvent.click(within(dialog).getByRole('radio', { name: 'All disciplines' }));
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'All places' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(server.sent('seatPerson')).toMatchObject([
      {
        body: {
          userId: member().userId,
          roles: [
            {
              roleKey: 'site_engineer',
              abacConditions: { disciplines: 'all', locations: 'all' },
            },
          ],
        },
      },
    ]);
  });

  it('gives a limited role for the disciplines and places chosen', async () => {
    const server = fakeSetup({
      participations: [active],
      members: [member()],
      assignable: [engineer],
    });
    await open(server);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a person' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(/Person/), member().userId);
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Site engineer *' }));
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Only these disciplines' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(server.sent('seatPerson')).toEqual([]);

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Electrical' }));
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Only these places' }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /B1/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(server.sent('seatPerson')).toMatchObject([
      {
        body: {
          roles: [
            {
              abacConditions: {
                disciplines: ['ELECTRICAL', 'EL', 'ELE'],
                locations: ['0190c7a1-0000-7000-8000-000000000a01'],
              },
            },
          ],
        },
      },
    ]);
  });

  it('offers on a seat only what the server says', async () => {
    await open(
      fakeSetup({
        participations: [active],
        seats: [seat({ mayGiveRole: false, removableRoles: [], mayUnseat: false })],
      }),
    );
    expect(await screen.findByText('Site engineer')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Remove|Give a role|Take off/ }),
    ).not.toBeInTheDocument();
  });

  it('says what a removal takes before it is made', async () => {
    const server = fakeSetup({ participations: [active], seats: [seat()] });
    await open(server);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Site engineer' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove the role of Amal Haddad?' });
    expect(server.sent('removeProjectRole')).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

    expect(server.sent('removeProjectRole')).toMatchObject([
      { params: { roleKey: 'site_engineer', projectMemberId: seat().projectMemberId } },
    ]);
    expect(await seriousViolations()).toEqual([]);
  });

  it('keeps Cancel still while a person is being seated', async () => {
    await open(
      fakeSetup({
        participations: [active],
        members: [member()],
        assignable: [engineer],
        holds: 'seatPerson',
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Add a person' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(/Person/), member().userId);
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Site engineer *' }));
    await userEvent.click(within(dialog).getByRole('radio', { name: 'All disciplines' }));
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'All places' }));

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('keeps Cancel still while a removal is under way', async () => {
    await open(
      fakeSetup({ participations: [active], seats: [seat()], holds: 'removeProjectRole' }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Site engineer' }));
    const dialog = screen.getByRole('dialog');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('names the roles in Arabic', async () => {
    await open(fakeSetup({ participations: [active], seats: [seat()] }), 'ar');
    expect(await screen.findByText('مهندس الموقع')).toBeInTheDocument();
  });
});
