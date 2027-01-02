import { describe, expect, it } from 'vitest';
import type { Submittal, SubmittalAccess } from '../submittal.model.js';
import {
  PrecheckService,
  type PrecheckDependencies,
  type PrecheckTarget,
} from './precheck.service.js';

const draft = { id: 's', state: 'draft', files: [] } as unknown as Submittal;

/** Nothing past the guards is reached: whatever is asked of the transaction fails the test. */
const service = new PrecheckService({
  database: { withScope: (_: unknown, work: (tx: object) => unknown) => work({}) },
  submittals: { find: () => Promise.resolve(draft) },
} as unknown as PrecheckDependencies);

const target = (access: Partial<SubmittalAccess>) =>
  ({
    caller: { tenantId: 't', userId: 'u', orgId: 'o' },
    projectId: 'p',
    submittalId: 's',
    access: { mayView: () => true, mayEdit: () => false, maySubmit: () => false, ...access },
  }) as unknown as PrecheckTarget;

const notFound: unknown = expect.objectContaining({ status: 404 });
const forbidden: unknown = expect.objectContaining({ status: 403 });

describe('who may ask for the checks of a record', () => {
  it('tells nothing of a record the caller may not view', async () => {
    const hidden = target({ mayView: () => false, mayEdit: () => true, maySubmit: () => true });

    await expect(service.read(hidden)).rejects.toEqual(notFound);
    await expect(service.run(hidden)).rejects.toEqual(notFound);
    await expect(service.forSubmit(hidden)).rejects.toEqual(notFound);
  });

  it('runs only for who may edit the draft, and at submit for who may send it', async () => {
    await expect(service.run(target({ maySubmit: () => true }))).rejects.toEqual(forbidden);
    await expect(service.forSubmit(target({ mayEdit: () => true }))).rejects.toEqual(forbidden);
  });
});
