import {
  deletePointAnswerRoute,
  listPointsRoute,
  putPointAnswerRoute,
  putPointAnswersRoute,
  putPointVerdictRoute,
  type Point,
  type PointsResponse,
  type RouteContract,
} from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { fakeSubmittals, submittal, type FakeSubmittals } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';
import { ApiError } from '../../api/errors';

vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const DRAFT = submittal({ state: 'draft', revisionNo: 2, reviewSteps: [] });
const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${DRAFT.id}`;

const point = (number: number, changes: Partial<Point> = {}): Point => ({
  pointId: `0190c7a1-0000-7000-8000-00000000c0${String(number).padStart(2, '0')}`,
  kind: 'comment',
  revisionNo: 1,
  organisationName: 'Gulf Design Consultants',
  text: `Comment number ${String(number)}`,
  markKind: null,
  anchor: null,
  state: 'open',
  needsAnswer: true,
  answers: [],
  verdicts: [],
  draftVerdict: null,
  ...changes,
});
const points = (changes: Partial<PointsResponse> = {}): PointsResponse => ({
  canAnswer: true,
  canJudge: false,
  unanswered: 2,
  stepDrafts: null,
  data: [point(1), point(2, { kind: 'mark', text: null, markKind: 'cloud' })],
  ...changes,
});

async function open(server: FakeSubmittals, language: 'en' | 'ar' = 'en') {
  const submittals = fakeSubmittals({ records: [DRAFT], ...server });
  const app = await renderApp({
    path: RECORD,
    permissions: ['submittal:view'],
    apiClient: submittals.client,
    language,
  });
  const sent = (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  await screen.findByRole('heading', { level: 1 });
  return { ...app, sent };
}
const item = async (number: number) =>
  within(await screen.findByRole('listitem', { name: `Point ${String(number)}` }));

afterEach(() => {
  sessionStorage.clear();
});

describe('the points of the last review', () => {
  it('says_how_many_are_left_and_names_a_mark_by_its_tool', async () => {
    await open({ points: points() });

    expect(await screen.findByText('2 points to answer before this is sent')).toBeVisible();
    expect((await item(2)).getByText('Revision cloud')).toBeVisible();
    expect(await seriousViolations()).toEqual([]);
  });

  it('sends_an_answer_and_asks_for_words', async () => {
    const { sent } = await open({ points: points() });
    const one = await item(1);
    await userEvent.click(one.getByRole('button', { name: 'Answer' }));

    await userEvent.click(one.getByRole('button', { name: 'Save answer' }));
    expect(one.getByText('Write a few words.')).toBeVisible();
    expect(sent(putPointAnswerRoute)).toHaveLength(0);

    await userEvent.click(one.getByRole('radio', { name: 'Not done' }));
    await userEvent.type(one.getByRole('textbox', { name: 'Why it was not done' }), 'No room.');
    await userEvent.click(one.getByRole('button', { name: 'Save answer' }));

    expect(sent(putPointAnswerRoute)[0]).toMatchObject({
      body: { response: 'not_done', body: 'No room.', fileId: null, page: null },
    });
    expect(Object.keys(sessionStorage).filter((key) => key.includes(':answer:'))).toEqual([]);
  });

  it('gives_one_answer_to_every_point_left', async () => {
    const { sent } = await open({ points: points() });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Give one answer to the 2 points left' }),
    );
    await userEvent.type(screen.getByRole('textbox', { name: /What was changed/ }), 'All done.');
    await userEvent.click(screen.getByRole('button', { name: 'Save answer' }));

    expect(sent(putPointAnswersRoute)[0]).toMatchObject({
      body: { response: 'done', body: 'All done.', pointIds: points().data.map((p) => p.pointId) },
    });
  });

  it('offers_typed_words_again_after_a_reload', async () => {
    const first = await open({ points: points() });
    await userEvent.click((await item(1)).getByRole('button', { name: 'Answer' }));
    await userEvent.type(screen.getByRole('textbox'), 'Half a sentence');
    first.unmount();

    await open({ points: points() });

    expect((await item(1)).getByRole('textbox')).toHaveValue('Half a sentence');
  });

  it('keeps_the_choice_with_the_words_over_a_reload', async () => {
    const first = await open({ points: points() });
    const one = await item(1);
    await userEvent.click(one.getByRole('button', { name: 'Answer' }));
    await userEvent.click(one.getByRole('radio', { name: 'Not done' }));
    await userEvent.type(one.getByRole('textbox'), 'No room');
    first.unmount();

    await open({ points: points() });

    expect((await item(1)).getByRole('radio', { name: 'Not done' })).toBeChecked();
  });

  it('names_the_company_and_the_person_only_when_told', async () => {
    const answer = {
      revisionNo: 2,
      response: 'done' as const,
      body: 'Moved.',
      fileId: null,
      page: null,
      organisationName: 'Gulf Builders',
      rowVersion: null,
    };
    await open({
      points: points({
        canAnswer: false,
        data: [
          point(1, { answers: [{ ...answer, authorName: null }] }),
          point(2, { answers: [{ ...answer, authorName: 'Sara Nasser' }] }),
        ],
      }),
    });

    expect((await item(1)).getByText('Gulf Builders')).toBeVisible();
    expect((await item(1)).queryByText('Sara Nasser')).not.toBeInTheDocument();
    expect((await item(2)).getByText('Sara Nasser')).toBeVisible();
  });

  it('starts_a_point_asked_again_from_the_earlier_words', async () => {
    const earlier = {
      revisionNo: 2,
      response: 'not_done' as const,
      body: 'No room for it.',
      fileId: '0190c7a1-0000-7000-8000-00000000f001',
      page: 3,
      organisationName: 'Gulf Builders',
      authorName: 'Sara Nasser',
      rowVersion: null,
    };
    const third = submittal({ state: 'draft', revisionNo: 3, reviewSteps: [] });
    const { sent } = await open({
      records: [third],
      points: points({ unanswered: 1, data: [point(1, { answers: [earlier] })] }),
    });
    const one = await item(1);
    await userEvent.click(one.getByRole('button', { name: 'Answer' }));

    expect(one.getByRole('textbox')).toHaveValue('No room for it.');
    await userEvent.click(one.getByRole('button', { name: 'Save answer' }));
    // The file belonged to the earlier revision.
    expect(sent(putPointAnswerRoute)[0]).toMatchObject({
      body: { response: 'not_done', body: 'No room for it.', fileId: null, page: null },
    });
  });

  it('removes_an_answer_with_the_version_it_read', async () => {
    const answered = point(1, {
      state: 'answered',
      needsAnswer: false,
      answers: [
        {
          revisionNo: 2,
          response: 'done',
          body: 'Moved.',
          fileId: null,
          page: null,
          organisationName: 'Gulf Builders',
          authorName: 'Sara Nasser',
          rowVersion: 3,
        },
      ],
    });
    const { sent } = await open({ points: points({ unanswered: 0, data: [answered] }) });

    await userEvent.click((await item(1)).getByRole('button', { name: 'Remove the answer' }));

    expect(sent(deletePointAnswerRoute)[0]).toMatchObject({ ifMatch: 3 });
  });

  it('lets_the_reviewer_reopen_only_with_a_reason', async () => {
    const answered = point(1, { state: 'answered', needsAnswer: false });
    const { sent } = await open({
      points: points({ canAnswer: false, canJudge: true, unanswered: 0, data: [answered] }),
    });
    const one = await item(1);
    await userEvent.click(one.getByRole('button', { name: 'Reopen' }));
    await userEvent.click(one.getByRole('button', { name: 'Reopen' }));
    expect(sent(putPointVerdictRoute)).toHaveLength(0);
    await userEvent.type(one.getByRole('textbox', { name: 'Why it is reopened' }), 'Still there.');
    await userEvent.click(one.getByRole('button', { name: 'Reopen' }));

    expect(sent(putPointVerdictRoute)[0]).toMatchObject({
      body: { verdict: 'reopen', note: 'Still there.' },
    });
  });

  it('asks_for_nothing_on_a_first_draft', async () => {
    const first = submittal({ state: 'draft', revisionNo: 1, reviewSteps: [] });
    const { sent } = await open({ records: [first], points: points() });

    expect(sent(listPointsRoute)).toHaveLength(0);
  });

  it('says_that_the_points_could_not_be_loaded', async () => {
    await open({
      points: points(),
      failOnce: { listReviewPoints: [refusal(422, 'RECORD_STATE_INVALID', 'listReviewPoints')] },
    });

    expect(await screen.findByText('The points could not be loaded')).toBeVisible();
  });

  it('says_how_many_points_stop_a_submit', async () => {
    const refused = new ApiError({
      message: 'refused',
      status: 422,
      code: 'RESUBMISSION_ACTIONS_OPEN',
      operation: 'submitSubmittal',
      problem: {
        type: 'about:blank',
        title: 'refused',
        status: 422,
        code: 'RESUBMISSION_ACTIONS_OPEN',
        requestId: 'r1',
        params: { openCount: 3 },
      },
    });
    await open({
      records: [{ ...DRAFT, actions: ['submit'] }],
      points: points(),
      failOnce: { submitSubmittal: [refused] },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Submit' }));

    expect(await dialog.findByText('3 points to answer before this is sent')).toBeVisible();
  });

  it('reads_in_arabic', async () => {
    await open({ points: points() }, 'ar');

    expect(await screen.findByText('ملاحظتان يجب الرد عليهما قبل الإرسال')).toBeVisible();
    expect(await seriousViolations()).toEqual([]);
  });
});
