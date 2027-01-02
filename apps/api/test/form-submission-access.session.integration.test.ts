/**
 * Who may fill in and read a form (M18-3a, L-061), with real sessions: a person limited to a trade
 * or to part of the site, and the consultant and the client side after it is submitted.
 */
import {
  attachmentListSchema,
  formSubmissionDetailSchema,
  formSubmissionListSchema,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { Principal, RoleId } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formSubmissionFiles } from '../src/modules/forms/submissions/submission.attachments.js';
import {
  PROJECT,
  TENANT,
  answers,
  attach,
  client,
  consultant,
  database,
  draft,
  filler,
  get,
  place,
  read,
  rival,
  run,
  send,
  submit,
  startFormWorld,
  stopFormWorld,
} from './support/form-filling-world.js';
import { principalFor } from './support/attachments-fixtures.js';
import type { Person } from './support/seats.js';

beforeAll(startFormWorld);
afterAll(stopFormWorld);

/** Narrows a seat, as the company's administrator does for a trade or an area. */
const limit = (person: Person, disciplines: unknown, locations: unknown) =>
  run(
    `update project_member_roles set abac_conditions =
       jsonb_build_object('disciplines', $2::jsonb, 'locations', $3::jsonb) where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, JSON.stringify(disciplines), JSON.stringify(locations)],
  );
const limitFiller = (disciplines: unknown, locations: unknown) =>
  limit(filler, disciplines, locations);

const filesOf = (person: Person, id: string) =>
  get(person, `/attachments?recordType=form_submission&recordId=${id}&limit=50`);
const fileIds = async (person: Person, id: string) => {
  const response = await filesOf(person, id);
  expect(response.statusCode, response.body).toBe(200);
  return attachmentListSchema.parse(response.json()).items.map((item) => item.id);
};

/** Another building, made once. */
let third: Promise<string> | undefined;
const blockThree = (): Promise<string> =>
  (third ??= run(
    `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, 'building', 'B3', 'Block 3', '/B3', 0, $3, $3) returning id`,
    [TENANT, PROJECT, filler.userId],
  ).then(({ rows }) => (rows[0] as { id: string }).id));

describe('a person limited to a trade or to part of the site', () => {
  afterAll(() => limitFiller('all', 'all'));

  it('fills_in_and_submits_a_form_when_limited_to_a_trade', async () => {
    await limitFiller(['civil'], 'all');
    const made = await draft(answers());
    const submitted = await submit(made.id);
    expect(submitted).toMatchObject({ status: 'submitted', revisionNo: 1 });
    const log = formSubmissionListSchema.parse((await get(filler, '/form-submissions')).json());
    expect(log.items.map((item) => item.id)).toContain(made.id);
  });

  it('keeps_a_draft_without_a_place_and_submits_only_with_one_of_their_own', async () => {
    const elsewhere = await blockThree();
    await limitFiller('all', [place]);
    const made = await draft({ walkways_clear: { value: 'yes' } });
    const put = (values: object, version: number) =>
      send(filler, 'PUT', `/form-submissions/${made.id}/values`, { values }, version);
    const { area: _area, ...unplaced } = answers();
    const saved = await put(unplaced, made.rowVersion);
    expect(saved.statusCode, saved.body).toBe(200);
    const abroad = await put(
      answers({ area: { lbsNodeId: elsewhere } }),
      formSubmissionDetailSchema.parse(saved.json()).rowVersion,
    );
    expect(abroad.statusCode, abroad.body).toBe(403);
    const placed = await put(answers(), formSubmissionDetailSchema.parse(saved.json()).rowVersion);
    expect(placed.statusCode, placed.body).toBe(200);
    expect(await submit(made.id)).toMatchObject({ status: 'submitted' });
  });

  it('does_not_drop_a_correction_back_into_a_place_outside_their_limit', async () => {
    await limitFiller('all', 'all');
    const first = await submit((await draft(answers())).id);
    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${first.id}/correct`,
      { reason: 'Wrong block.' },
      first.rowVersion,
    );
    const { area: _area, ...unplaced } = answers();
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${first.id}/values`,
      { values: unplaced },
      formSubmissionDetailSchema.parse(opened.json()).rowVersion,
    );
    await limitFiller('all', [randomUUID(), await blockThree()]);
    const dropped = await send(
      filler,
      'POST',
      `/form-submissions/${first.id}/drop-correction`,
      {},
      formSubmissionDetailSchema.parse(saved.json()).rowVersion,
    );
    expect(dropped.statusCode, dropped.body).toBe(403);
  });
});

describe('who reads a filled-in form', () => {
  it('lets_the_consultant_and_the_client_read_a_submitted_safety_form_and_never_a_draft', async () => {
    const half = await draft(answers());
    for (const viewer of [consultant, client]) {
      const unseen = await get(viewer, `/form-submissions/${half.id}`);
      expect(unseen.statusCode, unseen.body).toBe(404);
    }
    const shown = await attach(filler, half.id);
    const unused = await attach(filler, half.id);
    const withPhoto = answers({ walkways_clear: { value: 'yes', photos: [shown] } });
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${half.id}/values`,
      { values: withPhoto },
      half.rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    const first = await submit(half.id);
    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${first.id}/correct`,
      { reason: 'Not yet for others.' },
      first.rowVersion,
    );
    const changed = await send(
      filler,
      'PUT',
      `/form-submissions/${first.id}/values`,
      { values: answers({ walkways_clear: { value: 'no', note: 'Unsigned.' } }) },
      formSubmissionDetailSchema.parse(opened.json()).rowVersion,
    );
    const current = formSubmissionDetailSchema.parse(changed.json());
    for (const viewer of [consultant, client]) {
      const seen = await read(viewer, first.id);
      expect(seen).toMatchObject({
        status: 'submitted',
        revisionNo: 1,
        isMine: false,
        values: withPhoto,
        locationNodeId: place,
      });
      expect(seen.revisions).toEqual(first.revisions);
      const listed = async (status: string) =>
        formSubmissionListSchema
          .parse((await get(viewer, `/form-submissions?status=${status}&limit=100`)).json())
          .items.map((item) => item.id);
      expect(await listed('submitted')).toContain(first.id);
      expect(await listed('draft')).toEqual([]);
      for (const verb of ['correct', 'drop-correction']) {
        const refused = await send(
          viewer,
          'POST',
          `/form-submissions/${first.id}/${verb}`,
          verb === 'correct' ? { reason: 'No.' } : {},
          current.rowVersion,
        );
        expect([403, 404], refused.body).toContain(refused.statusCode);
      }
    }
    expect(await fileIds(consultant, first.id)).toEqual([shown]);
    expect((await fileIds(filler, first.id)).sort()).toEqual([shown, unused].sort());
    const files = formSubmissionFiles(database);
    const seats = new Map([
      [consultant, ['resident_engineer', 'consultant', 'lead_consultant']],
      [filler, ['project_manager', 'contractor', 'main_contractor']],
      [rival, ['project_manager', 'contractor', 'enabling_contractor']],
    ] as const);
    const ask = async (person: Person, fileId: string) => {
      const [role, partyType, partyTypeId] = seats.get(person) ?? [];
      const built = principalFor(role as RoleId, {
        tenantId: TENANT,
        projectId: PROJECT,
        userId: person.userId,
        orgId: person.organisationId,
      });
      const scope = {
        tenantId: TENANT,
        projectId: PROJECT,
        partyOrgId: person.organisationId,
        // The fixture's own trade and place lists name another site's.
        principal: {
          ...built,
          partyType,
          partyTypeId,
          assignments: built.assignments.map(({ roleId, scope: at }) => ({
            roleId,
            scope: at,
            disciplines: 'all' as const,
            locationPrefixes: 'all' as const,
          })),
        } as Principal,
      };
      return (await files.readableFiles?.(scope, [fileId]))?.has(fileId);
    };
    expect(await ask(consultant, shown)).toBe(true);
    expect(await ask(consultant, unused)).toBe(false);
    expect(await ask(filler, unused)).toBe(true);
    expect(await ask(rival, shown)).toBe(false);
    const other = await get(rival, `/form-submissions/${first.id}`);
    expect(other.statusCode, other.body).toBe(404);
  });

  it('judges_a_viewer_limited_to_a_place_by_what_was_submitted_in_every_revision', async () => {
    const elsewhere = await blockThree();
    const first = await submit((await draft(answers())).id);
    const photo = await attach(filler, first.id);
    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${first.id}/correct`,
      { reason: 'Other block.' },
      first.rowVersion,
    );
    const moved = await send(
      filler,
      'PUT',
      `/form-submissions/${first.id}/values`,
      {
        values: answers({
          area: { lbsNodeId: elsewhere },
          walkways_clear: { value: 'yes', photos: [photo] },
        }),
      },
      formSubmissionDetailSchema.parse(opened.json()).rowVersion,
    );
    expect(moved.statusCode, moved.body).toBe(200);

    // The open draft stands elsewhere: what the viewer reads is still what was submitted.
    await limit(consultant, 'all', [place]);
    expect((await get(consultant, `/form-submissions/${first.id}`)).statusCode).toBe(200);
    expect((await filesOf(consultant, first.id)).statusCode).toBe(200);

    await submit(first.id);
    for (const places of [[place], [elsewhere]]) {
      await limit(consultant, 'all', places);
      const record = await get(consultant, `/form-submissions/${first.id}`);
      expect(record.statusCode, record.body).toBe(404);
      expect((await filesOf(consultant, first.id)).statusCode).toBe(404);
    }
    await limit(consultant, 'all', [place, elsewhere]);
    expect((await read(consultant, first.id)).revisions).toHaveLength(2);
    expect(await fileIds(consultant, first.id)).toEqual([photo]);
    await limit(consultant, 'all', 'all');
  });
});
