import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { testUser, TEST_ORGANISATION_ID } from '../../test/fake-api';
import {
  fakeSetup,
  GUEST,
  HOST_ADMINISTRATOR,
  member,
  type FakeSetup,
} from '../../test/fake-setup';
import { renderApp } from '../../test/render-app';

const OWN = `/set-up/companies/${TEST_ORGANISATION_ID}`;
const colleague = member({
  membershipId: '0190c7a1-0000-7000-8000-0000000000e1',
  userId: '0190c7a1-0000-7000-8000-0000000000e2',
  displayName: 'Huda Karim',
  companyRoles: ['timekeeper_hr'],
  rowVersion: 4,
});

async function open(server: FakeSetup = {}, path = OWN, user = HOST_ADMINISTRATOR) {
  const fake = fakeSetup({ members: [colleague], ...server });
  await renderApp({ path, user, apiClient: fake.client });
  await screen.findByRole('cell', { name: 'Huda Karim' });
  return fake;
}
const button = () => screen.queryByRole('button', { name: 'Company roles of Huda Karim' });
const ask = async () => {
  await userEvent.click(button() as HTMLElement);
  return screen.getByRole('dialog');
};
const box = (dialog: HTMLElement, name: string) => within(dialog).findByRole('checkbox', { name });

describe('the company roles of a colleague', () => {
  it('gives one and takes one, each change on the version the last one left', async () => {
    const server = await open();
    const dialog = await ask();
    expect(await box(dialog, 'Timekeeper')).toBeChecked();

    await userEvent.click(await box(dialog, 'HR officer'));
    await userEvent.click(await box(dialog, 'Timekeeper'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await expect.poll(() => screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(server.sent('appointCompanyRole')).toMatchObject([
      { body: { roleKey: 'hr_officer' }, ifMatch: 4 },
    ]);
    expect(server.sent('appointCompanyRole')[0]?.idempotencyKey).toBeTruthy();
    expect(server.sent('removeCompanyRole')).toMatchObject([
      { params: { roleKey: 'timekeeper_hr' }, ifMatch: 5 },
    ]);
  });

  it('says that a seat of the same name is not the role', async () => {
    await open();

    expect(screen.getByText(/seat on a project with the same name does not/)).toBeVisible();
    await ask();
    expect(await seriousViolations(document.body)).toEqual([]);
  });

  it('offers only what the server allows, and still takes away what is held', async () => {
    const server = await open({ givable: [] });
    const dialog = await ask();

    expect(await box(dialog, 'Timekeeper')).toBeChecked();
    expect(within(dialog).queryByRole('checkbox', { name: 'HR officer' })).not.toBeInTheDocument();
    await userEvent.click(await box(dialog, 'Timekeeper'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(server.sent('removeCompanyRole')).toHaveLength(1);
  });

  it('says that no role works here when there is none to give or take', async () => {
    await open({ givable: [], members: [{ ...colleague, companyRoles: [] }] });
    const dialog = await ask();

    expect(await within(dialog).findByText(/No staff role works/)).toBeVisible();
  });

  it('keeps the dialog open with the reason when the server refuses', async () => {
    await open({ refusal: new Error('Refused.') });
    const dialog = await ask();
    await userEvent.click(await box(dialog, 'HR officer'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByRole('alert')).toBeVisible();
  });

  it.each([
    [
      'oneself',
      { members: [{ ...colleague, userId: testUser().userId }] },
      OWN,
      HOST_ADMINISTRATOR,
    ],
    ["another company's person", {}, `/set-up/companies/${GUEST.id}`, HOST_ADMINISTRATOR],
    [
      'anybody, without the right to give roles',
      {},
      OWN,
      testUser({ companyPermissions: ['organisation:view', 'user:view'] }),
    ],
  ])('is not offered for %s', async (_case, server, path, user) => {
    await open(server, path, user);

    expect(screen.queryByRole('button', { name: /Company roles of/ })).not.toBeInTheDocument();
  });
});
