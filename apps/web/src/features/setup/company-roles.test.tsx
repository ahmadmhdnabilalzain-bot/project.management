import type { Member } from '@pm/contracts';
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
const ask = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Company roles of Huda Karim' }));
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
    expect(await seriousViolations()).toEqual([]);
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

  it('takes back no role that somebody else gave while the dialog was open', async () => {
    const plain = { ...colleague, companyRoles: [] };
    const members: Member[] = [plain];
    let isRefused = false;
    const server = await open({
      members,
      failing: (called) => {
        if (called !== 'appointCompanyRole' || isRefused) return undefined;
        isRefused = true;
        members[0] = { ...plain, companyRoles: ['timekeeper_hr'], rowVersion: 5 };
        return new Error('The member changed.');
      },
    });
    const dialog = await ask();
    await userEvent.click(await box(dialog, 'HR officer'));
    const save = within(dialog).getByRole('button', { name: 'Save' });
    await userEvent.click(save);
    await expect.poll(() => within(dialog).getByLabelText('Timekeeper')).toBeChecked();

    await userEvent.click(save);

    await expect.poll(() => screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(server.sent('removeCompanyRole')).toEqual([]);
    expect(server.sent('appointCompanyRole').at(-1)).toMatchObject({
      body: { roleKey: 'hr_officer' },
      ifMatch: 5,
    });
  });

  it('may be given in advance to a person who has not signed in yet', async () => {
    const server = await open({ members: [{ ...colleague, companyRoles: [], signedIn: false }] });
    const dialog = await ask();
    await userEvent.click(await box(dialog, 'HR officer'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await expect.poll(() => screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(server.sent('appointCompanyRole')).toHaveLength(1);
  });

  it('sends two roles given at once under two keys', async () => {
    const server = await open({ members: [{ ...colleague, companyRoles: [] }] });
    const dialog = await ask();
    await userEvent.click(await box(dialog, 'HR officer'));
    await userEvent.click(await box(dialog, 'Timekeeper'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await expect.poll(() => screen.queryByRole('dialog')).not.toBeInTheDocument();
    const keys = server.sent('appointCompanyRole').map((sent) => sent.idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it('asks for nothing when a box is put back', async () => {
    const server = await open();
    const dialog = await ask();
    await userEvent.click(await box(dialog, 'HR officer'));
    await userEvent.click(await box(dialog, 'HR officer'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await expect.poll(() => screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(server.sent('appointCompanyRole')).toEqual([]);
    expect(server.sent('removeCompanyRole')).toEqual([]);
  });

  it('reads the people again after a change', async () => {
    const server = await open();
    const reads = () => server.sent('listMembersOfCompany').length;
    const before = reads();
    const dialog = await ask();
    await userEvent.click(await box(dialog, 'HR officer'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await expect.poll(reads).toBeGreaterThan(before);
  });

  it('is not offered for a person who is no longer active', async () => {
    await open({ members: [{ ...colleague, status: 'inactive' }] });

    expect(screen.queryByRole('button', { name: /Company roles of/ })).not.toBeInTheDocument();
  });

  it.each([
    [
      'oneself',
      { members: [{ ...colleague, userId: HOST_ADMINISTRATOR.userId ?? '' }] },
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
