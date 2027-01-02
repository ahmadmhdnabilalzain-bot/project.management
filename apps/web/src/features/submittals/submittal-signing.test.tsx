import {
  createSignatureChallengeRoute,
  decideWorkflowStepRoute,
  listSubmittalSignaturesRoute,
  type RouteContract,
  type SignatureChallengeResponse,
  type SubmittalSignature,
} from '@pm/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_ORGANISATION_ID, TEST_PROJECT } from '../../test/fake-api';
import {
  challenge,
  fakeSubmittals,
  reviewStep,
  submittal,
  type FakeSubmittals,
} from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';
import { sha256Hex } from './signing/mark';

vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const REGISTER = `/projects/${TEST_PROJECT.projectId}/document-control/submittals`;
const RECORD = `${REGISTER}/${submittal().id}`;

const TO_SIGN = submittal({
  reviewSteps: [
    reviewStep({
      signatureRequired: true,
      choices: [
        { outcome: 'approved', outcomeCode: 'A', commentRequired: false },
        { outcome: 'approved_with_comments', outcomeCode: 'B', commentRequired: true },
        { outcome: 'revise_and_resubmit', outcomeCode: 'C', commentRequired: true },
      ],
    }),
  ],
});

async function open(server: FakeSubmittals = {}, language: 'en' | 'ar' = 'en') {
  const submittals = fakeSubmittals({ records: [TO_SIGN], ...server });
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
  return { ...app, sent, submittals };
}

/** Chooses C with its reason and asks to review and sign. */
async function prepareReturn(reason = 'Add the slip test report.') {
  await userEvent.click(screen.getByRole('radio', { name: /C · Revise and resubmit/ }));
  await userEvent.type(screen.getByRole('textbox', { name: /Reason/ }), reason);
  await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
}

const signingDialog = () => screen.findByRole('dialog', { name: 'Sign your decision' });

const RETURNED = challenge({
  title: { en: 'Porcelain floor tile', ar: 'بلاط بورسلان' },
  outcome: 'revise_and_resubmit',
  comment: 'Add the slip test report (as the server keeps it).',
  intent: {
    code: 'return_record',
    version: 1,
    textEn: 'I do not approve this record.',
    textAr: 'لا أوافق على هذا السجل.',
  },
});

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('signing a decision', () => {
  it('offers_signing_instead_of_recording_on_a_step_that_needs_a_signature', async () => {
    await open();
    await screen.findByRole('button', { name: 'Review and sign' });
    expect(screen.queryByRole('button', { name: 'Record decision' })).not.toBeInTheDocument();
  });

  it('asks_for_the_decision_as_chosen_against_the_record_version_read', async () => {
    const { sent } = await open({ signing: RETURNED });
    await prepareReturn();
    await signingDialog();
    expect(sent(createSignatureChallengeRoute)[0]).toMatchObject({
      ifMatch: TO_SIGN.rowVersion,
      keepsInput: true,
      body: {
        recordType: 'submittal',
        recordId: TO_SIGN.id,
        stepId: TO_SIGN.reviewSteps[0]?.stepId,
        intentCode: 'return_record',
        outcome: 'revise_and_resubmit',
        comment: 'Add the slip test report.',
      },
    });
  });

  it('shows_what_the_server_returned_to_be_signed', async () => {
    await open({ signing: RETURNED });
    await prepareReturn();
    const dialog = await signingDialog();
    for (const words of [
      'MT-MAS-AR-014',
      'Revision 1',
      'C · Revise and resubmit',
      'Add the slip test report (as the server keeps it).',
      'tile-data-sheet.pdf',
      'Data sheet',
      'I do not approve this record.',
      'Layla Haddad',
      'Resident engineer',
    ]) {
      expect(dialog).toHaveTextContent(words);
    }
  });

  it('calls_the_main_file_of_a_method_statement_by_that_name', async () => {
    const first = RETURNED.files[0];
    if (!first) throw new Error('the challenge has no file');
    await open({
      records: [{ ...TO_SIGN, kind: 'method_statement' }],
      signing: { ...RETURNED, files: [{ ...first, role: 'primary' }] },
    });
    await prepareReturn();
    const dialog = await signingDialog();
    expect(dialog).toHaveTextContent('Main document');
    expect(dialog).not.toHaveTextContent('Drawing');
  });

  it('sends_the_decision_and_the_signature_in_one_request', async () => {
    const { sent } = await open({ signing: RETURNED });
    await prepareReturn();
    const dialog = await signingDialog();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Your name' }), 'L. Haddad');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign and record' }));
    await screen.findByText(/Decision recorded/);
    expect(sent(decideWorkflowStepRoute)).toHaveLength(1);
    expect(sent(decideWorkflowStepRoute)[0]).toMatchObject({
      ifMatch: TO_SIGN.reviewSteps[0]?.rowVersion,
      keepsInput: true,
      body: {
        outcome: 'revise_and_resubmit',
        comment: 'Add the slip test report (as the server keeps it).',
        signature: {
          challengeId: RETURNED.challengeId,
          localeShown: 'en',
          mark: { kind: 'typed', sha256: await sha256Hex(new TextEncoder().encode('L. Haddad')) },
          client: { platformClass: 'desktop' },
        },
      },
    });
    expect(Object.keys(sessionStorage).filter((key) => key.startsWith('pm.signing.'))).toEqual([]);
  });

  it('signs_with_the_marks_shown_and_sends_their_digest', async () => {
    const stepDrafts = { marks: 2, comments: 0, digest: 'a'.repeat(64) };
    const { sent } = await open({ signing: RETURNED, stepDrafts });
    await prepareReturn();
    const dialog = await signingDialog();
    expect(dialog).toHaveTextContent('Sent with this decision: 2 marks');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Your name' }), 'L. Haddad');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign and record' }));
    await screen.findByText(/Decision recorded/);
    expect(sent(decideWorkflowStepRoute)[0]?.body).toMatchObject({ reviewDrafts: stepDrafts });
  });

  it('asks_for_nothing_to_sign_while_a_note_is_only_on_this_computer', async () => {
    const person = `0190c7a1-0000-7000-8000-000000000001:${TEST_ORGANISATION_ID}`;
    const key = `pm.markup-note:${person}:${TO_SIGN.revisionId}`;
    sessionStorage.setItem(key, JSON.stringify({ kind: 'comment', value: 'Typed', anchor: {} }));
    const { sent } = await open({ signing: RETURNED });
    await prepareReturn();
    expect(await screen.findByText(/are not saved yet/)).toBeVisible();
    expect(sent(createSignatureChallengeRoute)).toHaveLength(0);
  });

  it('asks_for_the_comments_of_an_approval_with_comments_before_anything_is_signed', async () => {
    const { sent } = await open();
    await userEvent.click(screen.getByRole('radio', { name: /B · / }));
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    const comments = screen.getByRole('textbox', { name: /Comments for the contractor/ });
    expect(comments).toBeRequired();
    expect(comments).toHaveAccessibleDescription('Write your comments for the contractor.');
    expect(sent(createSignatureChallengeRoute)).toHaveLength(0);
  });

  it('does_not_sign_without_a_mark', async () => {
    const { sent } = await open();
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    const dialog = await signingDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign and record' }));
    expect(dialog).toHaveTextContent('Type your name, or draw your mark.');
    expect(sent(decideWorkflowStepRoute)).toHaveLength(0);
  });

  it('goes_back_without_losing_anything', async () => {
    await open({ signing: RETURNED });
    await prepareReturn();
    const dialog = await signingDialog();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Your name' }), 'L. Haddad');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('dialog', { name: 'Sign your decision' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Reason/ })).toHaveValue(
      'Add the slip test report.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    expect(within(await signingDialog()).getByRole('textbox', { name: 'Your name' })).toHaveValue(
      'L. Haddad',
    );
  });

  it('keeps_the_decision_across_a_sign_in', async () => {
    const first = await open({
      failOnce: {
        [createSignatureChallengeRoute.operationId]: [
          refusal(401, 'STEP_UP_REQUIRED', createSignatureChallengeRoute.operationId),
        ],
      },
    });
    await prepareReturn();
    // The browser leaves for the sign-in page and comes back to a new page.
    first.unmount();
    await open();
    expect(screen.getByRole('radio', { name: /C · Revise and resubmit/ })).toBeChecked();
    expect(screen.getByRole('textbox', { name: /Reason/ })).toHaveValue(
      'Add the slip test report.',
    );
    expect(screen.getByText('Your decision is kept. Continue to review and sign.')).toBeVisible();
  });

  it('shows_no_one_the_decision_another_person_typed', async () => {
    const first = await open();
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    first.unmount();
    const key = Object.keys(sessionStorage).find((name) => name.startsWith('pm.signing.')) ?? '';
    const kept = JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, unknown>;
    sessionStorage.setItem(key, JSON.stringify({ ...kept, identityId: 'somebody-else' }));
    await open();
    expect(screen.getByRole('radio', { name: /A · Approved/ })).not.toBeChecked();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it.each([
    ['SIGNATURE_CHALLENGE_EXPIRED', 422, 'This took too long'],
    ['SIGNATURE_CHALLENGE_USED', 422, 'This took too long'],
    ['NOT_FOUND', 404, 'This took too long'],
    ['STEP_UP_REQUIRED', 401, 'confirm it’s you'],
    ['STEP_NOT_OPEN', 409, 'already decided'],
    ['STALE_VERSION', 409, 'changed while you were signing'],
    ['RATE_LIMITED', 429, 'Wait a minute'],
    ['SIGNATURE_KEY_UNAVAILABLE', 503, 'Signing is not available'],
    ['SUBMITTAL_COPY_NOT_READY', 422, 'still being prepared'],
    ['SUBMITTAL_COPY_REFUSED', 422, 'cannot be prepared'],
  ])('says_what_to_do_after_%s', async (code, status, words) => {
    const route = decideWorkflowStepRoute.operationId;
    await open({ failOnce: { [route]: [refusal(status, code, route)] } });
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    const dialog = await signingDialog();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Your name' }), 'L. Haddad');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign and record' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(words);
  });

  it('sends_the_same_request_again_when_the_answer_was_lost', async () => {
    const route = decideWorkflowStepRoute.operationId;
    const lost = new ApiError({ code: 'API_TIMEOUT', operation: route, message: 'timed out' });
    const { sent } = await open({ failOnce: { [route]: [lost] } });
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    const dialog = await signingDialog();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Your name' }), 'L. Haddad');
    const sign = within(dialog).getByRole('button', { name: 'Sign and record' });
    await userEvent.click(sign);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('could not confirm');
    await userEvent.click(sign);
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)).toHaveLength(2);
    });
    const [first, second] = sent(decideWorkflowStepRoute);
    expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
    expect(second?.body).toEqual(first?.body);
  });

  it('speaks_arabic_with_the_statement_in_arabic', async () => {
    const { sent } = await open({}, 'ar');
    await userEvent.click(screen.getByRole('radio', { name: /A · معتمد/ }));
    await userEvent.click(screen.getByRole('button', { name: 'المراجعة والتوقيع' }));
    const dialog = await screen.findByRole('dialog', { name: 'وقّعوا قراركم' });
    expect(dialog).toHaveTextContent('أوافق على هذا السجل نيابةً عن جهتي.');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'اسمكم' }), 'ليلى');
    await userEvent.click(within(dialog).getByRole('button', { name: 'وقّعوا وسجّلوا' }));
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)[0]?.body).toMatchObject({
        signature: { localeShown: 'ar' },
      });
    });
  });

  it('has_no_serious_accessibility_fault', async () => {
    await open({ signing: RETURNED });
    await prepareReturn();
    await signingDialog();
    expect(await seriousViolations()).toEqual([]);
  });
});

const draftKeys = () => Object.keys(sessionStorage).filter((key) => key.startsWith('pm.signing.'));

/** A request to sign that the server has not answered yet. */
function held(app: Awaited<ReturnType<typeof open>>) {
  const answer: { give: (shown: SignatureChallengeResponse) => void } = { give: () => undefined };
  const real = app.submittals.call.getMockImplementation();
  app.submittals.call.mockImplementation((route, options) =>
    route.operationId === createSignatureChallengeRoute.operationId
      ? new Promise((resolve) => {
          answer.give = (shown) => {
            resolve({ status: 201, data: shown });
          };
        })
      : (real?.(route, options) ?? Promise.reject(new Error('unanswered'))),
  );
  return answer;
}

describe('what is shown is what is signed', () => {
  it('locks_the_choice_and_the_reason_while_the_server_is_asked', async () => {
    const app = await open();
    const server = held(app);
    await prepareReturn();
    expect(screen.getByRole('radio', { name: /A · Approved/ })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: /Reason/ })).toBeDisabled();
    server.give(RETURNED);
    await signingDialog();
  });

  it('says_and_sends_the_decision_the_server_fixed', async () => {
    const { sent } = await open({ signing: RETURNED });
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    const dialog = await signingDialog();
    expect(dialog).toHaveTextContent('C · Revise and resubmit');
    expect(dialog).not.toHaveTextContent('A · Approved');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Your name' }), 'L. Haddad');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign and record' }));
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)[0]?.body).toMatchObject({
        outcome: 'revise_and_resubmit',
      });
    });
  });

  it('shows_the_sealed_title_and_tells_two_files_of_one_name_apart', async () => {
    const [file] = challenge().files;
    if (!file) throw new Error('No file.');
    await open({
      signing: challenge({
        title: { en: 'Porcelain floor tile', ar: null },
        files: [
          file,
          {
            ...file,
            documentVersionId: '0190c7a1-0000-7000-8000-00000000a002',
            sha256: `c0ffee12${'d'.repeat(56)}`,
          },
        ],
      }),
    });
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    const dialog = await signingDialog();
    for (const words of ['Porcelain floor tile', 'c0ffee12', 'bbbbbbbb']) {
      expect(dialog).toHaveTextContent(words);
    }
  });

  it('asks_for_a_new_request_when_shown_again', async () => {
    const route = decideWorkflowStepRoute.operationId;
    const { sent } = await open({
      failOnce: { [route]: [refusal(422, 'SIGNATURE_CHALLENGE_EXPIRED', route)] },
    });
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    const dialog = await signingDialog();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Your name' }), 'L. Haddad');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign and record' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Show it again' }));
    await waitFor(() => {
      expect(sent(createSignatureChallengeRoute)).toHaveLength(2);
    });
  });
});

describe('the date to send it again', () => {
  // The dates below are written out, so the day they are read on is fixed too.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T06:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is_offered_seven_days_on_with_an_answer_that_sends_back_and_is_what_gets_asked', async () => {
    const { sent } = await open({
      signing: challenge({ ...RETURNED, resubmissionDueOn: '2027-05-03' }),
    });
    await userEvent.click(screen.getByRole('radio', { name: /C · Revise and resubmit/ }));
    const field = screen.getByLabelText(/Send again by/);
    expect(field).toHaveValue(
      new Date(Date.now() + (7 * 24 + 4) * 3_600_000).toISOString().slice(0, 10),
    );
    fireEvent.change(field, { target: { value: '2027-05-03' } });
    await userEvent.type(screen.getByRole('textbox', { name: /Reason/ }), 'Add it.');
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    const dialog = await signingDialog();
    expect(sent(createSignatureChallengeRoute)[0]?.body).toMatchObject({
      resubmissionDueOn: '2027-05-03',
    });
    expect(dialog).toHaveTextContent('Send again by 3 May 2027');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Your name' }), 'L. Haddad');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign and record' }));
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)[0]?.body).toMatchObject({
        resubmissionDueOn: '2027-05-03',
      });
    });
  });

  it('is_not_asked_with_an_approval', async () => {
    await open();
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    expect(screen.queryByLabelText(/Send again by/)).not.toBeInTheDocument();
  });

  it('must_be_after_today', async () => {
    const { sent } = await open();
    await userEvent.click(screen.getByRole('radio', { name: /C · Revise and resubmit/ }));
    fireEvent.change(screen.getByLabelText(/Send again by/), { target: { value: '2020-01-01' } });
    await userEvent.type(screen.getByRole('textbox', { name: /Reason/ }), 'Add it.');
    await userEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    expect(await screen.findByText('Choose a date after today.')).toBeVisible();
    expect(sent(createSignatureChallengeRoute)).toHaveLength(0);
  });
});

describe('what was typed and not signed', () => {
  it('is_not_shown_to_the_same_person_in_another_company', async () => {
    const first = await open();
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    first.unmount();
    const [key = ''] = draftKeys();
    const kept = JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, unknown>;
    sessionStorage.setItem(key, JSON.stringify({ ...kept, organisationId: 'another-company' }));
    await open();
    expect(screen.getByRole('radio', { name: /A · Approved/ })).not.toBeChecked();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('leaves_with_the_person_at_sign_out', async () => {
    const app = await open();
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    expect(draftKeys()).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: /Dev User/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(app.assign).toHaveBeenCalledWith('/signed-out');
    });
    expect(draftKeys()).toEqual([]);
  });

  it('leaves_when_the_session_is_ended_for_the_person', async () => {
    const app = await open();
    await userEvent.click(screen.getByRole('radio', { name: /A · Approved/ }));
    expect(draftKeys()).toHaveLength(1);
    app.api.state.user = 'revoked';
    app.onUnauthorized(refusal(401, 'SESSION_REVOKED', 'getSubmittal'));
    await waitFor(() => {
      expect(app.assign).toHaveBeenCalledWith('/signed-out?reason=revoked');
    });
    expect(draftKeys()).toEqual([]);
  });
});

const SIGNED: SubmittalSignature = {
  signatureId: '0190c7a1-0000-7000-8000-000000000051',
  stepId: reviewStep().stepId,
  revisionNo: 1,
  outcome: 'approved',
  signerName: 'Layla Haddad',
  roleKey: 'resident_engineer',
  organisationId: '0190c7a1-0000-7000-8000-00000000000b',
  organisationName: 'Gulf Design',
  signedAt: '2026-12-14T09:30:00.000Z',
  verdict: 'valid',
};

const ANSWERED = submittal({
  state: 'approved',
  outcome: 'approved',
  outcomeCode: 'A',
  reviewSteps: [
    reviewStep({
      signatureRequired: true,
      status: 'decided',
      outcome: 'approved',
      outcomeCode: 'A',
      decidedAt: '2026-12-14T09:30:00.000Z',
    }),
  ],
});

describe('the signatures of a submittal', () => {
  it('says_who_signed_in_which_role_when_and_whether_it_holds', async () => {
    await open({ records: [ANSWERED], signatures: [SIGNED] });
    const card = await screen.findByRole('region', { name: 'Signatures' });
    for (const words of ['Layla Haddad', 'Resident engineer', 'Gulf Design', '14 Dec 2026']) {
      expect(card).toHaveTextContent(words);
    }
    expect(card).toHaveTextContent('Valid');
    expect(card).toHaveTextContent('Checked against the platform’s records.');
  });

  it.each([
    ['invalid', 'Does not check out'],
    ['indeterminate', 'Could not be checked'],
    ['superseded', 'Replaced'],
    ['revoked', 'Withdrawn'],
  ] as const)('never_calls_a_%s_signature_valid', async (verdict, words) => {
    await open({ records: [ANSWERED], signatures: [{ ...SIGNED, verdict }] });
    const card = await screen.findByRole('region', { name: 'Signatures' });
    expect(card).toHaveTextContent(words);
    expect(within(card).queryByText('Valid')).not.toBeInTheDocument();
  });

  it('asks_for_none_while_no_signed_step_is_decided', async () => {
    const { sent } = await open();
    await screen.findByRole('button', { name: 'Review and sign' });
    expect(sent(listSubmittalSignaturesRoute)).toHaveLength(0);
  });
});
