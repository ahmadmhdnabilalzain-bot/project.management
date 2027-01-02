import { act as act_, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Language } from '../../i18n/resources';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  certificate,
  fakeHandover,
  handoverItem,
  handoverMeter,
  type FakeHandover,
} from '../../test/fake-handover';
import { renderApp } from '../../test/render-app';

const ROOT = `/projects/${TEST_PROJECT.projectId}/handover`;
const ITEM = `${ROOT}/items/${handoverItem().id}`;

const open = (path: string, server: FakeHandover = {}, language: Language = 'en') =>
  renderApp({
    path,
    language,
    permissions: ['closeout:view', 'toc:view'],
    apiClient: fakeHandover(server).client,
  });

describe('the readiness of the handover', () => {
  it('names what blocks it, who has to move, and links to the item', async () => {
    await open(ROOT);

    const link = await screen.findByRole('link', { name: 'Pump manual' });

    expect(link.getAttribute('href')).toBe(ITEM);
    const text = document.body.textContent;
    expect(text).toContain('42.5%');
    expect(text).toContain('2 things block it');
    const held = screen.getByRole('heading', { name: 'With the provider: Gulf Build' });
    expect(held.closest('section')?.textContent).toContain('Pump manual');
    expect(held.closest('section')?.textContent).not.toContain('attests');
    expect(text).toContain('The employer attests the authority approvals');
    expect(text).toContain('Not counted');
    expect(await seriousViolations()).toEqual([]);
  });

  it('says so when nothing blocks', async () => {
    await open(ROOT, { meter: handoverMeter({ blocking: [], blockingCount: 0, state: 'ready' }) });

    expect(
      await screen.findByRole('heading', { name: 'Nothing blocks the handover' }),
    ).toBeDefined();
  });

  it('tells a person it is not open to them, with no figures', async () => {
    await open(ROOT, { meter: refusal(403, 'FORBIDDEN', 'getHandoverMeter') });

    expect(await screen.findByRole('heading', { name: 'Not open to you' })).toBeDefined();
    expect(document.body.textContent).not.toContain('%');
  });

  it('reads right to left in Arabic', async () => {
    await open(ROOT, {}, 'ar');

    await screen.findByRole('link', { name: 'دليل المضخة' });

    expect(document.documentElement.dir).toBe('rtl');
    expect(document.body.textContent).toContain('بناء الخليج');
  });
});

describe('the package', () => {
  it('lists items by category with their state and provider', async () => {
    await open(`${ROOT}/items`);

    expect(
      await screen.findByRole('heading', { name: 'Operation and maintenance manuals' }),
    ).toBeDefined();
    expect(screen.getByRole('link', { name: 'Pump manual' }).getAttribute('href')).toBe(ITEM);
    expect(screen.getByText('Returned')).toBeDefined();
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows an item with its rounds and what the reviewer wrote', async () => {
    await open(ITEM);

    expect(await screen.findByRole('heading', { level: 1, name: 'Pump manual' })).toBeDefined();
    const text = document.body.textContent;
    expect(text).toContain('Pages are missing.');
    expect(text).toContain('manual.pdf');
    expect(await seriousViolations()).toEqual([]);
  });

  it('says an item that cannot be read is not there', async () => {
    await open(ITEM, { item: refusal(404, 'NOT_FOUND', 'getCloseoutItem') });

    expect(await screen.findByRole('heading', { name: 'Not found' })).toBeDefined();
  });
});

describe('the certificates', () => {
  it('lists them and shows what stays open, with a link', async () => {
    const one = certificate();
    await open(`${ROOT}/certificates/${one.id}`);

    expect(await screen.findByRole('link', { name: 'COP-0001' })).toBeDefined();
    expect(document.body.textContent).toContain('Fixed when it is requested');
    expect(await seriousViolations()).toEqual([]);
  });

  it('marks a date of completion that was corrected after the recommendation', async () => {
    const one = certificate({
      status: 'recommended',
      completionDate: '2026-12-01',
      completionCorrectedAt: '2026-12-05T08:00:00.000Z',
    });
    await act(`${ROOT}/certificates/${one.id}`, { certificate: one });

    expect(await screen.findByText(/Corrected on/u)).toBeDefined();
  });

  it('says when there is none', async () => {
    await open(`${ROOT}/certificates`, { certificates: [] });

    expect(await screen.findByRole('heading', { name: 'No certificate yet' })).toBeDefined();
  });
});

async function act(path: string, server: FakeHandover) {
  const handover = fakeHandover(server);
  await renderApp({
    path,
    permissions: ['closeout:view', 'toc:view', 'toc:create'],
    apiClient: handover.client,
  });
  const sent = (operationId: string) =>
    handover.call.mock.calls
      .filter(([route]) => route.operationId === operationId)
      .map(([, options]) => options);
  return { sent, user: userEvent.setup() };
}

describe('acting on an item', () => {
  it('offers only what the server allows', async () => {
    await act(ITEM, { item: handoverItem({ actions: ['request_due_date'] }) });

    expect(await screen.findByRole('button', { name: 'Ask for a new date' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
  });

  it('asks for a new date only with a day and a reason', async () => {
    const { sent, user } = await act(ITEM, {
      item: handoverItem({ actions: ['request_due_date'] }),
    });
    await user.click(await screen.findByRole('button', { name: 'Ask for a new date' }));
    const dialog = screen.getByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Ask for a new date' }));
    expect(within(dialog).getAllByText('This is needed.')).toHaveLength(2);
    expect(sent('requestCloseoutDueDate')).toEqual([]);

    await user.type(within(dialog).getByLabelText(/New due date/), '2027-05-01');
    await user.type(within(dialog).getByLabelText(/Reason/), 'The supplier is late.');
    await user.click(within(dialog).getByRole('button', { name: 'Ask for a new date' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent('requestCloseoutDueDate')[0]?.body).toEqual({
      dueOn: '2027-05-01',
      reason: 'The supplier is late.',
    });
  });

  it('keeps the window open and says why when the server refuses', async () => {
    const { user } = await act(ITEM, {
      item: handoverItem({ actions: ['reopen'] }),
      command: refusal(409, 'STALE_VERSION', 'reopenCloseoutItem'),
    });
    await user.click(await screen.findByRole('button', { name: 'Reopen' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Reason/), 'A page is wrong.');

    await user.click(within(dialog).getByRole('button', { name: 'Reopen' }));

    expect(await within(dialog).findByRole('alert')).toBeDefined();
    expect(dialog.textContent).toContain('changed meanwhile');
  });

  it('submits only with a file and the word that it shows no price', async () => {
    const { sent, user } = await act(ITEM, { item: handoverItem({ actions: ['submit'] }) });
    await user.click(await screen.findByRole('button', { name: 'Submit for review' }));
    const dialog = screen.getByRole('dialog');
    const send = () =>
      user.click(within(dialog).getByRole('button', { name: 'Submit for review' }));

    await send();
    expect(within(dialog).getByText('Choose at least one file or drawing.')).toBeDefined();
    await user.click(await within(dialog).findByRole('checkbox', { name: 'manual.pdf' }));
    await send();
    expect(within(dialog).getByText('Confirm that no file shows a price.')).toBeDefined();
    expect(sent('submitCloseoutItem')).toEqual([]);

    await user.click(within(dialog).getByRole('checkbox', { name: /shows a price/ }));
    await send();

    await waitFor(() => {
      expect(sent('submitCloseoutItem')).toHaveLength(1);
    });
    expect(sent('submitCloseoutItem')[0]?.body).toMatchObject({
      attachmentIds: [expect.any(String)],
      drawingRevisionIds: [],
      priceFreeDeclared: true,
    });
  });

  it('lets the reviewer return it only with a comment, on the step and its version', async () => {
    const step = { stepId: '00000000-0000-4000-8000-000000000030', rowVersion: 7 };
    const { sent, user } = await act(ITEM, { item: handoverItem({ review: step }) });
    await user.click(await screen.findByRole('button', { name: 'Return for correction' }));
    const dialog = screen.getByRole('dialog');
    const send = () =>
      user.click(within(dialog).getByRole('button', { name: 'Return for correction' }));

    await send();
    expect(sent('decideWorkflowStep')).toEqual([]);
    await user.type(within(dialog).getByLabelText(/Comment/), 'Page 4 is missing.');
    await send();

    await waitFor(() => {
      expect(sent('decideWorkflowStep')).toHaveLength(1);
    });
    expect(sent('decideWorkflowStep')[0]).toMatchObject({
      ifMatch: 7,
      body: { outcome: 'revise_and_resubmit', comment: 'Page 4 is missing.' },
    });
  });
});

describe('acting on a certificate', () => {
  it('drafts one where the server offers it', async () => {
    const { sent, user } = await act(`${ROOT}/certificates`, { certificates: [], mayDraft: true });

    await user.click(await screen.findByRole('button', { name: 'Draft a certificate' }));

    await waitFor(() => {
      expect(sent('createToc')).toHaveLength(1);
    });
  });

  it('offers no draft the server would refuse, even with none under way', async () => {
    await act(`${ROOT}/certificates`, { certificates: [], mayDraft: false });

    await screen.findByRole('heading', { name: /certificates/i, level: 1 });
    await screen.findByRole('heading', { level: 2 });

    expect(screen.queryByRole('button', { name: 'Draft a certificate' })).toBeNull();
  });
});

describe('signing a step of a certificate', () => {
  it('shows what the server fixed and sends the mark with the decision', async () => {
    const step = { stepId: '00000000-0000-4000-8000-000000000031', stepKey: 'recommend' };
    const one = certificate({ step: { ...step, rowVersion: 4 }, rowVersion: 2 });
    const { sent, user } = await act(`${ROOT}/certificates/${one.id}`, { certificate: one });

    await user.click(await screen.findByRole('button', { name: 'Approve and sign' }));
    await user.click(screen.getByRole('button', { name: 'See what is signed' }));
    expect(await screen.findByText('I recommend it.')).toBeDefined();
    expect(sent('createSignatureChallenge')[0]).toMatchObject({
      ifMatch: 2,
      body: { recordType: 'toc', recordId: one.id, intentCode: 'approve_record' },
    });

    await user.click(screen.getByRole('button', { name: 'Sign now' }));
    expect(screen.getByText('Make your mark first.')).toBeDefined();
    expect(sent('decideWorkflowStep')).toEqual([]);

    await user.type(screen.getByRole('textbox'), 'R. Engineer');
    await user.click(screen.getByRole('button', { name: 'Sign now' }));

    await waitFor(() => {
      expect(sent('decideWorkflowStep')).toHaveLength(1);
    });
    expect(sent('decideWorkflowStep')[0]).toMatchObject({
      ifMatch: 4,
      body: { outcome: 'approved', signature: { mark: { kind: 'typed' } } },
    });
  });
});

describe('signing after the trip to the sign-in page', () => {
  const step = { stepId: '00000000-0000-4000-8000-000000000032', stepKey: 'recommend' };
  const one = certificate({ step: { ...step, rowVersion: 1 } });
  const path = `${ROOT}/certificates/${one.id}`;

  it('brings back the answer and the comment, and forgets them when closed', async () => {
    const first = await act(path, {
      certificate: one,
      command: refusal(401, 'STEP_UP_REQUIRED', 'createSignatureChallenge'),
    });
    await first.user.click(await screen.findByRole('button', { name: 'Return and sign' }));
    await first.user.type(screen.getByLabelText(/Comment/), 'The lift is not tested.');
    await first.user.click(screen.getByRole('button', { name: 'See what is signed' }));
    await waitFor(() => {
      expect(first.sent('createSignatureChallenge')).toHaveLength(1);
    });
    cleanup();

    const back = await act(path, { certificate: one });

    const dialog = await screen.findByRole('dialog', { name: 'Return and sign' });
    expect(within(dialog).getByLabelText<HTMLTextAreaElement>(/Comment/).value).toBe(
      'The lift is not tested.',
    );
    await back.user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(Object.keys(window.sessionStorage).filter((k) => k.includes(step.stepId))).toEqual([]);
  });
});

describe('a refused request for the certificate', () => {
  it('says what stands in the way and links to the list of it', async () => {
    const one = certificate({ actions: ['request'] });
    const { user } = await act(`${ROOT}/certificates/${one.id}`, {
      certificate: one,
      command: refusal(422, 'CLOSEOUT_ITEMS_OPEN', 'requestToc'),
    });
    await user.click(await screen.findByRole('button', { name: 'Request the certificate' }));
    const dialog = screen.getByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Request the certificate' }));

    expect(await within(dialog).findByRole('alert')).toBeDefined();
    expect(dialog.textContent).toContain('Required items of the close-out package are still open.');
    const link = within(dialog).getByRole('link', { name: 'See what blocks the handover' });
    expect(link.getAttribute('href')).toBe(ROOT);
  });
});

describe('the statements of the employer', () => {
  it('are offered only to who may state them', async () => {
    await act(ROOT, { mayAttest: true });

    expect(
      await screen.findByRole('heading', { name: 'Statements of the employer' }),
    ).toBeDefined();
    expect(screen.getAllByRole('button', { name: 'State it' })).toHaveLength(3);
  });

  it('are not shown to others when none was given', async () => {
    const { sent } = await act(ROOT, {});

    await screen.findByRole('link', { name: 'Pump manual' });
    await waitFor(() => {
      expect(sent('listHandoverAttestations')).toHaveLength(1);
    });
    // Let the answer reach the card before looking for it.
    await act_(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(screen.queryByRole('heading', { name: 'Statements of the employer' })).toBeNull();
  });
});
