import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { issuedTender } from './support/tender-package.js';
import {
  draft,
  PROJECT,
  provisionTenderWorld,
  subcontract,
  TENANT,
  type TenderWorld,
} from './support/tender-world.js';

/**
 * What an invited company reaches in the database (design `tender.md` 4.2, tests IS-1 and IS-2):
 * the role `pm_bidder`, whose grants are the whole list of what a bidder can ever read.
 */
let world: TenderWorld;
let gulf: string;
let desert: string;
let tenderId: string;
let draftId: string;

const company = async (name: string) => {
  const id = randomUUID();
  await world.run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, '{main_contractor}')`,
    [id, TENANT, name],
  );
  return id;
};

beforeAll(async () => {
  world = await provisionTenderWorld('design');
  gulf = await company('Gulf Builders');
  desert = await company('Desert Contracting');
  const prepare = issuedTender(world);
  tenderId = await prepare.issued([gulf, desert]);
  draftId = await prepare.drafted([gulf]);
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

/** The tables a bidder reads. Every other table of the schema must give it nothing. */
const BIDDER_TABLES = [
  'bid_envelopes',
  'bids',
  'tender_boq_items',
  'tender_criteria',
  'tender_invitations',
  'tender_issues',
  'tenders',
];

const bidder = <T extends Record<string, unknown>>(
  query: string,
  { tender = tenderId, org = gulf }: { tender?: string; org?: string } = {},
) =>
  world.database.withBidderScope(
    { tenantId: TENANT, projectId: PROJECT, tenderId: tender, partyOrgId: org },
    async (tx) => (await tx.execute(sql.raw(query))).rows as T[],
  );

const refusalCode = async (query: Promise<unknown>) => {
  const error = await query.then(
    () => null,
    (reason: unknown) => reason,
  );
  const cause = (error as { cause?: { code?: string } } | null)?.cause;
  return cause?.code ?? null;
};

describe('an invited company in the database', () => {
  it('reads the tender it is invited to, and its package', async () => {
    expect(await bidder('select id from tenders')).toEqual([{ id: tenderId }]);
    expect(await bidder('select item_no from tender_boq_items')).toEqual([{ item_no: '1' }]);
    expect(await bidder('select label_en from tender_criteria')).toEqual([{ label_en: 'Method' }]);
    expect(await bidder('select issue_no from tender_issues')).toEqual([{ issue_no: 0 }]);
  });

  it('reads its own invitation and never another company’s', async () => {
    expect(await bidder('select bidder_org_id from tender_invitations')).toEqual([
      { bidder_org_id: gulf },
    ]);
    expect(await bidder('select count(*)::int as n from tender_invitations')).toEqual([{ n: 1 }]);
  });

  it.each([
    ['a company that is not invited', () => ({ org: randomUUID() })],
    ['a tender that is still a draft', () => ({ tender: draftId })],
  ])('reads nothing of the tender as %s', async (_case, who) => {
    for (const table of BIDDER_TABLES) {
      expect(await bidder(`select tenant_id from ${table}`, who()), table).toEqual([]);
    }
  });

  it('reads nothing of a subcontract tender, which no invited company ever enters', async () => {
    const id = (await draft(world.members.runner, subcontract(world.members.runner))).json<{
      id: string;
    }>().id;
    await world.run(
      `insert into tender_invitations (tenant_id, project_id, tender_id, bidder_org_id, invited_by)
       values ($1, $2, $3, $4, $5)`,
      [TENANT, PROJECT, id, gulf, world.members.runner.userId],
    );
    await world.run(`update tenders set status = 'issued', issued_at = now() where id = $1`, [id]);

    for (const table of BIDDER_TABLES) {
      expect(await bidder(`select tenant_id from ${table}`, { tender: id }), table).toEqual([]);
    }
  });

  it.each(['declined', 'lapsed', 'withdrawn_by_runner'])(
    'reads nothing once its invitation is %s',
    async (status) => {
      const set = (to: string) =>
        world.run(`update tender_invitations set status = $1 where bidder_org_id = $2`, [
          to,
          desert,
        ]);
      await set(status);

      for (const table of BIDDER_TABLES) {
        expect(await bidder(`select tenant_id from ${table}`, { org: desert }), table).toEqual([]);
      }
      await set('invited');
    },
  );

  it('gets nothing from any other table of the schema', async () => {
    const tables = await world.run<{ name: string }>(
      `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm') order by 1`,
    );
    const reachable: string[] = [];
    for (const { name } of tables) {
      const code = await refusalCode(bidder(`select 1 from "${name}" limit 1`));
      if (code !== '42501') reachable.push(name);
    }

    expect(tables.length).toBeGreaterThan(50);
    expect(reachable).toEqual(BIDDER_TABLES);
  });

  it.each([
    'select min_bidders from tenders',
    'select employer_participant_id from tenders',
    'select created_by from tenders',
    'select invited_by from tender_invitations',
    'select issued_by from tender_issues',
  ])('is refused the host’s own columns: %s', async (query) => {
    expect(await refusalCode(bidder(query))).toBe('42501');
  });

  it.each(BIDDER_TABLES)('changes nothing in %s', async (table) => {
    expect(await refusalCode(bidder(`delete from ${table}`))).toBe('42501');
  });
});

describe('the runtime role', () => {
  it('inherits nothing from the bidder role', async () => {
    const [row] = await world.run<{ inherit: boolean; set: boolean }>(
      `select m.inherit_option as inherit, m.set_option as set
         from pg_auth_members m
        where m.roleid = 'pm_bidder'::regrole and m.member = 'pm_app'::regrole`,
    );
    expect(row).toEqual({ inherit: false, set: true });
  });
});
