import {
  authorityChoicesSchema,
  authorityGateListSchema,
  authorityPenaltyAmountSchema,
  authorityPenaltySchema,
  authorityRequirementSchema,
  authorityVisitDetailSchema,
  type AuthorityPenalty,
  type AuthorityRequirement,
  type AuthorityVisitDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  AMOUNT,
  AUTHORITY_CHOICES,
  GATES,
  penalty,
  requirement,
  visit,
} from '../../test/fake-authority';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/authorities`;

function server({
  record = requirement(),
  rows = [record],
  inspection = visit(),
  penalties = [] as AuthorityPenalty[],
  mayCreate = true,
}: {
  record?: AuthorityRequirement;
  rows?: AuthorityRequirement[];
  inspection?: AuthorityVisitDetail;
  penalties?: AuthorityPenalty[];
  mayCreate?: boolean;
} = {}) {
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const answers: Readonly<Record<string, unknown>> = {
      getAuthorityChoices: AUTHORITY_CHOICES,
      listAuthorityRequirements: { items: rows, mayRefresh: false },
      getAuthorityRequirement: record,
      patchAuthorityRequirement: record,
      acceptAuthorityDocument: record,
      listAuthorityGates: GATES,
      listAuthorityVisits: { items: [inspection], mayCreate, nextCursor: null },
      getAuthorityVisit: inspection,
      holdAuthorityVisit: inspection,
      listAuthorityPenalties: { items: penalties, mayCreate: false },
      getAuthorityPenaltyAmount: AMOUNT,
    };
    return Promise.resolve({ status: 200, data: answers[route.operationId] });
  });
  return { client: { call } as unknown as ApiClient, call };
}

const sent = (call: ReturnType<typeof server>['call'], operation: string) =>
  call.mock.calls
    .filter(([route]) => route.operationId === operation)
    .map(([, options]) => options);

const open = (path: string, fake: ReturnType<typeof server>, language?: 'ar') =>
  renderApp({ path, apiClient: fake.client, ...(language ? { language } : {}) });

const OLDER = '6f1c9a52-1d0b-4f3e-9a3a-2b0c8f1d4e77';
const onRequirement = `${REGISTER}/requirements/${requirement().id}`;
const onVisit = `${REGISTER}/visits/${visit().id}`;

describe('the fake authority records', () => {
  it('are_what_the_contract_says', () => {
    authorityChoicesSchema.strict().parse(AUTHORITY_CHOICES);
    authorityRequirementSchema.strict().parse(requirement());
    authorityGateListSchema.strict().parse(GATES);
    authorityVisitDetailSchema.strict().parse(visit());
    authorityPenaltySchema.strict().parse(penalty());
    authorityPenaltyAmountSchema.strict().parse(AMOUNT);
  });
});

describe('the authority register', () => {
  it('shows_the_gate_who_obtains_and_that_its_rules_are_not_all_verified', async () => {
    await open(REGISTER, server());
    expect(await screen.findByRole('link', { name: 'Building permit' })).toBeInTheDocument();
    expect(await screen.findByText('Blocked')).toBeInTheDocument();
    expect(screen.getByText('Some rules of this stage are not verified.')).toBeInTheDocument();
    expect(await screen.findByText('Gulf Build')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
  });

  it('is_in_arabic_with_the_arabic_title', async () => {
    await open(REGISTER, server(), 'ar');
    expect(await screen.findByRole('link', { name: 'رخصة البناء' })).toBeInTheDocument();
  });
});

describe('a requirement', () => {
  it('never_states_an_unchecked_rule_as_a_fact', async () => {
    await open(onRequirement, server());
    expect(await screen.findByRole('link', { name: 'Demo building code' })).toBeInTheDocument();
    expect(screen.getByText(/not verified/i)).toBeInTheDocument();
  });

  it('offers_only_what_the_server_allows', async () => {
    await open(onRequirement, server());
    expect(await screen.findByRole('button', { name: 'File a document' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask for a waiver' })).not.toBeInTheDocument();
  });

  it('asks_why_before_saying_it_does_not_apply', async () => {
    const fake = server();
    const user = userEvent.setup();
    await open(onRequirement, fake);
    await user.click(await screen.findByRole('button', { name: 'It does not apply' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('Fill this in.')).toBeInTheDocument();
    expect(sent(fake.call, 'patchAuthorityRequirement')).toEqual([]);
    await user.type(within(dialog).getByLabelText('Reason'), 'No basement.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(fake.call, 'patchAuthorityRequirement')).toHaveLength(1);
    });
    expect(sent(fake.call, 'patchAuthorityRequirement')[0]).toMatchObject({
      ifMatch: 3,
      body: { applicability: 'not_applicable', applicabilityReason: 'No basement.' },
    });
  });
});

describe('a visit', () => {
  it('does_not_ask_for_an_amount_it_may_not_read', async () => {
    const fake = server({ penalties: [penalty()] });
    await open(onVisit, fake);
    expect(await screen.findByText('An amount is on record.')).toBeInTheDocument();
    expect(sent(fake.call, 'getAuthorityPenaltyAmount')).toEqual([]);
    expect(screen.queryByText(/73,519/)).not.toBeInTheDocument();
  });

  it('shows_the_amount_to_who_may_read_it', async () => {
    await open(onVisit, server({ penalties: [penalty({ readAmount: true })] }));
    expect(await screen.findByText(/73,519\.12/)).toBeInTheDocument();
  });

  it('offers_to_mark_a_comment_done_and_not_to_confirm_it', async () => {
    await open(onVisit, server());
    expect(await screen.findByRole('button', { name: 'Mark as done' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record the result' })).not.toBeInTheDocument();
  });

  it('records_that_the_visit_happened_against_the_version_read', async () => {
    const may = { ...visit().may, markHeld: true };
    const fake = server({ inspection: visit({ status: 'scheduled', result: null, may }) });
    const user = userEvent.setup();
    await open(onVisit, fake);
    await user.click(await screen.findByRole('button', { name: 'The visit happened' }));
    await waitFor(() => {
      expect(sent(fake.call, 'holdAuthorityVisit')).toHaveLength(1);
    });
    expect(sent(fake.call, 'holdAuthorityVisit')[0]).toMatchObject({ ifMatch: 5 });
  });

  it('asks_for_a_comment_once_the_visit_failed', async () => {
    const may = { ...visit().may, recordResult: true };
    const fake = server({ inspection: visit({ status: 'held', result: null, may }) });
    const user = userEvent.setup();
    await open(onVisit, fake);
    await user.click(await screen.findByRole('button', { name: 'Record the result' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Comment 1')).not.toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('Result'), 'failed');
    expect(within(dialog).getByLabelText('Comment 1')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getAllByText('Fill this in.').length).toBeGreaterThanOrEqual(4);
  });
});

describe('the list of visits', () => {
  it('offers_a_new_visit_only_where_the_server_says_so', async () => {
    await open(`${REGISTER}/visits`, server({ mayCreate: false }));
    expect(await screen.findByRole('link', { name: 'AIN-CT1-0001' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New visit' })).not.toBeInTheDocument();
  });

  it('reads_on_to_the_older_visits_where_the_server_has_more', async () => {
    const fake = server();
    const answer = fake.call.getMockImplementation();
    if (!answer) throw new Error('The fake answers nothing.');
    fake.call.mockImplementation((route: RouteContract, options?: unknown) => {
      if (route.operationId !== 'listAuthorityVisits') return answer(route, options);
      const { query } = options as { query: { cursor?: string } };
      const first = query.cursor === undefined;
      const item = first ? visit() : visit({ id: OLDER, ref: 'AIN-CT1-0000' });
      return Promise.resolve({
        status: 200,
        data: { items: [item], mayCreate: false, nextCursor: first ? 'older' : null },
      });
    });
    await open(`${REGISTER}/visits`, fake);

    await userEvent.click(await screen.findByRole('button', { name: 'Show older visits' }));

    expect(await screen.findByRole('link', { name: 'AIN-CT1-0000' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'AIN-CT1-0001' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show older visits' })).not.toBeInTheDocument();
  });
});
