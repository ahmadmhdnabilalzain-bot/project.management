import { act, screen, waitFor, within } from '@testing-library/react';
import type { Participation } from '@pm/contracts';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { refusal, TEST_ORGANISATION_ID, testUser } from '../../test/fake-api';
import {
  company,
  fakeSetup,
  GUEST_ID,
  HOST_ADMINISTRATOR,
  participation,
  PROJECT_RECORD,
} from '../../test/fake-setup';
import { seriousViolations } from '../../test/axe';
import { renderApp } from '../../test/render-app';

const open = (path: string, server = fakeSetup(), user = HOST_ADMINISTRATOR) =>
  renderApp({ path, user, apiClient: server.client });
const projectPage = `/set-up/projects/${PROJECT_RECORD.id}`;

describe('projects', () => {
  it('creates one, with a code in capitals', async () => {
    const server = fakeSetup();
    await open('/set-up/projects', server);
    expect(await screen.findByRole('link', { name: 'Creek Tower' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create a project' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Project name/), 'Marina');
    await userEvent.type(within(dialog).getByLabelText(/Project code/), 'x');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(server.sent('createProject')).toEqual([]);

    await userEvent.type(within(dialog).getByLabelText(/Project code/), '1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(server.sent('createProject')).toMatchObject([
      { body: { name: 'Marina', code: 'X1', hostPartyType: 'developer' } },
    ]);
  });

  it('appoints nobody before it knows which parts are held', async () => {
    const server = fakeSetup({ holds: 'listProjectParticipants' });
    await open(projectPage, server);
    const appoint = await screen.findByRole('button', { name: 'Appoint a company' });
    // The companies have arrived: only the appointments are still unknown.
    await waitFor(() => {
      expect(server.sent('listCompanies')).not.toEqual([]);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(appoint).toBeDisabled();
  });

  it.each([
    ['createProject', '/set-up/projects', 'Create a project'],
    ['appointCompany', projectPage, 'Appoint a company'],
  ])('keeps Cancel still while %s is on its way', async (holds, path, opener) => {
    await open(path, fakeSetup({ holds }));
    await userEvent.click(await screen.findByRole('button', { name: opener }));
    const dialog = screen.getByRole('dialog');
    if (holds === 'createProject') {
      await userEvent.type(within(dialog).getByLabelText(/Project name/), 'Marina');
      await userEvent.type(within(dialog).getByLabelText(/Project code/), 'X1');
    } else {
      await userEvent.selectOptions(within(dialog).getByLabelText(/^Company/), GUEST_ID);
    }

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('appoints a company as what it is', async () => {
    const server = fakeSetup();
    await open(projectPage, server);
    await userEvent.click(await screen.findByRole('button', { name: 'Appoint a company' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Company/), GUEST_ID);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(server.sent('appointCompany')).toMatchObject([
      {
        params: { projectId: PROJECT_RECORD.id },
        body: { organisationId: GUEST_ID, partyType: 'main_contractor' },
      },
    ]);
  });

  it('offers no part that the company already holds', async () => {
    await open(
      projectPage,
      fakeSetup({
        companies: [
          company(),
          company({
            id: GUEST_ID,
            legalNameEn: 'Gulf Build',
            isHost: false,
            partyTypes: ['main_contractor', 'enabling_contractor'],
          }),
        ],
        participations: [participation()],
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Appoint a company' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Company/), GUEST_ID);

    const part = within(dialog).getByLabelText(/part on the project/);
    expect(within(part).queryByRole('option', { name: 'Main contractor' })).toBeNull();
    expect(part).toHaveValue('enabling_contractor');
  });

  it('says so when the company holds every part it has', async () => {
    const server = fakeSetup({ participations: [participation()] });
    await open(projectPage, server);
    await userEvent.click(await screen.findByRole('button', { name: 'Appoint a company' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Company/), GUEST_ID);

    expect(within(dialog).getByText(/already holds every part/)).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(server.sent('appointCompany')).toEqual([]);
  });

  it('offers a part again once the appointment was removed', async () => {
    await open(
      projectPage,
      fakeSetup({ participations: [participation({ status: 'removed', waitingFor: null })] }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Appoint a company' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Company/), GUEST_ID);

    expect(within(dialog).getByLabelText(/part on the project/)).toHaveValue('main_contractor');
  });

  it.each([
    ['the list', projectPage, 'link'],
    ["one company's page", `${projectPage}/companies/${participation().participantId}`, 'heading'],
  ] as const)('names a company in Arabic on %s', async (_, path, role) => {
    const server = fakeSetup({ participations: [participation()] });
    await renderApp({
      path,
      user: HOST_ADMINISTRATOR,
      apiClient: server.client,
      language: 'ar',
    });
    expect(await screen.findByRole(role, { name: 'الخليج للبناء' })).toBeInTheDocument();
  });

  it('activates a company only when it is ready', async () => {
    const server = fakeSetup({
      participations: [
        participation(),
        participation({
          participantId: '0190c7a1-0000-7000-8000-0000000000e3',
          organisationName: 'Delta Works',
          waitingFor: 'acceptance',
        }),
      ],
    });
    await open(projectPage, server);
    expect(await screen.findByText('Waiting for their administrator to sign in')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Activate' }));

    expect(server.sent('activateParticipant')).toMatchObject([
      { params: { participantId: participation().participantId } },
    ]);
  });

  it('offers a company administrator nothing to change', async () => {
    await open(
      projectPage,
      fakeSetup({ participations: [participation()] }),
      testUser({ companyPermissions: ['organisation:view', 'participant:view'] }),
    );
    expect(await screen.findByText('Gulf Build', { selector: 'bdi' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Appoint|Activate/ })).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('a projects page the server refuses', () => {
  it.each([
    ['the list', '/set-up/projects'],
    ['a project', projectPage],
    ['a participant', `${projectPage}/companies/0190c7a1-0000-7000-8000-00000000dead`],
  ])('is_not_found_on_%s', async (_page, path) => {
    const failure = refusal(404, 'NOT_FOUND', 'listProjects');
    await open(path, fakeSetup({ readRefusal: failure }));

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('the tab of a refused page', () => {
  it.each([
    ['the list', '/set-up/projects'],
    ['a project', projectPage],
  ])('stays_not_found_on_%s_after_the_language_changes', async (_page, path) => {
    await renderApp({
      path,
      user: HOST_ADMINISTRATOR,
      apiClient: fakeSetup({ readRefusal: refusal(404, 'NOT_FOUND', 'listProjects') }).client,
    });
    await screen.findByRole('heading', { name: 'Page not found' });

    await userEvent.click(screen.getByRole('button', { name: 'Switch language to العربية' }));

    await waitFor(() => {
      expect(document.title).toContain('الصفحة غير موجودة');
    });
  });
});

describe('suspending a company and taking it back', () => {
  const suspended = participation({
    status: 'suspended',
    waitingFor: null,
    statusReason: 'Insurance lapsed',
  });
  const active = participation({ status: 'active', waitingFor: null });

  it.each([
    ['Suspend', active, 'suspendParticipant'],
    ['Reinstate', suspended, 'reinstateParticipant'],
  ])('%s asks for a reason and sends it', async (verb, row, operation) => {
    const server = fakeSetup({ participations: [row] });
    await open(projectPage, server);

    await userEvent.click(await screen.findByRole('button', { name: `${verb} Gulf Build` }));
    const dialog = screen.getByRole('dialog', { name: `${verb} Gulf Build` });
    await userEvent.click(within(dialog).getByRole('button', { name: verb }));
    expect(within(dialog).getByText('Write the reason.')).toBeVisible();
    expect(server.sent(operation)).toEqual([]);

    await userEvent.type(within(dialog).getByLabelText(/Reason/), '  Policy checked ');
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: verb }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(server.sent(operation)).toMatchObject([
      {
        params: { projectId: PROJECT_RECORD.id, participantId: row.participantId },
        body: { reason: 'Policy checked' },
      },
    ]);
  });

  it('shows why a company is suspended, and says when the change is refused', async () => {
    const server = fakeSetup({
      participations: [suspended],
      refusal: refusal(409, 'LAST_CLIENT_COMPANY', 'reinstateParticipant'),
    });
    await open(projectPage, server);
    expect(await screen.findByText('Insurance lapsed')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Reinstate Gulf Build' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'x');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reinstate' }));

    expect(await within(dialog).findByText(/only active client company/)).toBeVisible();
  });

  it('never offers it for any part of the host company', async () => {
    const part = (changes: Partial<Participation>) =>
      participation({
        organisationId: TEST_ORGANISATION_ID,
        organisationName: 'Host Developments',
        status: 'active',
        waitingFor: null,
        ...changes,
      });
    const parts = [
      part({ participantId: '0190c7a1-0000-7000-8000-0000000000e4', isHost: true }),
      part({ participantId: '0190c7a1-0000-7000-8000-0000000000e3', partyType: 'pmc' }),
    ];
    await open(projectPage, fakeSetup({ participations: [active, ...parts] }));

    expect(await screen.findByRole('button', { name: 'Suspend Gulf Build' })).toBeVisible();
    expect(screen.getAllByRole('cell', { name: 'Host Developments' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Suspend Host Developments' })).toBeNull();
  });

  it('offers no change to whoever may only read', async () => {
    const reader = testUser({ companyPermissions: ['organisation:view', 'participant:view'] });
    await open(projectPage, fakeSetup({ participations: [active] }), reader);
    expect(await screen.findByText('Gulf Build')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Suspend/ })).toBeNull();
  });
});
