/** The check no session reaches: the route's guard refuses a suspended company before it. */
import { describe, expect, it, vi } from 'vitest';
import { type ImportDeps, ProgrammeImportService } from './import.service.js';
import { ProgrammeError } from './programme.errors.js';

describe('opening an import', () => {
  it('writes no row for a company that may not write', async () => {
    const insert = vi.fn();
    const deps = {
      imports: { insert },
      programmes: {
        assertMayWrite: () => Promise.reject(new ProgrammeError('notFound', 'Suspended.')),
        assertOwns: () => Promise.resolve(),
      },
    } as unknown as ImportDeps;
    const caller = { tenantId: 't', orgId: 'o', userId: 'u' };

    const opened = new ProgrammeImportService(deps).create({} as never, caller, 'p', {
      format: 'xer',
    });

    await expect(opened).rejects.toThrow('Suspended.');
    expect(insert).not.toHaveBeenCalled();
  });
});
