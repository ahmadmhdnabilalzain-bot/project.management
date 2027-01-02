import { randomUUID } from 'node:crypto';
import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { EmergencyExternalService } from './emergency-external.service.js';
import { EmergencyService } from './emergency.service.js';
import type { EmergencyServiceDependencies } from './emergency.writes.js';

// The contract refuses a price before any request reaches the module; this is the module's own
// wall (R7), for text that arrives some other way.
vi.mock('@pm/policy', async (original) => ({
  ...(await original<object>()),
  decide: () => ({ effect: 'allow' }),
}));

const ORG = randomUUID();
const viewer = {
  principal: { tenantId: randomUUID(), orgId: ORG, userId: randomUUID() } as Principal,
  projectId: randomUUID(),
};
const tx = null as unknown as TenantTransaction;
const PRICE = 'Call out costs AED 500';
const row = { id: randomUUID(), rowVersion: 1 };
const PARTICIPANT = randomUUID();

const wrote = vi.fn();
const deps = {
  repository: {
    companies: () =>
      Promise.resolve([
        {
          organisationId: ORG,
          participantId: PARTICIPANT,
          partyType: 'main_contractor',
          status: 'active',
          accessMode: 'user',
        },
      ]),
    plan: () => Promise.resolve({ id: randomUUID(), status: 'draft', rowVersion: 1 }),
    entries: () => Promise.resolve([row]),
    externals: () => Promise.resolve([row]),
    insertExternals: wrote,
    changeExternal: wrote,
    changeEntry: wrote,
    changePlan: wrote,
    insertEntries: wrote,
  },
  moneyGuard: new MoneyGuard({ warn: vi.fn() }),
} as unknown as EmergencyServiceDependencies;

const words = { labelEn: PRICE, labelAr: null, addressEn: null, addressAr: null };

describe('a price in the free text of the tree', () => {
  const services = new EmergencyExternalService(deps);
  const lines = new EmergencyService(deps);

  const newContact = {
    emergencyKind: 'fire',
    labelEn: 'Warden',
    labelAr: null,
    instructionEn: null,
    instructionAr: null,
    showNameOnKiosk: false,
    target: { entryKind: 'named_contact', participantId: PARTICIPANT, contactName: PRICE },
  } as const;

  it.each([
    ['the site address', () => lines.updatePlan(tx, viewer, 1, { siteAddressEn: PRICE } as never)],
    ['the gate note', () => lines.updatePlan(tx, viewer, 1, { siteGateNote: PRICE } as never)],
    ['the name of a contact', () => lines.createEntry(tx, viewer, newContact as never)],
    ['a new service', () => services.createExternal(tx, viewer, words as never)],
    ['a changed service', () => services.updateExternal(tx, viewer, row.id, 1, words as never)],
    ['the reason for retiring a service', () => services.retireExternal(tx, viewer, row.id, PRICE)],
    ['the reason for retiring a line', () => lines.retireEntry(tx, viewer, row.id, PRICE)],
  ])('is refused in %s before anything is written', async (_what, write) => {
    await expect(write()).rejects.toMatchObject({ code: 'MONEY_IN_TEXT' });
    expect(wrote).not.toHaveBeenCalled();
  });
});
