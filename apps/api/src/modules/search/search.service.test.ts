import { describe, expect, it, vi } from 'vitest';
import {
  NO_CANDIDATES,
  type SearchSource,
  type SearchViewer,
} from '../../platform/search/index.js';
import { SearchService } from './search.service.js';

const viewer = {
  projectId: 'project',
  principal: { userId: 'person', tenantId: 'tenant' },
} as unknown as SearchViewer;
const scope = { tenantId: 'tenant', projectId: 'project' };

const source = (kind: SearchSource['kind'], recordType: string): SearchSource => ({
  kind,
  recordType,
  find: vi.fn<SearchSource['find']>().mockResolvedValue(NO_CANDIDATES),
});

function serviceOf(sources: readonly SearchSource[], switchedOff: readonly string[] = []) {
  const logger = { info: vi.fn<(fields: Record<string, unknown>, message: string) => void>() };
  const service = new SearchService({
    // A place of the tenant is free.
    database: {
      withScope: (_scope, work) =>
        work({ execute: () => Promise.resolve({ rows: [{ taken: true, tree: '' }] }) } as never),
    },
    counter: { incrementWindow: () => Promise.resolve(1) },
    sources: { all: () => sources },
    switches: { isRecordTypeEnabled: (recordType) => !switchedOff.includes(recordType) },
    logger,
  });
  return { service, logger };
}

describe('SearchService', () => {
  it('does not ask a module that is switched off', async () => {
    const rfi = source('rfi', 'rfi');
    const drawing = source('drawing', 'drawing');
    const { service } = serviceOf([rfi, drawing], ['rfi']);

    await service.search(viewer, scope, { q: 'slab', limit: 5 });

    expect(rfi.find).not.toHaveBeenCalled();
    expect(drawing.find).toHaveBeenCalledOnce();
  });

  it('asks only the kind that was asked for', async () => {
    const rfi = source('rfi', 'rfi');
    const drawing = source('drawing', 'drawing');
    const { service } = serviceOf([rfi, drawing]);

    await service.search(viewer, scope, { q: 'slab', kind: 'rfi', limit: 5 });

    expect(drawing.find).not.toHaveBeenCalled();
  });

  it('logs the counts and never the words searched', async () => {
    const { service, logger } = serviceOf([source('rfi', 'rfi')]);

    await service.search(viewer, scope, { q: 'confidential words', limit: 5 });

    expect(logger.info).toHaveBeenCalledOnce();
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('confidential');
  });

  it('stays shut without a shared store to count requests in', async () => {
    const service = new SearchService({
      database: { withScope: () => Promise.reject(new Error('not reached')) },
      sources: { all: () => [] },
      switches: { isRecordTypeEnabled: () => true },
      logger: { info: vi.fn() },
      counter: undefined,
    });

    await expect(service.search(viewer, scope, { q: 'slab', limit: 5 })).rejects.toThrow(
      'shared store',
    );
  });
});
