import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { checkDraft, type Draft } from './correspondence.drafts.js';
import type { Correspondence, CorrespondenceAccess } from './correspondence.model.js';
import type { CorrespondenceRepository } from './correspondence.repository.js';

const [writer, recipient] = [randomUUID(), randomUUID()];
const tx = Object.create(null) as TenantTransaction;

/** A letter the company now written to had sent to the writer. */
const answered = {
  ownerOrgId: recipient,
  addressedOrgId: writer,
  state: 'sent',
} as Correspondence;

const repository = {
  workingCompanies: () =>
    Promise.resolve(
      new Map([
        [writer, { name: 'Writer', partyTypes: ['main_contractor'] }],
        [recipient, { name: 'Recipient', partyTypes: ['lead_consultant'] }],
      ]),
    ),
  find: () => Promise.resolve(answered),
} as unknown as CorrespondenceRepository;

const reply: Draft = {
  kind: 'letter',
  toOrganisationId: recipient,
  disciplineCode: null,
  copyToOrganisationIds: [],
  repliesToId: randomUUID(),
  replyBy: null,
  locationNodeId: null,
};

const access = (may: Partial<Record<'mayView' | 'mayReply' | 'mayAcknowledge', boolean>>) =>
  ({
    mayView: () => may.mayView ?? true,
    mayReply: () => may.mayReply ?? true,
    mayAcknowledge: () => may.mayAcknowledge ?? true,
  }) as unknown as CorrespondenceAccess;

const checked = (may: Parameters<typeof access>[0]) =>
  checkDraft(repository, tx, randomUUID(), writer, access(may), reply);

describe('answering a record sent to us', () => {
  it('is open to a person who may see it, answer it and confirm its receipt', async () => {
    await expect(checked({})).resolves.toEqual({ locationPath: null, copyOrgIds: [] });
  });

  it('is refused as if it did not exist to a person who may not see it', async () => {
    await expect(checked({ mayView: false })).rejects.toMatchObject({ status: 422 });
  });

  it.each(['mayReply', 'mayAcknowledge'] as const)(
    'is forbidden to a person who only reads it (%s)',
    async (right) => {
      await expect(checked({ [right]: false })).rejects.toMatchObject({ status: 403 });
    },
  );
});
