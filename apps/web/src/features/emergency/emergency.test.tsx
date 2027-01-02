import {
  createEmergencyEntryRoute,
  type EmergencyEntryView,
  type EmergencyPlanView,
  getEmergencyPlanRoute,
  getEmergencyPosterRoute,
  confirmEmergencyPlanRoute,
  type EmergencyExternalView,
  reorderEmergencyEntriesRoute,
  retireEmergencyEntryRoute,
  type RouteContract,
  setUpEmergencyPlanRoute,
  updateEmergencyEntryRoute,
  updateEmergencyExternalRoute,
  updateEmergencyPlanRoute,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CallOptions } from '../../api/client';
import { ApiError } from '../../api/errors';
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

const hospital: EmergencyExternalView = {
  id: id(70),
  serviceKind: 'hospital',
  labelEn: 'Harbour hospital',
  labelAr: 'مستشفى الميناء',
  publicNumberCode: null,
  phone: '+97140000999',
  addressEn: 'Invented Street 12',
  addressAr: 'شارع مخترع ١٢',
  sourceUrl: 'https://example.invalid/hospital',
  sourceCheckedOn: '2026-12-01',
  verification: 'verified',
  recheck: false,
  rowVersion: 1,
};

describe('the poster', () => {
  it('names a person only where the line says so, and always the line itself', async () => {
    const view = tree(false);
    const { container } = await open({
      ...view,
      entries: [
        entry(1, { name: 'Hidden Person' }),
        entry(2, { name: 'Shown Person', showNameOnKiosk: true }),
      ],
    });

    await screen.findByRole('list', { name: 'Fire' });
    const poster = container.querySelector('.print-sheet');
    expect(poster).not.toHaveTextContent('Hidden Person');
    expect(poster).toHaveTextContent('Shown Person');
    expect(poster).toHaveTextContent('Warden 1');
    expect(poster).toHaveTextContent('مسؤول 1');
  });

  it('prints a service in both languages with its address, and repeats its heading', async () => {
    const view = tree(false);
    const { container } = await open({
      ...view,
      externals: [hospital],
      entries: [
        entry(1, {
          entryKind: 'external',
          externalId: hospital.id,
          labelEn: 'Nearest hospital',
          labelAr: null,
          name: null,
          verification: 'verified',
        }),
      ],
    });

    await screen.findByRole('list', { name: 'Fire' });
    const poster = container.querySelector('.print-sheet');
    for (const words of [
      'Harbour hospital',
      'مستشفى الميناء',
      'Invented Street 12',
      'شارع مخترع ١٢',
    ]) {
      expect(poster).toHaveTextContent(words);
    }
    expect(poster).not.toHaveTextContent('Not checked');
    // A browser repeats a header group on every page.
    const header = poster?.querySelector('thead');
    expect(header).toHaveTextContent('Emergency contacts');
    expect(header).toHaveTextContent('DRAFT');
    expect(header).toHaveTextContent('Plot 12');
  });

  it('marks a number somebody typed in as not checked', async () => {
    const view = tree(false);
    const { container } = await open({ ...view, entries: [entry(1)] });

    const fire = await screen.findByRole('list', { name: 'Fire' });
    expect(fire).toHaveTextContent('Not checked');
    expect(container.querySelector('.print-sheet')).toHaveTextContent('Not checked');
  });
});

describe('changing the tree', () => {
  it('turns the name switch on for one line, and it is off until somebody does', async () => {
    const { call } = await open(tree(true));
    await userEvent.click(await screen.findByRole('button', { name: /^Edit.*1/ }));
    const dialog = screen.getByRole('dialog', { name: 'Change a number: Fire' });
    const box = within(dialog).getByRole('checkbox', { name: /name on the poster/ });
    expect(box).not.toBeChecked();

    await userEvent.click(box);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(call, updateEmergencyEntryRoute)[0]?.body).toMatchObject({
        showNameOnKiosk: true,
      });
    });
  });

  it('takes the check and its day off a number that was changed', async () => {
    const { call } = await open({ ...tree(true), externals: [hospital] });
    await userEvent.click(await screen.findByRole('button', { name: /^Edit.*Harbour/ }));
    const dialog = screen.getByRole('dialog', { name: 'Change a service' });
    const phone = within(dialog).getByLabelText(/Phone number/);

    await userEvent.type(phone, '1');
    expect(within(dialog).getByLabelText(/How sure/)).toHaveValue('unverified');
    expect(within(dialog).getByLabelText(/Source read on/)).toHaveValue('');
    await userEvent.type(phone, '{Backspace}');
    expect(within(dialog).getByLabelText(/How sure/)).toHaveValue('verified');
    await userEvent.type(phone, '2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(call, updateEmergencyExternalRoute)[0]?.body).toMatchObject({
        phone: '+971400009992',
        verification: 'unverified',
        sourceCheckedOn: null,
      });
    });
  });

  it('asks again under a new key once the tree has changed', async () => {
    let version = 3;
    const view = () => {
      const now = tree(true);
      return { ...now, plan: now.plan && { ...now.plan, rowVersion: version } };
    };
    const call = vi.fn((route: RouteContract, _options: CallOptions = {}): Promise<unknown> => {
      const answer = { status: 200, data: view() };
      // The first confirmation reaches the server and its answer is lost; then a colleague writes.
      if (route.operationId !== confirmEmergencyPlanRoute.operationId) {
        return Promise.resolve(answer);
      }
      if (version > 3) return Promise.resolve(answer);
      version += 1;
      return Promise.reject(new Error('The answer was lost.'));
    });
    await renderApp({
      path,
      permissions: ['emergency_plan:view'],
      apiClient: { call: call as never, file: () => Promise.reject(new Error('No files.')) },
    });

    const confirm = await screen.findByRole('button', { name: 'Confirm the plan' });
    await userEvent.click(confirm);
    await waitFor(() => {
      expect(sent(call, getEmergencyPlanRoute).length).toBeGreaterThan(1);
    });
    await waitFor(() => {
      expect(confirm).toBeEnabled();
    });
    await userEvent.click(confirm);

    await waitFor(() => {
      expect(sent(call, confirmEmergencyPlanRoute)).toHaveLength(2);
    });
    const [first, second] = sent(call, confirmEmergencyPlanRoute);
    expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
  });

  it("shows a colleague's change before it can be saved over", async () => {
    let current = tree(true);
    const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
      if (route.operationId !== updateEmergencyPlanRoute.operationId) {
        return Promise.resolve({ status: 200, data: current });
      }
      if (options.ifMatch !== current.plan?.rowVersion) {
        return Promise.reject(
          new ApiError({
            message: 'Somebody else wrote first.',
            operation: route.operationId,
            status: 412,
            code: 'STALE_VERSION',
          }),
        );
      }
      return Promise.resolve({ status: 200, data: current });
    });
    await renderApp({
      path,
      permissions: ['emergency_plan:view'],
      apiClient: { call: call as never, file: () => Promise.reject(new Error('No files.')) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Change the site details' }));
    current = {
      ...current,
      plan: current.plan && { ...current.plan, siteGateNote: 'Gate 5', rowVersion: 4 },
    };

    const dialog = () => screen.getByRole('dialog', { name: 'Change the site details' });
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(within(dialog()).getByLabelText(/Which gate/)).toHaveValue('Gate 5');
    });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('as it stands');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(call, updateEmergencyPlanRoute)[1]?.ifMatch).toBe(4);
    });
  });
});

describe('printing', () => {
  const printButton = () => screen.findByRole('button', { name: 'Print poster' });

  it('reads the tree for the sheet and then opens the print dialog', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { call } = await open(tree(false));

    await userEvent.click(await printButton());

    await waitFor(() => {
      expect(print).toHaveBeenCalledOnce();
    });
    expect(sent(call, getEmergencyPosterRoute)).toHaveLength(1);
    print.mockRestore();
  });

  it('says why and prints nothing when the server refuses an empty sheet', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { call } = await open(tree(false));
    call.mockImplementation(() =>
      Promise.reject(
        new ApiError({
          code: 'EMERGENCY_PLAN_EMPTY',
          operation: 'getEmergencyPoster',
          status: 422,
          message: 'Refused.',
        }),
      ),
    );

    await userEvent.click(await printButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Add or confirm at least one line first.',
    );
    expect(print).not.toHaveBeenCalled();
    print.mockRestore();
  });

  it('carries the project and the day of printing', async () => {
    const { container } = await open(tree(false));
    await screen.findByRole('list', { name: 'Fire' });

    // The page was opened earlier; the sheet says when it was printed, by the site’s clock.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-05T21:00:00.000Z'));
    window.dispatchEvent(new Event('beforeprint'));
    vi.useRealTimers();

    const header = container.querySelector('.print-sheet thead');
    expect(header).toHaveTextContent(TEST_PROJECT.name);
    expect(header).toHaveTextContent(/Printed on.*6.Mar.2027/);
  });

  it('has no sheet while every number is only suggested', async () => {
    const view = tree(false);
    const { container } = await open({
      ...view,
      entries: [entry(1, { status: 'suggested' })],
    });
    await screen.findByRole('list', { name: 'Fire' });

    expect(container.querySelector('.print-sheet')).toBeNull();
  });
});
