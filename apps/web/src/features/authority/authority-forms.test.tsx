import type { AuthorityVisitDetail, RouteContract } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import * as uploads from '../../api/upload-record-file';
import { TEST_PROJECT } from '../../test/fake-api';
import { AMOUNT, AUTHORITY_CHOICES, penalty, visit } from '../../test/fake-authority';
import { renderApp } from '../../test/render-app';

const VISITS = `/projects/${TEST_PROJECT.projectId}/authorities/visits`;
const ON_VISIT = `${VISITS}/${visit().id}`;
const FILE_ID = '6f1c9a52-1d0b-4f3e-9a3a-2b0c8f1d4e78';
const LEFT = {
  id: '6f1c9a52-1d0b-4f3e-9a3a-2b0c8f1d4e79',
  nameEn: 'Departed Contracting',
  nameAr: null,
  partyTypes: ['main_contractor'],
  isActive: false,
};

interface Fake {
  readonly inspection?: AuthorityVisitDetail;
  readonly penalties?: ReturnType<typeof penalty>[];
  /** What the virus check says, answer by answer; the last one stays. */
  readonly scans?: readonly string[];
}

function server({ inspection = visit(), penalties = [], scans = ['clean'] }: Fake = {}) {
  let scanned = 0;
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const answers: Readonly<Record<string, () => unknown>> = {
      getAuthorityChoices: () => ({
        ...AUTHORITY_CHOICES,
        companies: [...AUTHORITY_CHOICES.companies, LEFT],
      }),
      listAuthorityVisits: () => ({ items: [inspection], mayCreate: true, nextCursor: null }),
      getAuthorityVisit: () => inspection,
      listAuthorityPenalties: () => ({ items: penalties, mayCreate: true }),
      getAuthorityPenaltyAmount: () => AMOUNT,
      getAttachment: () => ({ status: scans[Math.min(scanned++, scans.length - 1)] }),
    };
    return Promise.resolve({ status: 200, data: answers[route.operationId]?.() });
  });
  return { client: { call } as unknown as ApiClient, call };
}

const sent = (fake: ReturnType<typeof server>, operation: string) =>
  fake.call.mock.calls
    .filter(([route]) => route.operationId === operation)
    .map(([, options]) => options);

const held = (may: Partial<AuthorityVisitDetail['may']>, over = {}) =>
  visit({ status: 'held', result: null, may: { ...visit().may, ...may }, ...over });

async function dialogOf(
  fake: ReturnType<typeof server>,
  button: string,
  path = ON_VISIT,
  language?: 'ar',
) {
  const user = userEvent.setup();
  await renderApp({ path, apiClient: fake.client, ...(language ? { language } : {}) });
  await user.click(await screen.findByRole('button', { name: button }));
  const dialog = within(await screen.findByRole('dialog'));
  const choose = (label: string, value: string) =>
    user.selectOptions(dialog.getByLabelText(label), value);
  const type = (label: string, text: string) => user.type(dialog.getByLabelText(label), text);
  const attach = (label: string) =>
    user.upload(
      dialog.getByLabelText(label),
      new File(['x'], 'report.pdf', { type: 'application/pdf' }),
    );
  const save = () => user.click(dialog.getByRole('button', { name: /^(Save|حفظ)$/ }));
  return { user, dialog, choose, type, attach, save };
}

const optionsOf = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((option) => option.textContent);

beforeEach(() => {
  vi.spyOn(uploads, 'uploadRecordFile').mockResolvedValue({
    id: FILE_ID,
    status: 'quarantined',
  } as never);
});

describe('the place of a new visit', () => {
  it('is_named_in_the_readers_language', async () => {
    const { dialog } = await dialogOf(server(), 'زيارة جديدة', VISITS, 'ar');
    expect(
      dialog.getByRole('option', { name: 'B1 · البرج / L03 · الطابق الثالث' }),
    ).toBeInTheDocument();
  });

  it('is_found_by_typing_a_part_of_its_name', async () => {
    const { dialog, type, user } = await dialogOf(server(), 'New visit', VISITS);
    const places = () => optionsOf(dialog.getByLabelText('Place'));
    await type('Search the places', 'basement');
    expect(places()).toEqual(['Choose…']);
    await user.clear(dialog.getByLabelText('Search the places'));
    await type('Search the places', 'level 3');
    expect(places()).toEqual(['Choose…', 'B1 · Tower / L03 · Level 3']);
  });
});

describe('recording a result', () => {
  const open = async (fake = server({ inspection: held({ recordResult: true }) })) => ({
    fake,
    ...(await dialogOf(fake, 'Record the result')),
  });

  it('sends_each_comment_with_the_report', async () => {
    const { fake, choose, type, attach, save, dialog } = await open();
    await choose('Result', 'failed');
    await attach("The authority's report");
    await type('Comment 1', 'Seal the riser.');
    await choose('Severity 1', 'major');
    expect(optionsOf(dialog.getByLabelText('Assigned to 1'))).not.toContain(LEFT.nameEn);
    await choose('Assigned to 1', AUTHORITY_CHOICES.companies[0]?.id ?? '');
    await type('Due date 1', '2027-02-01');
    await save();
    await waitFor(() => {
      expect(sent(fake, 'recordAuthorityVisitResult')).toHaveLength(1);
    });
    expect(sent(fake, 'recordAuthorityVisitResult')[0]).toMatchObject({
      body: {
        result: 'failed',
        reportAttachmentId: FILE_ID,
        actions: [
          {
            text: 'Seal the riser.',
            language: 'en',
            severity: 'major',
            assignedOrgId: AUTHORITY_CHOICES.companies[0]?.id,
            dueOn: '2027-02-01',
          },
        ],
      },
    });
  });

  it('does_not_send_a_report_picked_before_its_field_was_hidden', async () => {
    const { fake, choose, type, attach, save } = await open();
    await choose('Result', 'passed');
    await attach("The authority's report");
    await choose('Result', 'not_held');
    await type('Why it did not happen', 'The inspector did not come.');
    await save();
    await waitFor(() => {
      expect(sent(fake, 'recordAuthorityVisitResult')).toHaveLength(1);
    });
    expect(vi.mocked(uploads.uploadRecordFile)).not.toHaveBeenCalled();
    expect(sent(fake, 'recordAuthorityVisitResult')[0]).not.toHaveProperty(
      'body.reportAttachmentId',
    );
  });
});

describe('a penalty', () => {
  it('offers_its_amount_only_to_who_may_record_it', async () => {
    await renderApp({ path: ON_VISIT, apiClient: server({ penalties: [penalty()] }).client });
    expect(await screen.findByText('An amount is on record.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enter the amount' })).not.toBeInTheDocument();
  });

  it('records_the_amount_in_fils', async () => {
    const fake = server({ penalties: [penalty({ recordAmount: true })] });
    const { type, save } = await dialogOf(fake, 'Enter the amount');
    await type('Amount (AED)', '1500.5');
    await save();
    await waitFor(() => {
      expect(sent(fake, 'recordAuthorityPenaltyAmount')).toHaveLength(1);
    });
    expect(sent(fake, 'recordAuthorityPenaltyAmount')[0]).toMatchObject({
      ifMatch: 1,
      body: { amountMinor: 150_050 },
    });
  });

  it('is_filed_only_once_its_notice_has_passed_the_virus_check', async () => {
    const fake = server({ scans: ['quarantined', 'clean'] });
    const { choose, type, attach, save, dialog } = await dialogOf(fake, 'Record a penalty');
    await choose('Kind', 'fine');
    await type('Date of the notice', '2026-12-03');
    expect(optionsOf(dialog.getByLabelText('Addressed to'))).not.toContain(LEFT.nameEn);
    await choose('Addressed to', AUTHORITY_CHOICES.companies[0]?.id ?? '');
    await choose('Party responsible', AUTHORITY_CHOICES.companies[0]?.id ?? '');
    await type('Cause', 'No edge protection.');
    await attach("The authority's notice");
    await save();
    await waitFor(() => {
      expect(sent(fake, 'getAttachment')).toHaveLength(1);
    });
    expect(sent(fake, 'createAuthorityPenalty')).toEqual([]);
    await waitFor(
      () => {
        expect(sent(fake, 'createAuthorityPenalty')).toHaveLength(1);
      },
      { timeout: 4000 },
    );
    expect(sent(fake, 'createAuthorityPenalty')[0]).toMatchObject({
      body: { noticeAttachmentId: FILE_ID },
    });
  });
});

describe('a visit whose host has left', () => {
  it('is_handed_to_a_contractor_the_server_offers', async () => {
    const next = AUTHORITY_CHOICES.companies[0];
    const fake = server({ inspection: held({}, { takeOverOrgIds: [next?.id ?? ''] }) });
    const { choose, save } = await dialogOf(fake, 'Hand to a contractor');
    await choose('Main contractor', next?.id ?? '');
    await save();
    await waitFor(() => {
      expect(sent(fake, 'takeOverAuthorityVisit')).toHaveLength(1);
    });
    expect(sent(fake, 'takeOverAuthorityVisit')[0]).toMatchObject({ body: { orgId: next?.id } });
  });

  it('offers_nothing_while_the_host_takes_part', async () => {
    await renderApp({ path: ON_VISIT, apiClient: server().client });
    expect(await screen.findByRole('heading', { name: visit().ref })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hand to a contractor' })).not.toBeInTheDocument();
  });
});
