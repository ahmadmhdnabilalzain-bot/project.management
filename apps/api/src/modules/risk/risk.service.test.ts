/**
 * The service refuses amounts by itself: callers that do not come through a route, such as the demo
 * seed, pass no schema that would.
 */
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import type { RiskCaller } from './risk.decisions.js';
import * as repository from './risk.repository.js';
import { RiskService } from './risk.service.js';

vi.mock('./risk.repository.js');

const AMOUNT = 'Up to AED 250,000';
const CALLER = {
  principal: { userId: 'u', tenantId: 't', orgId: 'o' },
  projectId: 'p',
  participantId: 's',
} as unknown as RiskCaller;
const INPUT = { title: 'Penalty', category: 'commercial', probability: 1, impact: 1 } as const;

/** Any statement fails the test: a refusal comes before anything is written. */
const tx = new Proxy(
  {},
  {
    get: (_, name) => {
      throw new Error(`The database was used: ${String(name)}`);
    },
  },
) as unknown as TenantTransaction;

const service = new RiskService({
  decisions: { require: () => Promise.resolve(), may: () => true },
  grants: { grant: vi.fn(), revoke: vi.fn() },
  audit: { record: vi.fn() },
  moneyGuard: new MoneyGuard({ warn: () => undefined }),
  clock: { now: () => new Date('2027-01-01T08:00:00Z') },
});

const ownOpenRisk = { id: 'r', ownerOrgId: 'o', status: 'open', rowVersion: 1 };
vi.mocked(repository.findRisk).mockResolvedValue(
  ownOpenRisk as Awaited<ReturnType<typeof repository.findRisk>>,
);

const refused = { code: 'MONEY_IN_TEXT' };

describe('the risk service and amounts in shared text', () => {
  it.each(['title', 'description', 'mitigation'] as const)(
    'refuses one in the %s on create and on change',
    async (field) => {
      const input = { ...INPUT, [field]: AMOUNT };

      await expect(service.create(tx, CALLER, input)).rejects.toMatchObject(refused);
      await expect(service.update(tx, CALLER, 'r', input, 1)).rejects.toMatchObject(refused);
    },
  );

  it('refuses one in the note that closes a risk', async () => {
    await expect(service.close(tx, CALLER, 'r', { note: AMOUNT }, 1)).rejects.toMatchObject(
      refused,
    );
  });
});
