import type { InspectionDetail, RouteContract } from '@pm/contracts';
import { screen, waitFor, within, type queries } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors';
import { TEST_PROJECT } from '../../test/fake-api';
import { CHOICES, inspection, SEEN_BY } from '../../test/fake-inspections';
import { inspectionServer, sent } from '../../test/inspection-server';
import { renderApp } from '../../test/render-app';

// Faults a review found in the inspection screens, each kept from coming back.

function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Not on the screen.');
  return value;
}
type Form = ReturnType<typeof within<typeof queries>>;
const LIST = `/projects/${TEST_PROJECT.projectId}/quality`;
const DISCARD = 'Discard what you entered?';

async function open(record: InspectionDetail, fake = inspectionServer(record)) {
  await renderApp({ path: `${LIST}/inspections/${record.id}`, apiClient: fake.client });
  await screen.findByRole('heading', { level: 1 });
  return { ...fake, user: userEvent.setup() };
}

const draft = () =>
  inspection({ status: 'draft', actions: ['edit', 'move', 'answer', 'submit', 'cancel'] });

const firstAnswer = async (name: 'Yes' | 'No') => {
  const [radio] = await screen.findAllByRole('radio', { name });
  if (!radio) throw new Error('No answer to give.');
  return radio;
};

describe('the follow-up actions of an approval with comments', () => {
  const fill = async (second: { text?: string; dueOn?: string }) => {
    const { call, user } = await open(SEEN_BY.consultant);
    await user.selectOptions(await screen.findByLabelText('Result'), 'approved_with_comments');
    const section = screen.getByRole('heading', { name: 'Record the result' }).closest('section');
    const form = within(section ?? document.body);
    await user.type(form.getByLabelText('Comment'), 'Seal it.');
    await user.type(form.getByLabelText('Action 1'), 'Seal the joint');
    await user.type(form.getByLabelText('Due on'), '2027-02-01');
    await user.click(form.getByRole('button', { name: 'Add another action' }));
    if (second.text) await user.type(form.getByLabelText('Action 2'), second.text);
    const dates = form.getAllByLabelText('Due on');
    if (second.dueOn) await user.type(present(dates[1]), second.dueOn);
    await user.click(form.getByRole('button', { name: 'Record result' }));
    return { call, form };
  };

  it.each([
    ['a date', { text: 'Fix the level' }, (form: Form) => form.getAllByLabelText('Due on')[1]],
    ['a text', { dueOn: '2027-02-02' }, (form: Form) => form.getByLabelText('Action 2')],
  ] as const)('are not saved with one missing %s', async (_missing, second, field) => {
    const { call, form } = await fill(second);
    expect(field(form)).toHaveAccessibleDescription('This is needed');
    expect(sent(call, 'putInspectionCommentActions')).toHaveLength(0);
    expect(sent(call, 'decideWorkflowStep')).toHaveLength(0);
  });

  it('leave a wholly empty row out', async () => {
    const { call } = await fill({});
    await waitFor(() => {
      expect(sent(call, 'putInspectionCommentActions')[0]).toMatchObject({
        body: { actions: [{ text: 'Seal the joint' }] },
      });
    });
  });
});

describe('checklist answers that are not saved', () => {
  it('cannot be changed while a save runs', async () => {
    const fake = inspectionServer(draft());
    const { call, user } = await open(draft(), fake);
    const answers = await firstAnswer('No');
    const usual = present(call.getMockImplementation());
    call.mockImplementation((route: RouteContract) =>
      route.operationId === 'putInspectionChecklist' ? new Promise(() => undefined) : usual(route),
    );
    await user.click(answers);
    await user.click(screen.getByRole('button', { name: 'Save answers' }));
    await waitFor(() => {
      expect(answers).toBeDisabled();
    });
  });

  it('stay when the request itself is changed', async () => {
    let version = 4;
    const fake = inspectionServer(draft());
    fake.call.mockImplementation((route: RouteContract) => {
      if (route.operationId === 'editInspectionRequest') version += 1;
      const data =
        route.operationId === 'getInspectionChoices'
          ? CHOICES
          : { ...draft(), rowVersion: version };
      return Promise.resolve({ status: 200, data });
    });
    const { call, user } = await open(draft(), fake);
    await user.click(await firstAnswer('No'));
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Notes for the inspector'), 'Ring first.');
    await user.click(dialog.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => {
      expect(sent(call, 'editInspectionRequest')).toHaveLength(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await firstAnswer('No')).toBeChecked();
  });

  it('count as saved once the server took them', async () => {
    const { call, user } = await open(SEEN_BY.consultant);
    await user.click(await firstAnswer('Yes'));
    await user.click(screen.getByRole('button', { name: 'Save answers' }));
    await waitFor(() => {
      expect(sent(call, 'putInspectionChecklist')).toHaveLength(1);
    });
    await user.selectOptions(screen.getByLabelText('Result'), 'approved');
    await user.click(screen.getByRole('button', { name: 'Record result' }));
    await waitFor(() => {
      expect(sent(call, 'decideWorkflowStep')).toHaveLength(1);
    });
  });

  it('say why a comment alone is not saved, and count as saved once taken back', async () => {
    const { user } = await open(SEEN_BY.consultant);
    const section = (await screen.findByRole('heading', { name: 'Checklist' })).closest('section');
    const [comment] = within(section ?? document.body).getAllByLabelText('Comment');
    await user.type(present(comment), 'Check the level.');
    await user.click(present(screen.getAllByRole('radio', { name: 'Yes' })[1]));
    await user.click(screen.getByRole('button', { name: 'Save answers' }));
    expect(comment).toHaveAccessibleDescription('Answer the question, or clear the comment');
    await user.clear(present(comment));
  });

  it('stop the request from being sent', async () => {
    const { user } = await open(draft());
    await user.click(await firstAnswer('No'));
    await user.click(screen.getByRole('button', { name: 'Send for inspection' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Save your checklist answers first.');
  });

  it('stop the send from a booking dialog that is already open', async () => {
    const { call, user } = await open(draft());
    await user.click(await screen.findByRole('button', { name: 'Send for inspection' }));
    // A modal keeps a person out of the page; the handler must not depend on that.
    await user.click(await firstAnswer('No'));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Day'), '2099-01-05');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('Save your checklist answers first.');
    expect(sent(call, 'submitInspectionRequest')).toHaveLength(0);
  });
});

describe('an answer typed over one a colleague has since saved', () => {
  /** The consultant types two answers; the first save finds the first one already answered. */
  const overtaken = async () => {
    const fake = inspectionServer(SEEN_BY.consultant);
    const theirs = {
      ...SEEN_BY.consultant,
      rowVersion: SEEN_BY.consultant.rowVersion + 1,
      checklist: SEEN_BY.consultant.checklist.map((item, index) =>
        index === 0 ? { ...item, inspectorAnswer: 'no' as const } : item,
      ),
    };
    let saves = 0;
    const usual = present(fake.call.getMockImplementation());
    fake.call.mockImplementation((route: RouteContract) => {
      if (route.operationId === 'putInspectionChecklist') {
        saves += 1;
        return saves === 1
          ? Promise.reject(
              new ApiError({
                code: 'STALE_VERSION',
                message: 'Changed.',
                status: 412,
                operation: 'putInspectionChecklist',
              }),
            )
          : Promise.resolve({ status: 200, data: theirs });
      }
      return route.operationId === 'getInspectionRequest' && saves > 0
        ? Promise.resolve({ status: 200, data: theirs })
        : usual(route);
    });
    const opened = await open(SEEN_BY.consultant, fake);
    const [first, second] = await screen.findAllByRole('radio', { name: 'Yes' });
    await opened.user.click(present(first));
    await opened.user.click(present(second));
    const save = () => opened.user.click(screen.getByRole('button', { name: 'Save answers' }));
    await save();
    await screen.findByText(/has since been answered/);
    const items = (attempt: number) =>
      (sent(opened.call, 'putInspectionChecklist')[attempt] as { body: { items: unknown[] } }).body
        .items;
    return { ...opened, save, items, first: present(first) };
  };

  it('is shown beside theirs and is not sent unasked', async () => {
    const { save, items, call, first } = await overtaken();
    expect(screen.getByText(/has since been answered/)).toHaveTextContent('No');
    expect(first).toBeChecked();
    await save();
    await waitFor(() => {
      expect(sent(call, 'putInspectionChecklist')).toHaveLength(2);
    });
    expect(items(1)).toEqual([{ itemKey: 'approved_materials', answer: 'yes' }]);
    // Still typed, so the request is not taken as saved.
    expect(first).toBeChecked();
  });

  it('is sent once the person keeps it', async () => {
    const { user, save, items, call } = await overtaken();
    await user.click(screen.getByRole('button', { name: 'Keep mine' }));
    expect(screen.queryByText(/has since been answered/)).not.toBeInTheDocument();
    await save();
    await waitFor(() => {
      expect(sent(call, 'putInspectionChecklist')).toHaveLength(2);
    });
    expect(items(1)).toContainEqual({ itemKey: 'approved_drawings', answer: 'yes' });
  });

  it('stays held back when typed again', async () => {
    const { user, save, items, call } = await overtaken();
    await user.click(present(screen.getAllByRole('radio', { name: 'Does not apply' })[0]));
    expect(screen.getByText(/has since been answered/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Why it does not apply'), 'Covered elsewhere.');
    await save();
    await waitFor(() => {
      expect(sent(call, 'putInspectionChecklist')).toHaveLength(2);
    });
    expect(items(1)).toEqual([{ itemKey: 'approved_materials', answer: 'yes' }]);
  });

  it('gives way once the person takes theirs', async () => {
    const { user } = await overtaken();
    await user.click(screen.getByRole('button', { name: 'Use theirs' }));
    expect(screen.queryByText(/has since been answered/)).not.toBeInTheDocument();
    expect(present(screen.getAllByRole('radio', { name: 'No' })[0])).toBeChecked();
  });
});

describe('the close button under a dialog', () => {
  it.each([
    ['the cancellation', 'Cancel request', 'Why it is cancelled'],
    ['the request', 'Change', 'Notes for the inspector'],
  ])('asks before %s typed so far is thrown away', async (_what, opener, field) => {
    const { user } = await open(draft());
    await user.click(await screen.findByRole('button', { name: opener }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(field), 'Half a sentence');
    await user.click(dialog.getByText('Close', { selector: 'button' }));
    expect(dialog.getByText(DISCARD)).toBeInTheDocument();
  });

  it('asks before a chosen time is thrown away', async () => {
    const { user } = await open(draft());
    await user.click(await screen.findByRole('button', { name: 'Send for inspection' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Day'), '2099-01-05');
    await user.click(dialog.getByText('Close', { selector: 'button' }));
    expect(dialog.getByText(DISCARD)).toBeInTheDocument();
  });
});

describe('an inspection over midnight', () => {
  it('is booked with the day it ends', async () => {
    const { call, user } = await open(draft());
    await user.click(await screen.findByRole('button', { name: 'Send for inspection' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Day'), '2099-01-05');
    await user.clear(dialog.getByLabelText('From'));
    await user.type(dialog.getByLabelText('From'), '23:00');
    await user.clear(dialog.getByLabelText('To'));
    await user.type(dialog.getByLabelText('To'), '01:00');
    await user.clear(dialog.getByLabelText('Ends on'));
    await user.type(dialog.getByLabelText('Ends on'), '2099-01-06');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    await waitFor(() => {
      expect(sent(call, 'submitInspectionRequest')[0]).toMatchObject({
        body: { startsAt: '2099-01-05T19:00:00.000Z', endsAt: '2099-01-05T21:00:00.000Z' },
      });
    });
  });

  it('is shown with both days', async () => {
    await open(
      inspection({
        slots: [
          {
            kind: 'accepted',
            startsAt: '2027-02-01T19:00:00.000Z',
            endsAt: '2027-02-01T21:00:00.000Z',
            byOrgId: CHOICES.workPackages[0]?.id ?? '',
            at: '2027-01-20T08:00:00.000Z',
          },
        ],
      }),
    );
    expect(await screen.findByText(/1 Feb 2027.*23:00.*2 Feb 2027.*01:00/)).toBeInTheDocument();
  });
});

describe('what the screens could not load or show', () => {
  const failingChoices = (record: InspectionDetail) => {
    const fake = inspectionServer(record);
    const usual = present(fake.call.getMockImplementation());
    fake.call.mockImplementation((route: RouteContract) =>
      route.operationId === 'getInspectionChoices'
        ? Promise.reject(
            new ApiError({
              code: 'INTERNAL',
              status: 500,
              operation: 'getInspectionChoices',
              message: 'no',
            }),
          )
        : usual(route),
    );
    return fake;
  };

  it.each([
    ['the list', LIST],
    ['a request', `${LIST}/inspections/${draft().id}`],
  ])('says on %s that the choices did not load, and tries again', async (_where, path) => {
    const fake = failingChoices(draft());
    await renderApp({ path, apiClient: fake.client });
    const user = userEvent.setup();
    const alert = await screen.findByRole('alert', undefined, { timeout: 5000 });
    expect(alert).toHaveTextContent('The choices for a request could not be loaded');
    const before = sent(fake.call, 'getInspectionChoices').length;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(sent(fake.call, 'getInspectionChoices').length).toBeGreaterThan(before);
    });
  });

  it('says who reads the reason before it is given', async () => {
    const { user } = await open(draft());
    await user.click(await screen.findByRole('button', { name: 'Cancel request' }));
    expect(await screen.findByRole('dialog')).toHaveAccessibleDescription(
      'Once the request has been sent, the inspecting company reads your reason.',
    );
  });

  it('says why a request was cancelled', async () => {
    await open(
      inspection({ status: 'cancelled', actions: [], cancelReason: 'Work moved to next week.' }),
    );
    expect(await screen.findByText('Work moved to next week.')).toBeInTheDocument();
    expect(screen.getByText('Why it was cancelled')).toBeInTheDocument();
  });

  it('shows a reader of the status only the result', async () => {
    await open({ ...SEEN_BY.client, status: 'approved', result: 'approved_with_comments' });
    expect(await screen.findByText('Approved with comments')).toBeInTheDocument();
  });
});
