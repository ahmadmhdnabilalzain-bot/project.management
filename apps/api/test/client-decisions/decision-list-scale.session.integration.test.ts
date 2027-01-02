/**
 * The list of a person limited to one trade, on a project with 5,000 decisions of which every
 * hundredth is theirs: the database hands out their page, whatever lies between.
 */
import type { DecisionListResponse } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  call,
  run,
  startStory,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';

const ROLES = `update project_member_roles set abac_conditions = jsonb_build_object(
    'disciplines', $2::jsonb, 'locations', 'all')
  where role_key = 'project_manager'
    and project_member_id in (select id from project_members where user_id = $1)`;

beforeAll(async () => {
  await startStory();
  const seed = await call('manager', 'POST', '/client-decisions', {
    body: {
      titleEn: 'Seed',
      category: 'scope_choice',
      disciplineCode: 'MEP',
      lang: 'en',
      addressedOrganisationId: IDS.client,
      dueDate: '2099-03-01',
      dueReasonCode: 'no_programme_link',
    },
  });
  expect(seed.statusCode, seed.body).toBe(201);
  const { id } = seed.json<{ id: string }>();
  // Rows copied from one the product wrote, with the grant the product gave it. The generated
  // columns are left to the database.
  const table = await run(
    `select string_agg(quote_ident(column_name), ', ' order by ordinal_position) as columns
       from information_schema.columns
      where table_schema = 'public' and table_name = 'client_decisions' and is_generated = 'NEVER'`,
    [],
  );
  const columns = (table.rows as { columns: string }[])[0]?.columns ?? '';
  const copied = columns.replace(/(\S+?)(,|$)/g, 'copy.$1$2');
  await run(
    `with copies as (
       insert into client_decisions (${columns})
       select ${copied}
         from client_decisions d, generate_series(1, 5000) n,
              lateral jsonb_populate_record(d, jsonb_build_object(
                'id', gen_random_uuid(),
                'discipline_code', case when n % 100 = 0 then 'MEP' else 'ARC' end,
                'due_on', (date '2030-01-01' + n))) copy
        where d.id = $1
       returning id)
     insert into record_party_grant
     select (jsonb_populate_record(g, jsonb_build_object(
         'id', gen_random_uuid(), 'record_id', copies.id))).*
       from record_party_grant g, copies
      where g.record_id = $1`,
    [id],
  );
  await run(ROLES, [userOf('manager'), '["MEP"]']);
}, 120_000);
afterAll(stopStory);

describe('the log of a project with 5,000 decisions', () => {
  it('pages through the fifty of one trade, and only those', async () => {
    const titles: string[] = [];
    const times: number[] = [];
    let cursor: string | null = null;
    do {
      const started = performance.now();
      const response = await call(
        'manager',
        'GET',
        `/client-decisions?limit=20${cursor === null ? '' : `&cursor=${cursor}`}`,
      );
      times.push(Math.round(performance.now() - started));
      expect(response.statusCode, response.body).toBe(200);
      const page = response.json<DecisionListResponse>();
      titles.push(...page.data.map((item) => item.disciplineCode ?? ''));
      cursor = page.page.nextCursor;
    } while (cursor !== null);

    process.stdout.write(`list of 5,001 decisions, milliseconds per page: ${times.join(', ')}\n`);
    // Three pages of twenty hold them: the database did the narrowing, not the reader of pages.
    expect(times).toHaveLength(3);
    expect(titles).toHaveLength(51);
    expect(new Set(titles)).toEqual(new Set(['MEP']));
  });
});
