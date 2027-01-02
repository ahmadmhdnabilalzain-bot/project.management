import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { inventedCorpus } from '../corpus/invented-corpus.js';
import { type HintGateDependencies, hintsAreOn } from './hint-gates.js';

/** The gates that need no database must close before one is asked. */
const unasked = {
  select: () => {
    throw new Error('The switches were read.');
  },
} as unknown as TenantTransaction;

const open: HintGateDependencies = {
  sector: 'commercial',
  corpus: inventedCorpus(),
  model: { processingLocation: 'in_process' },
};

describe('the gates of the hints that no switch opens', () => {
  it.each<[string, Partial<HintGateDependencies>]>([
    ['a government client', { sector: 'government' }],
    ['a model outside the installation', { model: { processingLocation: 'external' } }],
    ['real clause text', { corpus: { ...inventedCorpus(), kind: 'licensed' } }],
  ])('are closed for %s', async (_label, change) => {
    await expect(hintsAreOn(unasked, { ...open, ...change }, 'project')).resolves.toBe(false);
  });

  it('go on to the switches otherwise', async () => {
    await expect(hintsAreOn(unasked, open, 'project')).rejects.toThrow('switches were read');
  });
});
