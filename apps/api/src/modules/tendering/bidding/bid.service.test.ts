import { describe, expect, it } from 'vitest';
import { BidService, type BidServiceDeps } from './bid.service.js';

const scope = { tenantId: 't', projectId: 'p', tenderId: 'tender', partyOrgId: 'org' };

/** Only what a first save touches. The bill is the one of issue 2. */
function service(sealed: { issueNo?: number }) {
  const deps = {
    database: {
      withScope: (_: unknown, work: (tx: unknown) => unknown) => work({}),
      withBidderScope: (_: unknown, work: (tx: unknown) => unknown) => work({}),
    },
    tenders: {
      isCompanyAdministrator: () => Promise.resolve(true),
      tender: () =>
        Promise.resolve({ issues: [{ issueNo: 1 }, { issueNo: 2 }], boqItems: [], criteria: [] }),
    },
    repository: {
      own: () => Promise.resolve(undefined),
      seal: (_: unknown, command: { issueNo: number }) => {
        sealed.issueNo = command.issueNo;
        return Promise.resolve({ outcome: 'stale' });
      },
    },
    seal: { seal: () => Promise.resolve({}) },
  };
  return new BidService(deps as unknown as BidServiceDeps);
}

describe('a bid is sealed for the issue it was read from', () => {
  it('names the latest issue of the package it read, so that a newer one is answered stale', async () => {
    const sealed: { issueNo?: number } = {};
    const content = {
      technical: { passFail: [] },
      commercial: { lines: [], qualifications: [] },
      version: 0,
    };

    await expect(service(sealed).saveDraft({ scope, userId: 'u' }, content)).rejects.toMatchObject({
      code: 'STALE_VERSION',
    });

    expect(sealed.issueNo).toBe(2);
  });
});
