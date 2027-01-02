import {
  addressHintRoute,
  adoptHintRoute,
  getHintProjectSettingsRoute,
  getHintSettingsRoute,
  listHintChecksRoute,
  putHintCheckRoute,
  giveHintFeedbackRoute,
  listHintsRoute,
  listRegisteredProjectsRoute,
  putHintProjectSettingsRoute,
  putHintSettingsRoute,
  requestHintRunsRoute,
  type Hint,
  type HintRun,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_ORGANISATION_ID, TEST_PROJECT, testUser } from '../../test/fake-api';
import { fakeSubmittals, reviewStep, submittal } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const OTHER_COMPANY = '0190c7a1-0000-7000-8000-0000000000e1';
const DRAFT = submittal({
  state: 'draft',
  reviewSteps: [],
  ownerOrganisationId: TEST_ORGANISATION_ID,
});
const IN_REVIEW = submittal({
  state: 'in_review',
  ownerOrganisationId: OTHER_COMPANY,
  reviewSteps: [
    reviewStep({ choices: [{ outcome: 'approved', outcomeCode: 'A', commentRequired: false }] }),
  ],
});
const EVERYTHING = [
  'submittal:view',
  'ai_hint:view',
  'ai_hint:request',
  'ai_hint:adopt',
  'ai_hint:feedback',
];

const hint = (changes: Partial<Hint> = {}): Hint => ({
  id: '0190c7a1-0000-7000-8000-00000000d001',
  runId: '0190c7a1-0000-7000-8000-00000000d101',
  attachmentId: '0190c7a1-0000-7000-8000-00000000d201',
  audience: 'reviewer',
  checkId: 'practice.door_width',
  category: 'code_requirement',
  message: 'The door may be narrower than the practice clause asks.',
  sheetRef: 'A-101',
  confidence: 'medium',
  status: 'shown',
  rowVersion: 3,
  myVerdict: null,
  clauses: [
    {
      clauseId: 'c1',
      codeId: 'PRACTICE',
      edition: '2027',
      number: '4.2',
      excerpt: 'An invented clause about doors.',
    },
  ],
  ...changes,
});

const run: HintRun = {
  id: '0190c7a1-0000-7000-8000-00000000d101',
  submittalRevisionId: DRAFT.revisionId,
  attachmentId: '0190c7a1-0000-7000-8000-00000000d201',
  mode: 'pre_submission',
  status: 'completed',
  unavailableReason: null,
  hintCount: 0,
  requestedAt: '2027-01-01T08:00:00.000Z',
  finishedAt: '2027-01-01T08:00:05.000Z',
};

interface Fake {
  readonly record?: typeof DRAFT;
  readonly hints?: readonly Hint[] | 'off';
  readonly permissions?: readonly string[];
  readonly disabledModules?: readonly string[];
  readonly language?: 'en' | 'ar';
  readonly runs?: readonly HintRun[];
}

async function open({
  record = IN_REVIEW,
  hints = [hint()],
  permissions = EVERYTHING,
  disabledModules,
  language = 'en',
  runs = [run],
}: Fake = {}) {
  const base = fakeSubmittals({ records: [record] });
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    switch (route.operationId) {
      case listHintsRoute.operationId:
        return hints === 'off'
          ? Promise.reject(refusal(404, 'NOT_FOUND', route.operationId))
          : Promise.resolve({ status: 200, data: { data: hints } });
      case requestHintRunsRoute.operationId:
        return Promise.resolve({ status: 202, data: { data: runs } });
      case addressHintRoute.operationId:
      case adoptHintRoute.operationId:
      case giveHintFeedbackRoute.operationId:
        return Promise.resolve({ status: 200, data: {} });
      default:
        return base.client.call(route, options);
    }
  });
  await renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${record.id}`,
    permissions: [...permissions],
    apiClient: { ...base.client, call } as unknown as ApiClient,
    language,
    ...(disabledModules ? { disabledModules } : {}),
  });
  await screen.findByRole('heading', { level: 1 });
  const sent = (route: RouteContract) =>
    call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { sent };
}
const card = async (name = 'AI hints') => within(await screen.findByRole('region', { name }));

describe('the hints beside a submittal', () => {
  it('shows_a_hint_with_the_clause_it_rests_on_and_says_it_is_advice', async () => {
    await open();
    const hints = await card();
    expect(await hints.findByText(/may be narrower/)).toBeInTheDocument();
    expect(hints.getByText('PRACTICE 2027, clause 4.2')).toBeInTheDocument();
    expect(hints.getByText('An invented clause about doors.')).toBeInTheDocument();
    expect(hints.getByText(/never stops you/)).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('adopts_the_words_the_reviewer_chose_not_the_ones_offered', async () => {
    const user = userEvent.setup();
    const { sent } = await open();
    const hints = await card();
    await user.click(await hints.findByRole('button', { name: 'Use as comment' }));
    const words = screen.getByRole('textbox', { name: 'Comment' });
    await user.clear(words);
    await user.type(words, 'Please widen door D1.');
    await user.click(screen.getByRole('button', { name: 'Add draft comment' }));
    await waitFor(() => {
      expect(sent(adoptHintRoute)).toHaveLength(1);
    });
    const [options] = sent(adoptHintRoute);
    expect(options?.body).toEqual({ body: 'Please widen door D1.', lang: 'en' });
    expect(options?.ifMatch).toBe(3);
    expect(options?.idempotencyKey).toEqual(expect.any(String));
  });

  it('lets_the_sender_ask_on_a_draft_and_mark_their_hint_dealt_with', async () => {
    const user = userEvent.setup();
    const { sent } = await open({ record: DRAFT, hints: [hint({ audience: 'uploader' })] });
    const hints = await card();
    await user.click(hints.getByRole('button', { name: 'Ask for hints' }));
    await waitFor(() => {
      expect(sent(requestHintRunsRoute)[0]?.body).toEqual({ mode: 'pre_submission' });
    });
    expect(hints.queryByRole('button', { name: 'Use as comment' })).not.toBeInTheDocument();
    await user.click(await hints.findByRole('button', { name: 'Mark dealt with' }));
    await waitFor(() => {
      expect(sent(addressHintRoute)[0]?.ifMatch).toBe(3);
    });
  });

  it('says_why_when_the_files_could_not_be_read', async () => {
    const user = userEvent.setup();
    await open({
      record: DRAFT,
      hints: [],
      runs: [{ ...run, status: 'unavailable', unavailableReason: 'budget' }],
    });
    const hints = await card();
    await user.click(hints.getByRole('button', { name: 'Ask for hints' }));
    expect(await hints.findByRole('alert')).toHaveTextContent('budget');
  });

  it('sends_a_wrong_verdict_with_a_reason_from_the_list', async () => {
    const user = userEvent.setup();
    const { sent } = await open();
    const hints = await card();
    await user.click(await hints.findByRole('button', { name: 'Wrong' }));
    await user.selectOptions(hints.getByRole('combobox'), 'wrong_clause');
    await user.click(hints.getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(sent(giveHintFeedbackRoute)[0]?.body).toEqual({
        verdict: 'wrong',
        reasonCode: 'wrong_clause',
      });
    });
  });

  it('is_not_there_where_the_hints_are_off_or_may_not_be_seen', async () => {
    const off = await open({ hints: 'off' });
    await waitFor(() => {
      expect(off.sent(listHintsRoute)).toHaveLength(1);
    });
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'AI hints' })).not.toBeInTheDocument();
    });
  });

  it.each([
    ['the module is switched off', { disabledModules: ['hints'] }],
    ['the role may not see hints', { permissions: ['submittal:view'] }],
  ])('asks_the_server_nothing_when_%s', async (_why, server) => {
    const { sent } = await open(server);
    expect(screen.queryByRole('region', { name: 'AI hints' })).not.toBeInTheDocument();
    expect(sent(listHintsRoute)).toHaveLength(0);
  });

  it('reads_in_arabic', async () => {
    await open({ language: 'ar' });
    const hints = await card('تلميحات الذكاء الاصطناعي');
    expect(await hints.findByRole('button', { name: 'استخدمه تعليقًا' })).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});

const PROJECT_ID = TEST_PROJECT.projectId;

async function openSettings(
  permissions = ['hint_settings:view', 'hint_settings:edit'],
  language: 'en' | 'ar' = 'en',
) {
  const call = vi.fn((route: RouteContract): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    switch (route.operationId) {
      case getHintSettingsRoute.operationId:
      case putHintSettingsRoute.operationId:
        return ok({
          enabled: false,
          maxClass: 'S1',
          retentionDays: 0,
          monthlyBudgetMicroUsd: 0,
          acceptedStatementVersion: null,
          statementVersion: '2027-01',
          processingLocation: 'outside the UAE',
          governmentLocked: false,
          rowVersion: 2,
        });
      case listHintChecksRoute.operationId:
      case putHintCheckRoute.operationId:
        return ok({
          data: [
            {
              checkId: 'R1-01',
              title: 'Exit width',
              titleAr: 'عرض المخرج',
              state: 'suppressed',
              reason: 'auto_feedback',
              changedAt: '2027-01-02T08:00:00.000Z',
            },
            {
              checkId: 'R1-02',
              title: 'Stair width',
              titleAr: 'عرض الدرج',
              state: 'killed',
              reason: 'manual',
              changedAt: '2027-01-02T09:00:00.000Z',
            },
          ],
        });
      case getHintProjectSettingsRoute.operationId:
      case putHintProjectSettingsRoute.operationId:
        return ok({
          projectId: PROJECT_ID,
          enabled: false,
          guestTermsConfirmed: false,
          rowVersion: 4,
        });
      case listRegisteredProjectsRoute.operationId:
        return ok({
          data: [{ id: PROJECT_ID, name: 'Tower A', code: 'TWA' }],
          page: { limit: 100, nextCursor: null },
        });
      default:
        return Promise.reject(new Error(`unexpected ${route.operationId}`));
    }
  });
  await renderApp({
    path: '/ai-hints',
    user: testUser({ companyPermissions: permissions }),
    apiClient: { call, file: vi.fn() } as unknown as ApiClient,
    language,
  });
  await screen.findByRole('heading', { level: 1 });
  const sent = (route: RouteContract) =>
    (call.mock.calls as unknown as [RouteContract, CallOptions][])
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { sent };
}

describe('the checks', () => {
  it('says_why_a_check_is_off_and_switches_it_back_on', async () => {
    const user = userEvent.setup();
    const { sent } = await openSettings();
    expect(await screen.findByText('Switched off by the answers it got.')).toBeInTheDocument();
    expect(screen.getByText('Stopped: its hints are hidden.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /hide its hints: Stair width/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Stop and hide its hints: Exit width' }));
    await waitFor(() => {
      expect(sent(putHintCheckRoute)[0]).toMatchObject({ body: { state: 'killed' } });
    });
    await user.click(screen.getByRole('button', { name: 'Turn on: Exit width' }));
    await waitFor(() => {
      expect(sent(putHintCheckRoute)[1]).toMatchObject({
        params: { checkId: 'R1-01' },
        body: { state: 'on' },
      });
    });
    expect(await seriousViolations()).toEqual([]);
  });

  it('names_the_checks_in_arabic_on_an_arabic_page', async () => {
    await openSettings(['hint_settings:view'], 'ar');
    expect(await screen.findByText('عرض المخرج')).toBeInTheDocument();
    expect(screen.queryByText('Exit width')).not.toBeInTheDocument();
  });

  it('offers_no_switch_to_one_who_may_only_look', async () => {
    await openSettings(['hint_settings:view']);
    expect(await screen.findByText('Exit width')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Exit width/ })).not.toBeInTheDocument();
  });
});

describe('switching the hints on', () => {
  it('asks_for_a_budget_before_hints_go_on_and_sends_the_accepted_statement', async () => {
    const user = userEvent.setup();
    const { sent } = await openSettings();
    await user.click(await screen.findByRole('checkbox', { name: 'I accept this statement' }));
    await user.click(screen.getByRole('checkbox', { name: 'Hints are on' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Enter an amount above zero.')).toBeInTheDocument();
    expect(sent(putHintSettingsRoute)).toHaveLength(0);

    const budget = screen.getByRole('spinbutton', { name: 'Monthly budget (US dollars)' });
    await user.clear(budget);
    await user.type(budget, '12.5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(putHintSettingsRoute)).toHaveLength(1);
    });
    expect(sent(putHintSettingsRoute)[0]).toMatchObject({
      ifMatch: 2,
      body: { enabled: true, monthlyBudgetMicroUsd: 12_500_000, acceptStatementVersion: '2027-01' },
    });
    expect(await seriousViolations()).toEqual([]);
  });

  it('turns_a_project_on_only_after_the_guests_terms_are_confirmed', async () => {
    const user = userEvent.setup();
    const { sent } = await openSettings();
    const turnOn = await screen.findByRole('button', { name: 'Turn on: Tower A' });
    expect(turnOn).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /companies invited/ }));
    await user.click(turnOn);
    await waitFor(() => {
      expect(sent(putHintProjectSettingsRoute)[0]).toMatchObject({
        ifMatch: 4,
        body: { enabled: true, guestTermsConfirmed: true },
      });
    });
  });

  it('gives_a_reader_no_way_to_change_anything', async () => {
    await openSettings(['hint_settings:view']);
    expect(await screen.findByRole('checkbox', { name: 'Hints are on' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Turn on/ })).not.toBeInTheDocument();
  });
});
