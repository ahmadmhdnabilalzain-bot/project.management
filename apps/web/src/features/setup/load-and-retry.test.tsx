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
  type FakeSetup,
} from '../../test/fake-setup';
import { renderApp } from '../../test/render-app';

const PROJECT = `/set-up/projects/${PROJECT_RECORD.id}`;
const PEOPLE = `${PROJECT}/companies/${participation().participantId}`;
const active = participation({ status: 'active', waitingFor: null });

const open = async (path: string, server: FakeSetup) => {
  const fake = fakeSetup({ participations: [active], ...server });
  await renderApp({ path, user: HOST_ADMINISTRATOR, apiClient: fake.client });
  return fake;
};

/** Fails the named read until the person asks again. */
function failingOnce(operationId: string) {
  let isFailing = true;
  return {
    failing: (called: string) =>
      called === operationId && isFailing ? new Error('The server did not answer.') : undefined,
    recover: () => {
      isFailing = false;
    },
  };
}

describe('a list that a button waits for fails to load', () => {
  it.each([
    ['the projects page', '/set-up/projects', 'listCompanies', 'Create a project'],
    ['a project page', PROJECT, 'listCompanies', 'Appoint a company'],
    ['the people page, without members', PEOPLE, 'listMembersOfCompany', 'Add a person'],
    ['the people page, without seats', PEOPLE, 'listProjectSeats', 'Add a person'],
  ])('is_said_and_can_be_asked_again_on_%s', async (_page, path, operation, button) => {
    const { failing, recover } = failingOnce(operation);
    await open(path, { failing, members: [member()] });

    const again = await screen.findByRole('button', { name: 'Try again' }, { timeout: 5000 });
    expect(screen.getByRole('button', { name: button })).toBeDisabled();
    recover();
    await userEvent.click(again);

    await expect
      .poll(() => screen.getByRole('button', { name: button }).hasAttribute('disabled'))
      .toBe(false);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});

describe('giving two roles when the second fails', () => {
  it('asks_again_only_for_the_role_still_missing_under_a_new_key', async () => {
    let assignments = 0;
    const assignable = [
      { roleKey: 'site_engineer', needsDisciplines: false, needsLocations: false },
      { roleKey: 'project_manager', needsDisciplines: false, needsLocations: false },
    ];
    const server = await open(PEOPLE, {
      members: [member()],
      seats: [seat({ roles: [] })],
      assignable,
      failing: (called) => {
        if (called !== 'assignProjectRole' || ++assignments !== 2) return undefined;
        // As the server: the role the person now holds is no longer offered.
        assignable.shift();
        return new Error('Lost.');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Give a role' }));
    const dialog = screen.getByRole('dialog');
    for (const box of await within(dialog).findAllByRole('checkbox')) await userEvent.click(box);
    const save = within(dialog).getByRole('button', { name: 'Save' });
    await userEvent.click(save);
    await within(dialog).findByRole('alert');
    await expect.poll(() => within(dialog).getAllByRole('checkbox')).toHaveLength(1);
    await userEvent.click(save);
    await expect.poll(() => screen.queryByRole('dialog')).not.toBeInTheDocument();

    const sent = server.sent('assignProjectRole');
    expect(sent.map((options) => options.body)).toMatchObject([
      { roleKey: 'site_engineer' },
      { roleKey: 'project_manager' },
      { roleKey: 'project_manager' },
    ]);
    expect(new Set(sent.map((options) => options.idempotencyKey)).size).toBe(3);
  });
});
