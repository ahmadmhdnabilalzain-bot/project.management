import {
  saveFormValuesRoute,
  submitFormRoute,
  type RouteContract,
  formSignatureChallengeResponseSchema,
  formSubmissionDetailSchema,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  challenge,
  fakeForms,
  PLACE_ID,
  submission,
  SUBMISSION_ID,
  type FakeForms,
} from '../../test/fake-forms';
import { renderApp } from '../../test/render-app';

const BASE = `/projects/${TEST_PROJECT.projectId}/forms`;
const PERMISSIONS = [
  'form_submission:view',
  'form_submission:create',
  'form_submission:edit',
  'form_submission:submit',
  'attachment:add',
];

async function open(
  path: string,
  server: FakeForms = {},
  { language = 'en' }: { readonly language?: 'en' | 'ar' } = {},
) {
  const fake = fakeForms(server);
  const app = await renderApp({ path, permissions: PERMISSIONS, language, apiClient: fake.client });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

describe('the fake server', () => {
  it('answers_as_the_contracts_say', () => {
    expect(() => formSubmissionDetailSchema.parse(submission())).not.toThrow();
    expect(() => formSignatureChallengeResponseSchema.parse(challenge())).not.toThrow();
  });
});

describe('the forms of a project', () => {
  it('lists_them_by_number_and_offers_to_fill_one_in', async () => {
    await open(BASE);
    const link = await screen.findByRole('link', { name: 'FRM-TWR-0001' });
    expect(link.getAttribute('href')).toBe(`${BASE}/${SUBMISSION_ID}`);
    expect(screen.getByRole('link', { name: 'Fill in a form' })).toBeTruthy();
  });

  it('starts_the_chosen_form_and_opens_it', async () => {
    const user = userEvent.setup();
    const { router } = await open(`${BASE}/new`);
    await user.click(await screen.findByRole('button', { name: 'Weekly housekeeping' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${BASE}/${SUBMISSION_ID}`);
    });
  });
});

describe('filling in a form', () => {
  const form = `${BASE}/${SUBMISSION_ID}`;

  it('saves_a_half_filled_draft_on_the_version_it_read', async () => {
    const user = userEvent.setup();
    const { sent } = await open(form);
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'Blocked.');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved')).toBeTruthy();
    expect(sent(saveFormValuesRoute)[0]).toMatchObject({
      ifMatch: 1,
      body: { values: { walkways: { value: 'no', note: 'Blocked.' } } },
    });
  });

  it('saves_then_shows_what_is_signed_and_submits_it_with_the_mark', async () => {
    const user = userEvent.setup();
    const { sent } = await open(form);
    await user.selectOptions(await screen.findByRole('combobox', { name: /Area/ }), PLACE_ID);
    await user.click(screen.getByRole('radio', { name: 'Yes' }));
    await user.click(screen.getByRole('button', { name: 'Sign and submit' }));

    const dialog = await screen.findByRole('dialog', { name: 'Sign and submit' });
    expect(within(dialog).getByText('I certify this record.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Sign' }));
    expect(within(dialog).getByText('Add your mark to sign.')).toBeTruthy();
    expect(sent(submitFormRoute)).toHaveLength(0);

    await user.type(within(dialog).getByRole('textbox'), 'Dev User');
    await user.click(within(dialog).getByRole('button', { name: 'Sign' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent(submitFormRoute)[0]).toMatchObject({
      ifMatch: 2,
      body: { signature: { mark: { kind: 'typed' } } },
    });
    expect(await screen.findByRole('button', { name: 'Correct this form' })).toBeTruthy();
  });

  it('shows_a_submitted_form_as_text_with_nothing_to_change', async () => {
    await open(form, {
      record: submission({
        status: 'submitted',
        revisionNo: 1,
        values: { area: { lbsNodeId: PLACE_ID }, walkways: { value: 'yes' } },
        isMine: false,
      }),
    });
    expect(await screen.findByText('B1 · Block 1')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Correct this form' })).toBeNull();
  });

  it('asks_for_a_note_only_where_there_is_something_to_explain', async () => {
    const user = userEvent.setup();
    const { sent } = await open(form);
    await user.click(await screen.findByRole('radio', { name: 'Yes' }));
    expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'No' }));
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'Blocked.');
    await user.click(screen.getByRole('radio', { name: 'Not applicable' }));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved')).toBeTruthy();
    expect(sent(saveFormValuesRoute)[0]).toMatchObject({
      body: { values: { walkways: { value: 'na', note: 'Blocked.' } } },
    });
  });

  it('reads_in_arabic', async () => {
    await open(form, {}, { language: 'ar' });
    expect(await screen.findByRole('radio', { name: 'لا ينطبق' })).toBeTruthy();
  });
});
