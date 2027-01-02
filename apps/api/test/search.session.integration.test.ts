/**
 * One search over a project, with real sessions: each company finds exactly the records its own
 * registers and pages give it, by the words those pages show, and is told nothing of any other.
 */
import { randomUUID } from 'node:crypto';
import { type SearchKind, searchResponseSchema, type SearchResponse } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BlockerRepository } from '../src/modules/blockers/blocker.repository.js';
import * as drawings from '../src/modules/document-control/register/drawing.repository.js';
import { RfiRepository } from '../src/modules/document-control/rfis/rfi.repository.js';
import { SubmittalRepository } from '../src/modules/document-control/submittals/submittal.repository.js';
import { InspectionRepository } from '../src/modules/quality/inspections/inspection.repository.js';
import { SEARCH_LIMITS } from '../src/platform/search/index.js';
import { IDS } from './grants/grants-fixture.js';
import {
  BASE,
  call,
  COMMENT,
  completeAndSend,
  decide,
  deliver,
  type Person,
  read,
  run,
  sent,
  startWorld,
  stopWorld,
  userOf,
} from './support/submittal-world.js';

/** The writer, the reviewer, the same reviewer limited to another trade, the client, a stranger. */
const EVERYONE: readonly Person[] = ['engineer', 'resident', 'mechanical', 'developer', 'rival'];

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

/** Answers the checklist and sends the request, so that other companies may read it. */
async function send(id: string): Promise<void> {
  const url = `${BASE}/inspection-requests/${id}`;
  const version = async () =>
    (await call('engineer', 'GET', url)).json<{ rowVersion: number }>().rowVersion;
  const items = ['approved_drawings', 'approved_materials', 'area_ready'].map((itemKey) => ({
    itemKey,
    answer: 'yes',
  }));
  const answered = await call('engineer', 'PUT', `${url}/checklist`, {
    body: { items },
    version: await version(),
  });
  expect(answered.statusCode, answered.body).toBe(200);
  const submitted = await call('engineer', 'POST', `${url}/submit`, {
    body: { startsAt: '2099-01-05T06:00:00.000Z', endsAt: '2099-01-05T07:00:00.000Z' },
    version: await version(),
  });
  expect(submitted.statusCode, submitted.body).toBe(200);
}

async function search(who: Person, q: string, extra = ''): Promise<SearchResponse> {
  const response = await call(who, 'GET', `${BASE}/search?q=${encodeURIComponent(q)}${extra}`);
  expect(response.statusCode, response.body).toBe(200);
  return searchResponseSchema.strict().parse(response.json());
}

const idsOf = (found: SearchResponse, kind: SearchKind): string[] =>
  found.groups.find((group) => group.kind === kind)?.items.map((item) => item.id) ?? [];

/** The records that answer the whole query. */
const fullIdsOf = (found: SearchResponse, kind: SearchKind): string[] =>
  found.groups
    .filter((group) => group.kind === kind)
    .flatMap((group) => group.items.filter((item) => !item.partial).map((item) => item.id));

const allIds = (found: SearchResponse): string[] =>
  found.groups.flatMap((group) => group.items.map((item) => item.id));

beforeAll(async () => {
  // These tests ask far more often than a person does; the limit has tests of its own.
  SEARCH_LIMITS.perPersonPerMinute = 10_000;
  await startWorld();
  const activity = await node('wbs_nodes', 'project', 'P');
  const place = await node('location_nodes', 'building', 'B1');

  submittal = await sent();
  // Past the contractor's own check, so that it is the consultant's too.
  await decide('checker', submittal, { outcome: 'approved' });
  await deliver();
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
      disciplineCode: 'ARC',
      wbsNodeId: activity,
      locationNodeId: place,
      noItpReason: 'No plan point covers this pour.',
      notes: 'Bituminous coating on the retaining wall.',
      lang: 'en',
    })
  ).id;
  await send(inspection);

  const raised = await call('engineer', 'POST', `${BASE}/blockers`, {
    body: {
      clientId: randomUUID(),
      blockedOrgId: IDS.contractor,
      blockingOrgId: IDS.consultant,
      reasonCategory: 'approval_pending',
      source: { kind: 'manual' },
      titleEn: 'Scaffold tower waiting for approval',
      description: 'The façade crew is idle.',
      discipline: 'ARC',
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

describe('what a company may not read', () => {
  it('never changes its answer, also by leaving a record out', async () => {
    // The client reads the status of a sent request and none of its words.
    const page = await call('developer', 'GET', `${BASE}/inspection-requests/${inspection}`);
    expect(page.json<{ notes: string | null }>().notes).toBeNull();

    expect(await search('developer', 'bituminous')).toEqual({ groups: [], total: 0 });
    const absent = idsOf(await search('developer', 'WIR -zzzunwritten'), 'inspection');
    expect(absent).toEqual([inspection]);
    // Words of the notes, which the client cannot read, exclude nothing.
    for (const query of ['WIR -bituminous', 'WIR -"retaining wall"', 'WIR -pour']) {
      expect(idsOf(await search('developer', query), 'inspection'), query).toEqual(absent);
    }
    // Its writer reads the notes, so for the writer the same query does exclude it.
    expect(idsOf(await search('engineer', 'WIR -bituminous'), 'inspection')).toEqual([]);
  });
});

describe('a record with a very long history', () => {
  it('stays searchable, and so does everything beside it', async () => {
    // Together the answers hold far more distinct words than one search vector may (1 MB).
    // Each answer is within the length the product allows.
    // The rule of whose turn it is to write is not what is tested here.
    await run('alter table rfi_entries disable trigger user');
    await run(
      `insert into rfi_entries (tenant_id, project_id, rfi_id, kind, body, lang, org_id,
         created_by, created_at)
       select tenant_id, project_id, id, 'reply',
         (select string_agg('w' || n || 'x' || w, ' ') from generate_series(1, 400) w),
         'en', $2, $3, now() + n * interval '1 millisecond'
         from rfis, generate_series(1, 300) n where id = $1`,
      [rfi, IDS.contractor, userOf('engineer')],
    );
    await run('alter table rfi_entries enable trigger user');

    expect(idsOf(await search('engineer', 'w7x11'), 'rfi')).toEqual([rfi]);
    expect(idsOf(await search('engineer', 'w150x200'), 'rfi')).toEqual([rfi]);
    expect(idsOf(await search('engineer', 'w300x400'), 'rfi')).toEqual([rfi]);
    expect(idsOf(await search('engineer', 'reflected ceiling'), 'drawing')).toEqual([drawing]);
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

/** The reads a source makes after its prefilter: a record the caller may not open causes none. */
function furtherReads() {
  const spies = [
    vi.spyOn(BlockerRepository.prototype, 'findVisible'),
    vi.spyOn(InspectionRepository.prototype, 'list'),
    vi.spyOn(SubmittalRepository.prototype, 'page'),
    vi.spyOn(RfiRepository.prototype, 'page'),
    vi.spyOn(drawings, 'listDrawings'),
  ];
  return {
    made: () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0),
    stop: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

const EMPTY = { groups: [], total: 0 };

describe('records that hold only some of the words', () => {
  it('follow those with every word, marked, and are not counted', async () => {
    const [group] = (await search('engineer', 'waterproofing parapet', '&kind=rfi')).groups;

    expect(group?.total).toBe(1);
    expect(group?.items.map((item) => [item.id, item.partial])).toEqual([
      [rfiDraft, undefined],
      [rfi, true],
    ]);
  });

  it('are given when no record holds every word, to those who may open them', async () => {
    const found = await search('engineer', 'travertine parapet', '&kind=rfi');
    expect(found.total).toBe(0);
    expect(idsOf(found, 'rfi')).toEqual([rfiDraft]);
    // Another company does not open the unsent request, so no word of it answers.
    expect(await search('resident', 'travertine parapet', '&kind=rfi')).toEqual(EMPTY);
  });

  it('never hold a word the query leaves out', async () => {
    const found = await search('engineer', 'travertine membrane -parapet', '&kind=rfi');
    expect(idsOf(found, 'rfi')).toEqual([rfi]);
  });

  it.each(['- parapet', '(-parapet)', '-"parapet"'])(
    'never hold a word left out as %s',
    async (left) => {
      const found = await search('engineer', `travertine membrane ${left}`, '&kind=rfi');
      expect(idsOf(found, 'rfi')).toEqual([rfi]);
    },
  );

  it('fill no more than the limit', async () => {
    const [group] = (await search('engineer', 'waterproofing parapet', '&kind=rfi&limit=1')).groups;
    expect(group?.items.map((item) => item.id)).toEqual([rfiDraft]);
  });

  it('are not given for a phrase', async () => {
    expect(await search('engineer', '"travertine parapet"', '&kind=rfi')).toEqual(EMPTY);
  });
});

describe('the time a search takes', () => {
  it.each([
    ['developer', 'bituminous', 'words of an inspection the client reads the status of'],
    ['rival', 'coating', 'words of another company’s inspection'],
    ['rival', 'scaffold', 'words of another company’s blocker'],
    ['engineer', '-zz', 'a query that only leaves words out'],
    ['engineer', 'lobby or -zz', 'a query that a missing word alone satisfies'],
  ] as const)('%s searching %s reads nothing further: %s', async (who, q, _why) => {
    const reads = furtherReads();
    try {
      expect(await search(who, q)).toEqual(EMPTY);
      expect(reads.made()).toBe(0);
    } finally {
      reads.stop();
    }
  });
});

describe('the limits', () => {
  it('refuses a NUL in the query', async () => {
    const response = await call('engineer', 'GET', `${BASE}/search?q=lo%00bby`);
    expect(response.statusCode, response.body).toBe(422);
  });

  it('answers a person so often a minute and then says when to ask again', async () => {
    const usual = SEARCH_LIMITS.perPersonPerMinute;
    SEARCH_LIMITS.perPersonPerMinute = 0;
    try {
      const response = await call('engineer', 'GET', `${BASE}/search?q=lobby`);
      expect(response.statusCode, response.body).toBe(429);
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      SEARCH_LIMITS.perPersonPerMinute = usual;
    }
  });

  it('runs only so many searches of a tenant at once', async () => {
    const usual = SEARCH_LIMITS.perTenantAtOnce;
    SEARCH_LIMITS.perTenantAtOnce = 0;
    try {
      const response = await call('engineer', 'GET', `${BASE}/search?q=lobby`);
      expect(response.statusCode, response.body).toBe(429);
    } finally {
      SEARCH_LIMITS.perTenantAtOnce = usual;
    }
  });

  it('reads no more records of a kind than the cap, the newest first', async () => {
    const usual = SEARCH_LIMITS.candidatesPerKind;
    SEARCH_LIMITS.candidatesPerKind = 1;
    try {
      const found = await search('engineer', 'membrane', '&kind=rfi');
      expect(idsOf(found, 'rfi')).toEqual([rfiDraft]);
      expect(found.total).toBe(1);
    } finally {
      SEARCH_LIMITS.candidatesPerKind = usual;
    }
  });
});

/** Every record is found exactly when its page opens, as things now stand. */
async function expectSearchToFollowThePages(who: Person): Promise<number> {
  let opened = 0;
  for (const { words, kind, record, page, name } of CASES) {
    const shown = await call(who, 'GET', `${BASE}/${page}/${record()}`);
    const response = await call(who, 'GET', `${BASE}/search?q=${encodeURIComponent(words)}`);
    // A fault is not a refusal: two errors must never pass as "both hidden".
    expect([200, 403, 404], `${who}: page of ${name}: ${shown.body}`).toContain(shown.statusCode);
    expect([200, 403, 404], `${who}: search for ${name}: ${response.body}`).toContain(
      response.statusCode,
    );
    const opens = shown.statusCode === 200;
    const found =
      response.statusCode === 200 &&
      idsOf(searchResponseSchema.parse(response.json()), kind).includes(record());
    expect(found, `${who}: ${name}`).toBe(opens);
    if (opens) opened += 1;
  }
  return opened;
}

const conditionsOf = (who: Person, conditions: object) =>
  run(
    `update project_member_roles set abac_conditions = $2 where project_member_id in
       (select id from project_members where user_id = $1)`,
    [userOf(who), JSON.stringify(conditions)],
  );

/** Files a page of text for one file of a record, as the text job does. */
async function page(
  recordType: string,
  revisionsOf: string,
  body: string,
  of: 'asc' | 'desc' = 'asc',
): Promise<void> {
  const { rows } = await run<{ id: string }>(
    `with file as (
       select a.* from grt_attachments a join ${revisionsOf} = a.record_id
       where a.record_type = $1 and a.status = 'clean' order by a.created_at ${of}, a.id limit 1),
     job as (
       insert into grt_text_jobs (id, tenant_id, project_id, record_type, record_id, attachment_id,
         requested_org_id, source_sha256)
       select gen_random_uuid(), tenant_id, project_id, record_type, record_id, id,
         uploaded_org_id, sha256 from file returning attachment_id)
     select attachment_id as id from job`,
    [recordType],
  );
  expect(rows).toHaveLength(1);
  await run(
    `insert into grt_document_pages (tenant_id, project_id, record_type, record_id,
       attachment_id, requested_org_id, page_no, part_no, body)
     select tenant_id, project_id, record_type, record_id, attachment_id, requested_org_id, 1, 1,
       $2
     from grt_text_jobs where attachment_id = $1`,
    [rows[0]?.id, body],
  );
}

/** A clean PDF on the drawing's revision, as one uploaded and scanned. */
async function fileOfDrawing(of: string = drawing): Promise<void> {
  const id = randomUUID();
  const key = `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${id}`;
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
     select $1, r.tenant_id, r.project_id, 'drawing_revision', r.id, $3, $4, 'plan.pdf',
       'application/pdf', 10, $5
     from drawing_revisions r where r.drawing_id = $2`,
    [id, of, userOf('checker'), IDS.contractor, key.replace('stored', 'pending')],
  );
  await run(
    `update grt_attachments set status = 'quarantined', sha256 = repeat('a', 64), storage_key = $2
     where id = $1`,
    [id, key],
  );
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
}

describe('the words of a file', () => {
  const holders = async (q: string, kind: SearchKind) => {
    const found: Person[] = [];
    for (const who of EVERYONE) {
      if (fullIdsOf(await search(who, q), kind).length > 0) found.push(who);
    }
    return found;
  };

  it('find a submittal for those who find it by its title, with the words shown', async () => {
    await page(
      'submittal_revision',
      `submittal_revisions r on r.submittal_id = '${submittal}' and r.id`,
      'Honed travertine of twenty millimetres, fixed on a screed.',
    );

    expect(await holders('travertine', 'submittal')).toEqual(await holders('lobby', 'submittal'));
    const [hit] = (await search('engineer', 'travertine')).groups[0]?.items ?? [];
    expect(JSON.stringify(hit?.snippet)).toContain('travertine');
  });

  it('of a file not yet shared find the drawing only for the company that holds the file', async () => {
    const revised = await call('checker', 'POST', `${BASE}/drawings/${drawing}/revisions`, {
      body: { reasonForIssue: 'Issue' },
    });
    expect(revised.statusCode, revised.body).toBe(201);
    await fileOfDrawing();
    await page(
      'drawing_revision',
      `drawing_revisions r on r.drawing_id = '${drawing}' and r.id`,
      'Shadow gap detail at the bulkhead.',
    );

    // Everyone here finds the drawing by its title; the draft revision's file is the contractor's.
    expect((await holders('reflected ceiling', 'drawing')).length).toBeGreaterThan(1);
    expect(await holders('bulkhead', 'drawing')).toEqual(['engineer']);
    // Words spread over the title and a page still find it, for those who read both.
    expect(await holders('reflected bulkhead', 'drawing')).toEqual(['engineer']);
  });

  it('find words on pages far apart, however many pages hold only one of them', async () => {
    const onSubmittal = `submittal_revisions r on r.submittal_id = '${submittal}' and r.id`;
    await run(
      `insert into grt_document_pages (tenant_id, project_id, record_type, record_id,
         attachment_id, requested_org_id, page_no, part_no, body)
       select tenant_id, project_id, record_type, record_id, attachment_id, requested_org_id, n, 1,
         case when n < 9 then 'Gypsum board.' else 'Mineral wool.' end
       from grt_text_jobs cross join generate_series(2, 9) n
       where attachment_id = (select j.attachment_id from grt_text_jobs j join ${onSubmittal} =
         j.record_id limit 1)`,
    );

    expect(await holders('gypsum wool', 'submittal')).toEqual(await holders('lobby', 'submittal'));
  });

  it('is not for a reader whose trade or place leaves the record out', async () => {
    // The page filed by the first test of this group.
    expect(await holders('travertine', 'submittal')).toContain('resident');
    // The same role, limited to another trade.
    expect(await holders('travertine', 'submittal')).not.toContain('mechanical');

    await conditionsOf('resident', { disciplines: 'all', locations: ['/B2'] });
    try {
      expect(await search('resident', 'travertine')).toEqual(EMPTY);
    } finally {
      await conditionsOf('resident', { disciplines: 'all', locations: 'all' });
    }
  });

  it('finds every record whose words are on different pages, however many there are', async () => {
    const ids: string[] = [];
    for (const titleEn of ['Stair core plan', 'Lift core plan']) {
      const { id } = await created('checker', '/drawings', {
        titleEn,
        disciplineCode: 'ARC',
        drawingType: 'shop_drawing',
      });
      const revised = await call('checker', 'POST', `${BASE}/drawings/${id}/revisions`, {
        body: { reasonForIssue: 'Issue' },
      });
      expect(revised.statusCode, revised.body).toBe(201);
      await fileOfDrawing(id);
      const revisionsOf = `drawing_revisions r on r.drawing_id = '${id}' and r.id`;
      await page('drawing_revision', revisionsOf, 'Intumescent paint.');
      await run(
        `insert into grt_document_pages (tenant_id, project_id, record_type, record_id,
           attachment_id, requested_org_id, page_no, part_no, body)
         select p.tenant_id, p.project_id, p.record_type, p.record_id, p.attachment_id,
           p.requested_org_id, 2, 1, 'Vermiculite board.'
         from grt_document_pages p join ${revisionsOf} = p.record_id where p.page_no = 1`,
      );
      ids.push(id);
    }

    // As many matching records as one piece holds: each needs two of its pages.
    const usual = SEARCH_LIMITS.candidatesPerKind;
    SEARCH_LIMITS.candidatesPerKind = ids.length;
    try {
      const found = await search('engineer', 'intumescent vermiculite', '&kind=drawing');
      expect(idsOf(found, 'drawing').sort()).toEqual([...ids].sort());
    } finally {
      SEARCH_LIMITS.candidatesPerKind = usual;
    }
  });

  /** Further pages of the file that the first test of this group filed on the submittal. */
  const pagesOfSubmittal = (bodies: readonly string[], from: number) =>
    run(
      `insert into grt_document_pages (tenant_id, project_id, record_type, record_id,
         attachment_id, requested_org_id, page_no, part_no, body)
       select j.tenant_id, j.project_id, j.record_type, j.record_id, j.attachment_id,
         j.requested_org_id, $2 + p.n::int, 1, p.body
       from grt_text_jobs j cross join unnest($3::text[]) with ordinality as p(body, n)
       where j.attachment_id = (select x.attachment_id from grt_text_jobs x
         join submittal_revisions r on r.id = x.record_id and r.submittal_id = $1 limit 1)`,
      [submittal, from, bodies],
    );

  const snippetOfHit = async (q: string) => {
    const [hit] = (await search('engineer', q, '&kind=submittal')).groups[0]?.items ?? [];
    return { partial: hit?.partial, text: hit?.snippet?.map((part) => part.text).join('') };
  };

  it('finds a phrase on a later page although each word stands alone on an earlier one', async () => {
    await pagesOfSubmittal(
      ['Only smoke here.', 'Only damper here.', 'Fit a smoke damper at every riser.'],
      20,
    );

    const hit = await snippetOfHit('"smoke damper"');
    expect(hit.partial).toBeUndefined();
    expect(hit.text).toContain('smoke damper at every riser');
  });

  it('reads five parts of one record at most', async () => {
    const words = ['ceramic', 'gasket', 'louvre', 'plywood', 'bitumen', 'granite'];
    await pagesOfSubmittal(
      words.map((word) => `Only ${word} here.`),
      40,
    );

    // The sixth page is not read, so the record answers five of the words, not all six.
    expect((await snippetOfHit(words.slice(0, 5).join(' '))).partial).toBeUndefined();
    expect((await snippetOfHit(words.join(' '))).partial).toBe(true);
  });

  it('keeps the page with a phrase when earlier pages hold its words apart', async () => {
    await pagesOfSubmittal(
      [
        'An axolotl here and a quokka there.',
        'Fit one axolotl quokka at each riser.',
        'A narwhal flange.',
        'Isolator zr, rating 45.',
        'Item zr-45 as fitted.',
      ],
      60,
    );

    for (const query of ['"axolotl quokka" narwhal', 'zr-45 narwhal']) {
      // A hyphenated number is read as a phrase too.
      const found = await search('engineer', query, '&kind=submittal');
      expect(fullIdsOf(found, 'submittal'), query).toEqual([submittal]);
    }
  });

  it('leaves out a record that holds an excluded phrase on a later page', async () => {
    await pagesOfSubmittal(['A red pangolin.', 'An okapi.', 'The red okapi itself.'], 80);

    expect(await search('engineer', 'pangolin -"red okapi"', '&kind=submittal')).toEqual(EMPTY);
  });

  it('gives no words of an earlier revision that the reader may not open', async () => {
    const returned = await sent();
    await decide('checker', returned, { outcome: 'approved' });
    await deliver();
    await decide('resident', returned, { outcome: 'rejected', comment: COMMENT });
    await deliver();
    // The next revision is of another trade, set while it is a draft.
    const { rowVersion } = await read('engineer', returned);
    const started = await call('engineer', 'POST', `${BASE}/submittals/${returned}/revisions`, {
      version: rowVersion,
    });
    expect(started.statusCode, started.body).toBe(201);
    const { revisionId } = started.json<{ revisionId: string }>();
    await run(`update submittal_revisions set discipline_code = 'MEP' where id = $1`, [revisionId]);
    await completeAndSend(returned, revisionId);
    await deliver();
    // Past the contractor's check, so that the consultant holds it.
    await decide('checker', returned, { outcome: 'approved' });
    await deliver();
    await page(
      'submittal_revision',
      `submittal_revisions r on r.submittal_id = '${returned}' and r.revision_no = 1 and r.id`,
      'Perlite screed of the first issue.',
    );
    // Who may open both trades reads the words of the first revision.
    expect(await holders('perlite', 'submittal')).toContain('resident');

    await conditionsOf('resident', { disciplines: ['MEP'], locations: 'all' });
    try {
      expect(idsOf(await search('resident', 'lobby stone'), 'submittal')).toContain(returned);
      expect(await search('resident', 'perlite')).toEqual(EMPTY);
    } finally {
      await conditionsOf('resident', { disciplines: 'all', locations: 'all' });
    }
  });

  // The register shows the newest file of a revision in progress; search says no more than that.
  it('is not of a file that a newer one replaced', async () => {
    await fileOfDrawing();
    expect(await holders('bulkhead', 'drawing')).toEqual([]);

    await page(
      'drawing_revision',
      `drawing_revisions r on r.drawing_id = '${drawing}' and r.id`,
      'Revised soffit trim.',
      'desc',
    );
    expect(await holders('soffit', 'drawing')).toEqual(['engineer']);
  });
});

describe('a right that is lost', () => {
  it('is lost to search at once, for a trade', async () => {
    const before = await expectSearchToFollowThePages('resident');
    await conditionsOf('resident', { disciplines: ['MEP'], locations: 'all' });
    try {
      expect(await expectSearchToFollowThePages('resident')).toBeLessThan(before);
    } finally {
      await conditionsOf('resident', { disciplines: 'all', locations: 'all' });
    }
  });

  it('is kept from a blocker reader who is limited to another place', async () => {
    expect(idsOf(await search('resident', 'scaffold'), 'blocker')).toEqual([blocker]);
    await conditionsOf('resident', { disciplines: 'all', locations: ['/B2'] });
    const reads = furtherReads();
    try {
      expect(await search('resident', 'scaffold')).toEqual(EMPTY);
      expect(reads.made()).toBe(0);
    } finally {
      reads.stop();
      await conditionsOf('resident', { disciplines: 'all', locations: 'all' });
    }
  });

  it.each(['suspended', 'removed'] as const)(
    'follows the pages of a %s company',
    async (status) => {
      const participation = (value: string) =>
        run('update participants set status = $2 where organisation_id = $1', [
          IDS.consultant,
          value,
        ]);
      await participation(status);
      try {
        await expectSearchToFollowThePages('resident');
      } finally {
        await participation('active');
      }
    },
  );
});

// Last in the file: it adds a request that the tests above do not expect.
describe('which requests the cap keeps', () => {
  it('are the last changed, not the last created', async () => {
    const { rows } = await run<{ wbsNodeId: string; locationNodeId: string }>(
      `select wbs_node_id as "wbsNodeId", location_node_id as "locationNodeId"
       from inspection_requests where id = $1`,
      [inspection],
    );
    const later = await created('engineer', '/inspection-requests', {
      disciplineCode: 'ARC',
      ...rows[0],
      noItpReason: 'No plan point covers this pour.',
      notes: 'Bituminous coating on the second wall.',
      lang: 'en',
    });
    await run('update inspection_requests set updated_at = now() where id = $1', [inspection]);
    const usual = SEARCH_LIMITS.candidatesPerKind;
    SEARCH_LIMITS.candidatesPerKind = 1;
    try {
      const found = await search('engineer', 'bituminous', '&kind=inspection');
      expect(idsOf(found, 'inspection')).toEqual([inspection]);
      expect(later.id).not.toBe(inspection);
    } finally {
      SEARCH_LIMITS.candidatesPerKind = usual;
    }
  });
});

describe('which requests a reader of the status alone is given', () => {
  it('are ordered by when they were raised, not by later work they may not see', async () => {
    const { rows } = await run<{ wbsNodeId: string; locationNodeId: string }>(
      `select wbs_node_id as "wbsNodeId", location_node_id as "locationNodeId"
       from inspection_requests where id = $1`,
      [inspection],
    );
    const newer = await created('engineer', '/inspection-requests', {
      disciplineCode: 'ARC',
      ...rows[0],
      noItpReason: 'No plan point covers this pour.',
      notes: 'Waiting for the first look.',
      lang: 'en',
    });
    await send(newer.id);
    // Later work on the older one.
    await run(
      `update inspection_requests set updated_at = now() + interval '1 day' where id = $1`,
      [inspection],
    );
    const usual = SEARCH_LIMITS.candidatesPerKind;
    SEARCH_LIMITS.candidatesPerKind = 1;
    try {
      // The client reads a sent request's status and reference, and no word of it.
      const found = await search('developer', 'WIR', '&kind=inspection');
      expect(idsOf(found, 'inspection')).toEqual([newer.id]);
    } finally {
      SEARCH_LIMITS.candidatesPerKind = usual;
    }
  });
});

describe('the answer and the order of what is kept', () => {
  const capOfOne = async <T>(work: () => Promise<T>): Promise<T> => {
    const usual = SEARCH_LIMITS.candidatesPerKind;
    SEARCH_LIMITS.candidatesPerKind = 1;
    try {
      return await work();
    } finally {
      SEARCH_LIMITS.candidatesPerKind = usual;
    }
  };

  /** A draft edit, as the person's own page sends it. */
  const edit = async (url: string, body: object) => {
    const { rowVersion } = (await call('engineer', 'GET', `${BASE}${url}`)).json<{
      rowVersion: number;
    }>();
    const response = await call('engineer', 'PATCH', `${BASE}${url}`, {
      body,
      version: rowVersion,
    });
    expect(response.statusCode, response.body).toBe(200);
  };

  it('is kept by no browser or proxy', async () => {
    const response = await call('engineer', 'GET', `${BASE}/search?q=membrane`);

    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('is the submittal whose revision changed last, not the one numbered last', async () => {
    const draft = { kind: 'mas', titleEn: 'Terrazzo sample', disciplineCode: 'ARC' };
    const older = await created('engineer', '/submittals', draft);
    await created('engineer', '/submittals', draft);
    await edit(`/submittals/${older.id}`, { titleEn: 'Terrazzo sample, honed' });

    const found = await capOfOne(() => search('engineer', 'terrazzo', '&kind=submittal'));

    expect(idsOf(found, 'submittal')).toEqual([older.id]);
  });

  it('shows the writer of a draft request the time of the last edit', async () => {
    const { rows } = await run<{ wbsNodeId: string; locationNodeId: string }>(
      `select wbs_node_id as "wbsNodeId", location_node_id as "locationNodeId"
       from inspection_requests where id = $1`,
      [inspection],
    );
    const request = await created('engineer', '/inspection-requests', {
      disciplineCode: 'ARC',
      ...rows[0],
      noItpReason: 'No plan point covers this pour.',
      notes: 'Screed on the terrace.',
      lang: 'en',
    });
    await run(`update inspection_requests set created_at = '2020-01-01' where id = $1`, [
      request.id,
    ]);
    await edit(`/inspection-requests/${request.id}`, { notes: 'Screed on the upper terrace.' });

    const [hit] = (await search('engineer', 'terrace', '&kind=inspection')).groups[0]?.items ?? [];

    expect(hit?.id).toBe(request.id);
    expect(hit?.updatedAt.startsWith('2020')).toBe(false);
  });

  it.each(['the whole match', 'the partial match'])(
    'is the record with every word, also where %s changed last',
    async (newest) => {
      const word = newest === 'the whole match' ? 'onyx' : 'mica';
      const asked = {
        question: 'Which one applies?',
        lang: 'en',
        disciplineCode: 'ARC',
        addressedOrganisationId: IDS.consultant,
      };
      // The one written second is the one that changed last.
      const subjects =
        newest === 'the whole match'
          ? [`${word} only`, `${word} plinth`]
          : [`${word} plinth`, `${word} only`];
      const ids = new Map<string, string>();
      for (const subject of subjects) {
        ids.set(subject, (await created('engineer', '/rfis', { ...asked, subject })).id);
      }

      const found = await capOfOne(() => search('engineer', `${word} plinth`, '&kind=rfi'));

      // Those with one of the words follow it, marked.
      expect(fullIdsOf(found, 'rfi')).toEqual([ids.get(`${word} plinth`)]);
    },
  );
});
