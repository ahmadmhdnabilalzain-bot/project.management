import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateEotClaim } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../../contracts/index.js';
import { createStub } from '../../../../test/support/create-stub.js';
import * as repository from './eot.repository.js';
import { EotService, type EotServiceDependencies } from './eot.service.js';

vi.mock('./eot.repository.js');

const REFUSED = new Error('money in text');
const ORG = '11111111-1111-4111-8111-111111111111';
const tx = createStub<TenantTransaction>({});
const caller = { principal: { orgId: ORG } } as ContractCaller;
const WORDS = {
  titleEn: 'AED 5',
  titleAr: null,
  noticeClauseRef: undefined,
  entitlementClauseRef: null,
  climaticDataRef: null,
};

/** The claim is read by every party: the service refuses an amount even past the wire schema. */
function serviceRefusingText() {
  const checkAll = vi.fn(() => {
    throw REFUSED;
  });
  const deps = {
    decisions: { require: vi.fn(() => Promise.resolve()) },
    moneyGuard: { checkAll },
  } as unknown as EotServiceDependencies;
  return { service: new EotService(deps), checkAll };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('the money guard of a claim', () => {
  it('stops a new claim before anything is stored', async () => {
    const { service, checkAll } = serviceRefusingText();
    const input = { ...WORDS, variationLinks: [] } as unknown as CreateEotClaim;

    await expect(service.create(tx, caller, input)).rejects.toBe(REFUSED);
    expect(checkAll).toHaveBeenCalledWith(WORDS);
    expect(repository.insertClaim).not.toHaveBeenCalled();
  });

  it('stops an edit before anything is stored', async () => {
    const { service } = serviceRefusingText();
    vi.mocked(repository.findClaim).mockResolvedValue({
      raisedByOrgId: ORG,
      status: 'draft',
      rowVersion: 1,
    } as Awaited<ReturnType<typeof repository.findClaim>>);

    await expect(service.edit(tx, caller, 'c', { titleEn: 'AED 5' }, 1)).rejects.toBe(REFUSED);
    expect(repository.updateClaim).not.toHaveBeenCalled();
  });
});

const NOW = new Date('2027-01-02T21:00:00Z'); // already 3 January in the UAE
const SERVED = {
  createdAt: new Date('2026-12-19T08:00:00Z'),
  sharedAt: new Date('2026-12-20T08:00:00Z'),
  submittedAt: null,
  id: 'c',
  raisedByOrgId: ORG,
  status: 'notice_served',
  rowVersion: 1,
  causeParty: 'owner',
  neutralCause: null,
  daysClaimed: 14,
  noticeServedOn: '2026-12-20',
  noticeServedTo: 'both',
  noticeClauseRef: '20.2.1',
};
type Row = Awaited<ReturnType<typeof repository.findClaim>>;

function editing(row: object = SERVED) {
  const changed = vi.fn(() => Promise.resolve());
  vi.mocked(repository.findClaim).mockResolvedValue(row as Row);
  vi.mocked(repository.updateClaim).mockImplementation((_tx, _id, change) =>
    Promise.resolve({ ...row, ...change } as NonNullable<Row>),
  );
  vi.mocked(repository.linksOf).mockResolvedValue([]);
  const deps = {
    decisions: { require: vi.fn(() => Promise.resolve()), may: vi.fn(() => true) },
    moneyGuard: { checkAll: vi.fn() },
    records: { changed },
    rounds: { openStep: () => Promise.resolve({ stepId: 's', rowVersion: 1 }) },
    clock: { now: () => NOW },
  } as unknown as EotServiceDependencies;
  return { service: new EotService(deps), changed };
}

describe('the evidence of a claim', () => {
  it('keeps what a corrected notice said before', async () => {
    const { service, changed } = editing();

    await service.edit(tx, caller, 'c', { noticeServedOn: '2026-12-21', daysClaimed: 14 }, 1);

    expect(changed).toHaveBeenCalledWith(
      tx,
      caller,
      'eot_claim.notice_recorded',
      expect.anything(),
      {
        before: { noticeServedOn: '2026-12-20' },
        after: { noticeServedOn: '2026-12-21' },
      },
    );
  });

  it('names another correction an update, with the changed fields alone', async () => {
    const { service, changed } = editing();

    await service.edit(tx, caller, 'c', { daysClaimed: 20 }, 1);

    expect(changed).toHaveBeenCalledWith(tx, caller, 'eot_claim.updated', expect.anything(), {
      before: { daysClaimed: 14 },
      after: { daysClaimed: 20 },
    });
  });

  it('takes a notice dated today in the UAE, and none dated later', async () => {
    const { service } = editing();

    await expect(
      service.edit(tx, caller, 'c', { noticeServedOn: '2027-01-04' }, 1),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      service.edit(tx, caller, 'c', { noticeServedOn: '2027-01-03' }, 1),
    ).resolves.toBeDefined();
  });

  it('records what a determination said before and says after', async () => {
    const { service, changed } = editing({
      ...SERVED,
      status: 'under_assessment',
      daysDetermined: 4,
    });

    await service.determine(tx, caller, 'c', { daysDetermined: 9 }, 1);

    expect(changed).toHaveBeenCalledWith(
      tx,
      caller,
      'eot_claim.determination_recorded',
      expect.anything(),
      { before: { daysDetermined: 4 }, after: { daysDetermined: 9 } },
    );
  });

  it('asks for the clause of a served notice', async () => {
    const { service } = editing();

    await expect(service.edit(tx, caller, 'c', { noticeClauseRef: null }, 1)).rejects.toMatchObject(
      { status: 422 },
    );
    expect(repository.updateClaim).not.toHaveBeenCalled();
  });

  it('offers another company no step, whatever its role allows', async () => {
    const { service } = editing({ ...SERVED, raisedByOrgId: 'another' });

    await expect(service.get(tx, caller, 'c')).resolves.toMatchObject({ actions: [] });
  });
});
