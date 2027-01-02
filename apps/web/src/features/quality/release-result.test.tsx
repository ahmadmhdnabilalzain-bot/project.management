import {
  createInspectionRoute,
  createSignatureChallengeRoute,
  decideWorkflowStepRoute,
  putCommentActionsRoute,
  type InspectionChoices,
  type InspectionDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import type { ApiError } from '../../api/errors';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { CHOICES, inspection, SEEN_BY, summary } from '../../test/fake-inspections';
import { challenge } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/quality`;
const POINT_ID = '0190c7a1-0000-7000-8000-00000000c901';

const HELD_POINT: NonNullable<InspectionDetail['itpPoint']> = {
  itpId: '0190c7a1-0000-7000-8000-00000000c900',
  itpRef: 'MT1-ITP-ST-0001',
  pointId: POINT_ID,
  stepNo: 1,
  pointType: 'hold',
  title: 'Rebar before pour',
  releasedAt: null,
};

const toRelease = (changes: Partial<InspectionDetail> = {}): InspectionDetail => {
  const seen = SEEN_BY.consultant;
  const step = seen.openStep;
  if (step === null) throw new Error('The consultant sees an open step.');
  return {
    ...seen,
    noItpReason: null,
    itpPoint: HELD_POINT,
    openStep: { ...step, signatureRequired: true },
    ...changes,
  };
};

function server(
  record: InspectionDetail,
  answers: Readonly<Record<string, unknown>> = {},
  failing: Readonly<Record<string, ApiError>> = {},
) {
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const failure = failing[route.operationId];
    if (failure) return Promise.reject(failure);
    const known: Readonly<Record<string, unknown>> = {
      listInspectionRequests: { items: [summary(record)], nextCursor: null },
      getInspectionChoices: CHOICES,
      getInspectionRequest: record,
      [createSignatureChallengeRoute.operationId]: challenge({ ref: record.ref, files: [] }),
      [putCommentActionsRoute.operationId]: { ...record, rowVersion: record.rowVersion + 1 },
      ...answers,
    };
    return Promise.resolve({ status: 200, data: known[route.operationId] ?? record });
  });
  const sent = (route: RouteContract) =>
    call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { client: { call } as unknown as ApiClient, sent };
}

async function open(record: InspectionDetail, failing: Readonly<Record<string, ApiError>> = {}) {
  const fake = server(record, {}, failing);
  const app = await renderApp({
    path: `${LIST}/inspections/${record.id}`,
    apiClient: fake.client,
  });
  await screen.findByRole('heading', { level: 1 });
  return { ...fake, unmount: app.unmount };
}

/** The result form, apart from the checklist, which has comments of its own. */
const resultForm = () => {
  const form = screen.getByRole('combobox', { name: 'Result' }).closest('form');
  if (form === null) throw new Error('The result is not in a form.');
  return within(form);
};

async function choose(result: string) {
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Result' }), result);
}

const review = () => userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));

async function signAs(name: string) {
  const dialog = await screen.findByRole('dialog', { name: 'Sign your decision' });
  await userEvent.type(within(dialog).getByRole('textbox', { name: 'Your name' }), name);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Sign and record' }));
}

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('the result on a hold point', () => {
  it('is_signed_and_not_simply_recorded', async () => {
    await open(toRelease());
    expect(await screen.findByRole('button', { name: 'Review and sign' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record result' })).not.toBeInTheDocument();
    expect(screen.getByText('Rebar before pour')).toBeInTheDocument();
    expect(screen.getByText(/Not released yet/)).toBeInTheDocument();
  });

  it('asks_for_the_record_as_read_then_sends_decision_and_signature_together', async () => {
    const record = toRelease();
    const { sent } = await open(record);
    await choose('approved');
    await review();
    await signAs('L. Haddad');

    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)).toHaveLength(1);
    });
    expect(sent(createSignatureChallengeRoute)[0]).toMatchObject({
      ifMatch: record.rowVersion,
      keepsInput: true,
      body: {
        recordType: 'wir',
        recordId: record.id,
        stepId: record.openStep?.stepId,
        intentCode: 'approve_record',
        outcome: 'approved',
      },
    });
    expect(sent(decideWorkflowStepRoute)[0]).toMatchObject({
      body: { outcome: 'approved', signature: { challengeId: challenge().challengeId } },
      ifMatch: record.openStep?.rowVersion,
    });
  });

  it('saves_the_actions_first_and_signs_the_version_that_leaves', async () => {
    const record = toRelease();
    const { sent } = await open(record);
    await choose('approved_with_comments');
    await userEvent.type(resultForm().getByRole('textbox', { name: 'Comment' }), 'Clean the laps.');
    await userEvent.type(screen.getByRole('textbox', { name: 'Action 1' }), 'Clean laps');
    await userEvent.type(screen.getByLabelText('Due on'), '2099-01-02');
    await review();

    await screen.findByRole('dialog', { name: 'Sign your decision' });
    expect(sent(putCommentActionsRoute)).toHaveLength(1);
    expect(sent(createSignatureChallengeRoute)[0]).toMatchObject({
      ifMatch: record.rowVersion + 1,
    });
  });

  it('keeps_what_was_written_when_the_second_factor_is_asked_for', async () => {
    const record = toRelease();
    const stepUp = refusal(401, 'STEP_UP_REQUIRED', createSignatureChallengeRoute.operationId);
    const first = await open(record, { [createSignatureChallengeRoute.operationId]: stepUp });
    await choose('revise_and_resubmit');
    await userEvent.type(resultForm().getByRole('textbox', { name: 'Comment' }), 'Cover is short.');
    await review();
    expect(await screen.findByText('Nothing was signed')).toBeInTheDocument();

    // The sign-in page replaces the application: the result is read again from the tab.
    first.unmount();
    await open(record);

    expect(resultForm().getByRole('textbox', { name: 'Comment' })).toHaveValue('Cover is short.');
    expect(screen.getByRole('combobox', { name: 'Result' })).toHaveValue('revise_and_resubmit');
  });

  it('is_not_sent_without_a_mark', async () => {
    const { sent } = await open(toRelease());
    await choose('approved');
    await review();
    const dialog = await screen.findByRole('dialog', { name: 'Sign your decision' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign and record' }));

    expect(within(dialog).getByText('Type your name, or draw your mark.')).toBeInTheDocument();
    expect(sent(decideWorkflowStepRoute)).toHaveLength(0);
  });
});

describe('a new request on a plan point', () => {
  const choices: InspectionChoices = {
    ...CHOICES,
    planPoints: [
      {
        pointId: POINT_ID,
        itpRef: HELD_POINT.itpRef,
        stepNo: 1,
        pointType: 'hold',
        title: HELD_POINT.title,
        disciplineCode: 'CIVIL',
        noticeHours: 24,
        workPackageIds: CHOICES.workPackages.map((node) => node.id),
      },
    ],
  };

  async function startRequest(discipline: RegExp, offered: InspectionChoices = choices) {
    const fake = server(inspection(), { getInspectionChoices: offered });
    await renderApp({ path: LIST, apiClient: fake.client });
    await userEvent.click(await screen.findByRole('button', { name: 'New request' }));
    const dialog = await screen.findByRole('dialog');
    const pick = async (label: string, option: RegExp | number) => {
      const select = within(dialog).getByRole('combobox', { name: label });
      const chosen =
        typeof option === 'number'
          ? within(select).getAllByRole('option')[option]
          : within(select).getByRole('option', { name: option });
      await userEvent.selectOptions(select, chosen as HTMLOptionElement);
    };
    await pick('Discipline', discipline);
    await pick('Work package', 1);
    await pick('Place', 1);
    return { ...fake, dialog, pick };
  }

  it('names_the_point_and_asks_no_reason', async () => {
    const { sent, dialog, pick } = await startRequest(/Civil/i);
    await pick('Plan point', /Rebar before pour/);

    expect(within(dialog).getByText('Hours of notice needed: 24')).toBeInTheDocument();
    expect(
      within(dialog).queryByRole('textbox', { name: /What is to be inspected/ }),
    ).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save draft' }));

    await waitFor(() => {
      expect(sent(createInspectionRoute)).toHaveLength(1);
    });
    const [options] = sent(createInspectionRoute) as { body: object }[];
    expect(options?.body).toMatchObject({ itpPointId: POINT_ID });
    expect(options?.body).not.toHaveProperty('noItpReason');
  });

  it('matches_the_point_when_the_form_spells_the_trade_in_lower_case', async () => {
    const unlimited = { ...choices, disciplines: [], anyDiscipline: true };
    const { dialog } = await startRequest(/Civil/i, unlimited);

    expect(within(dialog).getByRole('combobox', { name: 'Plan point' })).toBeInTheDocument();
  });

  it('offers_no_point_of_another_trade', async () => {
    const { dialog } = await startRequest(/Mechanical|MEP/i);

    expect(within(dialog).queryByRole('combobox', { name: 'Plan point' })).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole('textbox', { name: /What is to be inspected/ }),
    ).toBeInTheDocument();
  });
});
