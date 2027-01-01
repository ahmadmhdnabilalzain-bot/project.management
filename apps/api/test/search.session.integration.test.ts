/**
 * One search over a project, with real sessions: each company finds exactly the records its own
 * registers and pages give it, by the words those pages show, and is told nothing of any other.
 */
import { randomUUID } from 'node:crypto';
import { type SearchKind, searchResponseSchema, type SearchResponse } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from './grants/grants-fixture.js';
import {
  BASE,
  call,
  type Person,
  run,
  sent,
  startWorld,
  stopWorld,
  userOf,
} from './support/submittal-world.js';

const EVERYONE: readonly Person[] = ['engineer', 'resident', 'developer', 'rival'];

let submittal: string;
let submittalDraft: string;
let rfi: string;
let rfiDraft: string;
let drawing: string;
let inspection: string;
let blocker: string;

async function created(
  who: Person,
  url: string,
  body: object,
): Promise<{ id: string; rowVersion: number }> {
  const response = await call(who, 'POST', `${BASE}${url}`, { body });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string; rowVersion: number }>();
}

async function node(table: 'wbs_nodes' | 'location_nodes', type: string, code: string) {
  const { rows } = await run<{ id: string }>(
    `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, $3, $4, $4, '/' || $4, 0, $5, $5) returning id`,
    [IDS.tenantA, IDS.projectA1, type, code, userOf('engineer')],
  );
  const [row] = rows;
  if (row === undefined) throw new Error('No node was made.');
  return row.id;
}

async function search(who: Person, q: string, extra = ''): Promise<SearchResponse> {
  const response = await call(who, 'GET', `${BASE}/search?q=${encodeURIComponent(q)}${extra}`);
  expect(response.statusCode, response.body).toBe(200);
  return searchResponseSchema.strict().parse(response.json());
}

const idsOf = (found: SearchResponse, kind: SearchKind): string[] =>
  found.groups.find((group) => group.kind === kind)?.items.map((item) => item.id) ?? [];

const allIds = (found: SearchResponse): string[] =>
  found.groups.flatMap((group) => group.items.map((item) => item.id));

beforeAll(async () => {
  await startWorld();
  const activity = await node('wbs_nodes', 'project', 'P');
  const place = await node('location_nodes', 'building', 'B1');

  submittal = await sent();
  submittalDraft = (
    await created('engineer', '/submittals', {
      kind: 'mas',
      titleEn: 'Basalt cladding still being written',
      disciplineCode: 'ARC',
    })
  ).id;

  const asked = {
    question: 'Which waterproofing membrane applies to the podium?',
    lang: 'en',
    disciplineCode: 'ARC',
    addressedOrganisationId: IDS.consultant,
  };
  const toSend = await created('engineer', '/rfis', { ...asked, subject: 'Podium membrane' });
  const sentRfi = await call('engineer', 'POST', `${BASE}/rfis/${toSend.id}/issue`, {
    body: {},
    version: toSend.rowVersion,
  });
  expect(sentRfi.statusCode, sentRfi.body).toBe(200);
  rfi = toSend.id;
  rfiDraft = (await created('engineer', '/rfis', { ...asked, subject: 'Unsent parapet query' })).id;

  drawing = (
    await created('checker', '/drawings', {
      titleEn: 'Ground floor reflected ceiling',
      titleAr: 'مخطط السقف للطابق الأرضي',
      disciplineCode: 'ARC',
      drawingType: 'shop_drawing',
    })
  ).id;

  inspection = (
    await created('engineer', '/inspection-requests', {
      disciplineCode: 'CIVIL',
      wbsNodeId: activity,
      locationNodeId: place,
      noItpReason: 'No plan point covers this pour.',
      notes: 'Bituminous coating on the retaining wall.',
      lang: 'en',
    })
  ).id;

  const raised = await call('engineer', 'POST', `${BASE}/blockers`, {
    body: {
      clientId: randomUUID(),
      blockedOrgId: IDS.contractor,
      blockingOrgId: IDS.consultant,
      reasonCategory: 'approval_pending',
      source: { kind: 'manual' },
      titleEn: 'Scaffold tower waiting for approval',
      description: 'The façade crew is idle.',
      lang: 'en',
      locationId: place,
      neededBy: '2099-01-01',
      impactLevel: 'high',
    },
  });
  expect(raised.statusCode, raised.body).toBe(201);
  blocker = raised.json<{ blockerId: string }>().blockerId;
});

afterAll(stopWorld);

interface Case {
  readonly name: string;
  readonly kind: SearchKind;
  readonly words: string;
  readonly record: () => string;
  /** The page a hit opens, to hold search to what that page answers. */
  readonly page: string;
}

const CASES: readonly Case[] = [
  {
    name: 'a sent submittal',
    kind: 'submittal',
    words: 'lobby stone',
    record: () => submittal,
    page: 'submittals',
  },
  {
    name: 'a submittal draft',
    kind: 'submittal',
    words: 'basalt cladding',
    record: () => submittalDraft,
    page: 'submittals',
  },
  {
    name: 'a sent RFI',
    kind: 'rfi',
    words: 'waterproofing membrane',
    record: () => rfi,
    page: 'rfis',
  },
  { name: 'an unsent RFI', kind: 'rfi', words: 'parapet', record: () => rfiDraft, page: 'rfis' },
  {
    name: 'a drawing',
    kind: 'drawing',
    words: 'reflected ceiling',
    record: () => drawing,
    page: 'drawings',
  },
  {
    name: 'a blocker',
    kind: 'blocker',
    words: 'scaffold tower',
    record: () => blocker,
    page: 'blockers',
  },
];

describe('what each company finds', () => {
  it.each(CASES)(
    'finds $name exactly when its page opens',
    async ({ kind, words, record, page }) => {
      const finders: Person[] = [];
      for (const who of EVERYONE) {
        const opens = (await call(who, 'GET', `${BASE}/${page}/${record()}`)).statusCode === 200;
        const found = await search(who, words);
        expect(idsOf(found, kind).includes(record()), who).toBe(opens);
        // Nothing is counted or grouped that is not listed.
        expect(found.total, who).toBe(allIds(found).length);
        if (opens) finders.push(who);
      }
      // A case says nothing unless somebody does find the record.
      expect(finders).toContain('engineer');
    },
  );

  it('tells the other contractor nothing of what its pages do not open', async () => {
    // A drawing's entry in the register is open to every company on the project; the rest is not.
    for (const words of ['lobby', 'basalt', 'membrane', 'parapet', 'scaffold', 'coating', 'WIR']) {
      expect(await search('rival', words)).toEqual({ groups: [], total: 0 });
    }
  });

  it('finds an inspection by its notes only for a company its page shows them to', async () => {
    for (const who of EVERYONE) {
      const page = await call(who, 'GET', `${BASE}/inspection-requests/${inspection}`);
      const shows = page.statusCode === 200 && page.json<{ notes: string | null }>().notes !== null;
      expect(idsOf(await search(who, 'bituminous coating'), 'inspection'), who).toEqual(
        shows ? [inspection] : [],
      );
      const byRef = idsOf(await search(who, 'WIR'), 'inspection');
      expect(byRef, who).toEqual(page.statusCode === 200 ? [inspection] : []);
    }
  });
});

describe('how words are matched', () => {
  it('finds Arabic words whatever way the letters are typed', async () => {
    for (const words of ['السقف الأرضي', 'السقف الارضي', 'سقف']) {
      expect(idsOf(await search('engineer', words), 'drawing'), words).toEqual([drawing]);
    }
  });

  it('shows the words that matched, and one kind on request', async () => {
    const found = await search('resident', 'membrane', '&kind=rfi');
    expect(found.groups.map((group) => group.kind)).toEqual(['rfi']);
    const [hit] = found.groups[0]?.items ?? [];
    expect(hit?.snippet?.filter((part) => part.match).map((part) => part.text)).toEqual([
      'membrane',
    ]);
  });

  it('refuses a query too short to mean anything', async () => {
    const response = await call('engineer', 'GET', `${BASE}/search?q=a`);
    expect(response.statusCode).toBe(400);
  });

  it('does not say whether another project exists', async () => {
    const response = await call(
      'engineer',
      'GET',
      `/api/v1/projects/${randomUUID()}/search?q=lobby`,
    );
    expect(response.statusCode).toBe(404);
  });
});
