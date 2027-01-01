import {
  createEmergencyEntryRoute,
  type EmergencyEntryView,
  type EmergencyPlanView,
  getEmergencyPlanRoute,
  reorderEmergencyEntriesRoute,
  retireEmergencyEntryRoute,
  type RouteContract,
  setUpEmergencyPlanRoute,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-ids';
import { renderApp } from '../../test/render-app';

const path = `/projects/${TEST_PROJECT.projectId}/emergency`;
const id = (n: number) => `0190c7a1-0000-7000-8000-0000000e${String(n).padStart(4, '0')}`;

const entry = (n: number, more: Partial<EmergencyEntryView> = {}): EmergencyEntryView => ({
  id: id(n),
  emergencyKind: 'fire',
  entryKind: 'named_contact',
  status: 'active',
  labelEn: `Warden ${String(n)}`,
  labelAr: `مسؤول ${String(n)}`,
  instructionEn: null,
  instructionAr: null,
  showNameOnKiosk: false,
  positionId: null,
  participantId: id(50),
  externalId: null,
  name: 'Sami Invented',
  phone: `+97140000${String(n).padStart(3, '0')}`,
  phoneBasis: 'site_issued',
  verification: 'tenant_entered',
  vacant: false,
  recheck: false,
  rowVersion: 1,
  ...more,
});

const tree = (mayEdit: boolean, plan = true): EmergencyPlanView => ({
  plan: plan
    ? {
        status: 'draft',
        confirmedAt: null,
        nextReviewOn: null,
        overdue: false,
        changedSinceConfirmation: false,
        siteAddressEn: 'Plot 12',
        siteAddressAr: null,
        siteGateNote: 'Gate 2',
        rowVersion: 3,
      }
    : null,
  entries: plan
    ? [entry(1), entry(2, { vacant: true, name: null, verification: 'unverified' })]
    : [],
  externals: [],
  mayEdit,
  choices: {
    seats: [],
    companies: mayEdit ? [{ participantId: id(50), nameEn: 'Ironbark', nameAr: null }] : [],
  },
});

function server(view: EmergencyPlanView) {
  const call = vi.fn((route: RouteContract, _options: CallOptions = {}): Promise<unknown> => {
    const known = route.operationId === getEmergencyPlanRoute.operationId;
    return Promise.resolve({ status: 200, data: known ? view : tree(view.mayEdit) });
  });
  return call;
}

const sent = (call: ReturnType<typeof server>, route: RouteContract) =>
  call.mock.calls.filter(([one]) => one.operationId === route.operationId).map(([, o]) => o);

async function open(view: EmergencyPlanView) {
  const call = server(view);
  const file = () => Promise.reject(new Error('This page downloads nothing.'));
  const app = await renderApp({
    path,
    permissions: ['emergency_plan:view'],
    apiClient: { call: call as never, file },
  });
  await screen.findByRole('heading', { level: 1, name: 'Emergency contacts' });
  return { call, ...app };
}

describe('the emergency contacts page', () => {
  it('gives every reader the numbers to dial, in call order, with what to doubt', async () => {
    await open(tree(false));

    const fire = await screen.findByRole('list', { name: 'Fire' });
    const lines = within(fire).getAllByRole('listitem');
    expect(lines).toHaveLength(2);
    expect(within(fire).getByRole('link', { name: '+97140000001' })).toHaveAttribute(
      'href',
      'tel:+97140000001',
    );
    expect(lines[1]).toHaveTextContent('Seat empty: call the next');
    expect(lines[1]).toHaveTextContent('Not checked');
    expect(screen.getByRole('status')).toHaveTextContent('Not confirmed yet');
    expect(screen.queryByRole('button', { name: /Add a number|Confirm|Edit|Remove/ })).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it('prints a draft poster in both languages', async () => {
    const { container } = await open(tree(false));

    await screen.findByRole('list', { name: 'Fire' });
    const poster = container.querySelector('.print-sheet');
    expect(poster).toHaveTextContent('DRAFT / مسودة');
    expect(poster).toHaveTextContent('حريق');
    expect(poster).toHaveTextContent('+97140000002');
  });

  it('prints what to do and when the plan was confirmed, and no name twice', async () => {
    const view = tree(false);
    const { container } = await open({
      ...view,
      plan: view.plan && {
        ...view.plan,
        status: 'confirmed',
        confirmedAt: '2027-01-01T21:00:00.000Z',
      },
      entries: [
        entry(1, {
          labelEn: 'Ambulance',
          name: 'Ambulance',
          instructionEn: 'Do not move the casualty',
          instructionAr: 'لا تحرك المصاب',
        }),
      ],
    });

    await screen.findByRole('list', { name: 'Fire' });
    const poster = container.querySelector('.print-sheet');
    expect(poster).toHaveTextContent('Do not move the casualty');
    expect(poster).toHaveTextContent('لا تحرك المصاب');
    // 21:00 UTC is already the next day on the site.
    expect(poster).toHaveTextContent(/Confirmed.*2.Jan.2027/);
    expect(poster?.textContent.match(/Ambulance/g)).toHaveLength(1);
    expect(poster).not.toHaveTextContent('DRAFT');
  });

  it('offers to set the plan up only to somebody who may', async () => {
    const reader = await open(tree(false, false));
    await screen.findByText('No emergency plan yet');
    expect(screen.queryByRole('button', { name: 'Set up the plan' })).toBeNull();
    reader.unmount();

    const { call } = await open(tree(true, false));
    await userEvent.click(await screen.findByRole('button', { name: 'Set up the plan' }));
    await waitFor(() => {
      expect(sent(call, setUpEmergencyPlanRoute)).toHaveLength(1);
    });
  });

  it('adds a number with the spaces taken out of it', async () => {
    const { call } = await open(tree(true));
    await userEvent.click(await screen.findByRole('button', { name: /Add a number.*Fire/ }));
    const dialog = screen.getByRole('dialog', { name: 'Add a number: Fire' });

    await userEvent.type(within(dialog).getByLabelText(/Name of the line, in English/), 'Warden');
    await userEvent.selectOptions(within(dialog).getByLabelText(/Who it calls/), 'named_contact');
    await userEvent.selectOptions(within(dialog).getByLabelText(/Company/), id(50));
    await userEvent.type(within(dialog).getByLabelText(/Person/), 'Rana Invented');
    await userEvent.type(within(dialog).getByLabelText(/Phone number/), '+971 4 111-2222');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(call, createEmergencyEntryRoute)[0]?.body).toEqual({
        emergencyKind: 'fire',
        labelEn: 'Warden',
        labelAr: null,
        instructionEn: null,
        instructionAr: null,
        showNameOnKiosk: false,
        target: {
          entryKind: 'named_contact',
          participantId: id(50),
          contactName: 'Rana Invented',
          phone: '+97141112222',
          phoneBasis: 'site_issued',
        },
      });
    });
  });

  it('moves a line up by sending the whole list in its new order', async () => {
    const { call } = await open(tree(true));

    await userEvent.click(await screen.findByRole('button', { name: /^Up.*2/ }));

    await waitFor(() => {
      expect(sent(call, reorderEmergencyEntriesRoute)[0]?.body).toEqual({
        emergencyKind: 'fire',
        entryIds: [id(2), id(1)],
      });
    });
  });

  it('takes a line off only with a reason', async () => {
    const { call } = await open(tree(true));
    await userEvent.click(await screen.findByRole('button', { name: /^Remove.*1/ }));
    const dialog = screen.getByRole('dialog', { name: 'Remove from the plan' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(sent(call, retireEmergencyEntryRoute)).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Left the site');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(sent(call, retireEmergencyEntryRoute)[0]?.body).toEqual({ reason: 'Left the site' });
    });
  });
});
