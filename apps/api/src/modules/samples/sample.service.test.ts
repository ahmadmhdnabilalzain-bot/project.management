import { describe, expect, it } from 'vitest';
import type { SubmittalAccess } from '../document-control/index.js';
import { SampleCommands } from './sample.commands.js';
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

describe('the material submittal a sample names', () => {
  const naming = new SampleService({
    drafts: { createIn: () => Promise.resolve({ id: 'sample', kind: 'material_sample' }) },
    submittals: {
      isWorkingParty: () => Promise.resolve(true),
      locationPath: () => Promise.resolve('/TA'),
      find: () => Promise.resolve({ id: 'mas', kind: 'mas' }),
    },
  } as unknown as SampleServiceDependencies);

  it('is refused when the caller may not view it', async () => {
    const body = {
      submittal: {},
      sample: { usageLocationNodeIds: [], replacesSubmittalId: null, relatedMasSubmittalId: 'mas' },
    };
    const blind = { mayView: () => false } as unknown as SubmittalAccess;

    await expect(
      naming.createIn({} as never, { ...request, access: blind }, body as never),
    ).rejects.toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
  });
});

describe('a log entry that was answered before', () => {
  it('is not answered again to somebody who may no longer write the log', async () => {
    const commands = new SampleCommands(service('material_sample'), {
      // As the platform does it: `authorise` runs before the stored answer is read.
      execute: async (_request, _work, authorise) => {
        await authorise?.({} as never);
        return { response: { status: 201, headers: {}, body: {} }, replayed: true };
      },
    });

    await expect(
      commands.addLogEntry(request, 'id', '"0b9d6f0e-7f0a-4c53-9d5b-1f5b7d0a2c11"', {
        description: 'Two tiles',
        receivedOn: '2027-01-01',
        location: 'Site office',
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
