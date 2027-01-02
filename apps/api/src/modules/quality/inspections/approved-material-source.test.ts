import { randomUUID } from 'node:crypto';
import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { approvedMaterialSource } from './approved-material-source.js';

const ORG = randomUUID();
const submittal = {
  id: randomUUID(),
  ref: 'SUB-1',
  ownerOrgId: ORG,
  createdBy: randomUUID(),
  disciplineCode: null,
  locationPath: null,
};
const source = approvedMaterialSource({
  namedSubmittal: () => Promise.resolve(submittal),
  approvedMaterials: () =>
    Promise.resolve([{ ...submittal, titleEn: 'Stone', titleAr: null, revisionNo: 1 }]),
});

describe('a material a record already names', () => {
  it('is not shown to a person who may neither view nor pick it', async () => {
    const nobody = { tenantId: randomUUID(), orgId: ORG, userId: randomUUID(), assignments: [] };
    const got = await source.named(
      null as never,
      nobody as unknown as Principal,
      randomUUID(),
      submittal.id,
    );
    expect(got).toBeNull();
  });
});
