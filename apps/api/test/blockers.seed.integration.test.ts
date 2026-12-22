import { readFileSync } from 'node:fs';
import type { PartyType } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
} from './support/blocker-fixture.js';
import { NOW } from './support/blocker-fixture.js';

/** The demo seed's first four blockers go through `raise` as written (slice M05-1a). */
interface SeedBlocker {
  readonly id: string;
  readonly title: string;
  readonly blocked_company: string;
  readonly blocking_company: string;
  readonly needed_by_day: number;
  readonly severity: 'low' | 'medium' | 'high';
  readonly impact: string;
}

// Whole file paths, so the check of which documents tests read can see them.
const PARTIES_FILE = '../../../docs/design/demo-seed/02-parties.yaml';
const OPERATIONS_FILE = '../../../docs/design/demo-seed/04-operations.yaml';

const seed = (path: string) =>
  parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as {
    blockers: SeedBlocker[];
    companies: { id: string; party_type: PartyType }[];
  };

const RAISED = ['blk-001', 'blk-002', 'blk-003', 'blk-004'];
const DAY = 86_400_000;

let f: BlockerFixture;
const companies = new Map<string, Company>();

beforeAll(async () => {
  f = await provisionBlockerFixture();
  const types = new Map(seed(PARTIES_FILE).companies.map((c) => [c.id, c.party_type]));
  const rows = seed(OPERATIONS_FILE).blockers.filter((row) => RAISED.includes(row.id));
  const ids = ['gc-ironbark', ...rows.flatMap((r) => [r.blocked_company, r.blocking_company])];
  for (const id of new Set(ids)) {
    const type = types.get(id);
    if (type === undefined) throw new Error(`The seed has no company "${id}".`);
    companies.set(id, await f.company(type));
  }
});

afterAll(async () => {
  await f.db.postgres.stop();
});

const companyOf = (id: string): Company => {
  const company = companies.get(id);
  if (company === undefined) throw new Error(`No company "${id}".`);
  return company;
};

describe('demo seed blockers', () => {
  it('raises blk-001 to blk-004, with the main contractor acting for companies without a login', async () => {
    const main = companyOf('gc-ironbark');
    const rows = seed(OPERATIONS_FILE).blockers.filter((row) => RAISED.includes(row.id));
    const proxies: Record<string, boolean> = {};

    for (const row of rows) {
      const input = f.raiseInput(companyOf(row.blocked_company), companyOf(row.blocking_company), {
        titleEn: row.title,
        description: row.impact,
        impactLevel: row.severity,
        neededBy: new Date(NOW.getTime() + row.needed_by_day * DAY).toISOString().slice(0, 10),
      });
      const blocker = await f.as(main, async (tx, viewer) => {
        const { blockerId } = await f.service.raise(tx, viewer, input);
        return f.service.get(tx, viewer, blockerId);
      });
      proxies[row.id] = blocker.proxyOrgId === main.orgId;
    }

    expect(proxies).toEqual({
      'blk-001': true,
      'blk-002': false,
      'blk-003': false,
      'blk-004': true,
    });
  });
});
