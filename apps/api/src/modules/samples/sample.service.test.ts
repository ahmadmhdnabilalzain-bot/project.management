import { describe, expect, it } from 'vitest';
import type { SubmittalAccess } from '../document-control/index.js';
import { SampleService, type SampleServiceDependencies } from './sample.service.js';

/** A caller who reads the sample but whose own limits do not reach it for writing. */
const access = { mayEdit: () => false } as unknown as SubmittalAccess;

const service = (kind: string) =>
  new SampleService({
    drafts: { viewIn: () => Promise.resolve({ id: 'id', kind }) },
  } as unknown as SampleServiceDependencies);

const request = {
  caller: { tenantId: 't', userId: 'u', orgId: 'o' },
  projectId: 'p',
  access,
};

describe('who may write the sample log', () => {
  it('is not somebody who may only read the sample', async () => {
    await expect(
      service('material_sample').assertMayLog({} as never, request, 'id'),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('finds no sample on a submittal of another kind', async () => {
    await expect(service('mas').assertMayLog({} as never, request, 'id')).rejects.toMatchObject({
      status: 404,
    });
  });
});
