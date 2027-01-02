/**
 * Which forms the other parties read, and who is given them later (M18-3a, L-061): joining after
 * the submission, coming back from a suspension, and what a company without the draft can see.
 */
import { formChoiceListSchema, formSubmissionDetailSchema } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checklist, item } from '../src/modules/forms/seed/checklist-parts.js';
import {
  answers,
  client,
  code,
  consultant,
  draft,
  filler,
  get,
  place,
  read,
  rival,
  run,
  send,
  stepUp,
  submit,
  startFormWorld,
  stopFormWorld,
  versionId,
} from './support/form-filling-world.js';
import {
  announceActivation,
  asMigrator,
  atOnce,
  copyHolders,
  join,
  limit,
  secondPlace,
  seedForm,
  setStatus,
  whileHeld,
} from './support/form-sharing-world.js';
import { migrationUnit } from './support/migration-stepping.js';
import type { Person } from './support/seats.js';

beforeAll(startFormWorld);
afterAll(stopFormWorld);

const PLAIN = 'test.plain_checklist';
const INSPECTION = 'test.inspection';
const SIGNED_BY_PARTY = 'test.signed_by_consultant';
const FOR_CONSULTANTS = 'test.for_consultants';
const TWO_PLACES = 'test.two_places';
const NO_SIGNATURE = 'test.no_signature';

const own = (key: string, kind: 'checklist' | 'inspection') =>
  checklist({
    key,
    kind,
    title: ['A check of the test', 'فحص للاختبار'],
    items: [item('fine', ['All is well', 'كل شيء سليم'])],
  });

const ownAnswers = () => {
  const { area, inspected_on } = answers();
  return { area, inspected_on, fine: { value: 'yes' } };
};

beforeAll(async () => {
  await seedForm(own(PLAIN, 'checklist'));
  await seedForm(own(INSPECTION, 'inspection'));
});

async function submitted(key: string): Promise<string> {
  const response = await send(filler, 'POST', '/form-submissions', {
    versionId: await versionId(filler, key),
    values: ownAnswers(),
  });
  expect(response.statusCode, response.body).toBe(201);
  const { id } = formSubmissionDetailSchema.parse(response.json());
  await submit(id);
  return id;
}

const status = async (person: Person, id: string) =>
  (await get(person, `/form-submissions/${id}`)).statusCode;

const viewers = () => [consultant.organisationId, client.organisationId].sort();

describe('the kinds that are shared', () => {
  it('a_plain_checklist_stays_with_its_company', async () => {
    const id = await submitted(PLAIN);
    expect(await copyHolders(id)).toEqual([]);
    expect(await status(consultant, id)).toBe(404);
    await announceActivation(consultant);
    expect(await copyHolders(id)).toEqual([]);
    expect(await status(filler, id)).toBe(200);
  });

  it('an_inspection_is_read_by_the_consultant_and_the_client', async () => {
    const id = await submitted(INSPECTION);
    expect(await copyHolders(id)).toEqual(viewers());
    expect(await status(consultant, id)).toBe(200);
    expect(await status(client, id)).toBe(200);
    expect(await status(rival, id)).toBe(404);
  });
});

describe('a company that becomes active later', () => {
  it('is_given_nothing_while_suspended_and_everything_submitted_on_its_return', async () => {
    const late = await join('lead_consultant', 'resident_engineer');
    await setStatus(late, 'suspended');
    const first = (await submit((await draft(answers())).id)).id;
    const plain = await submitted(PLAIN);
    const unsubmitted = (await draft(answers())).id;
    expect(await copyHolders(first)).not.toContain(late.organisationId);

    await setStatus(late, 'active');
    expect(await status(late, first)).toBe(404);
    await announceActivation(late);

    expect(await status(late, first)).toBe(200);
    expect(await status(late, plain)).toBe(404);
    expect(await status(late, unsubmitted)).toBe(404);
    expect(await copyHolders(unsubmitted)).toEqual([]);
    expect(await status(rival, first)).toBe(404);
  });

  it('is_given_a_filling_companys_forms_when_that_company_returns', async () => {
    const first = (await submit((await draft(answers())).id)).id;
    await setStatus(filler, 'suspended');
    const late = await join('developer', 'developer_representative');
    await announceActivation(late);
    expect(await copyHolders(first)).not.toContain(late.organisationId);

    await setStatus(filler, 'active');
    await announceActivation(filler);
    expect(await copyHolders(first)).toContain(late.organisationId);
  });
});

describe('a company activated while a form is being submitted', () => {
  it('is_given_that_form_too', async () => {
    const late = await join('lead_consultant', 'resident_engineer');
    await setStatus(late, 'suspended');
    // One submitted before, so that the consumer has something to grant either way.
    await submit((await draft(answers())).id);
    const inFlight = (await draft(answers())).id;

    // The submission reads who is active, then waits to write its grants; the company is
    // activated and the consumer runs before the submission commits.
    await whileHeld('lock table record_party_grant in exclusive mode', [
      async () => {
        await submit(inFlight);
      },
      async () => {
        await setStatus(late, 'active');
        await announceActivation(late);
      },
    ]);

    expect(await status(late, inFlight)).toBe(200);
  });
});

describe('who a form asks for', () => {
  it('is_offered_only_to_the_kind_of_company_its_audience_names', async () => {
    const base = own(FOR_CONSULTANTS, 'inspection');
    await seedForm({ ...base, audience: { parties: ['consultant'] } });
    const offered = await get(filler, '/form-choices');
    const keys = formChoiceListSchema.parse(offered.json()).items.map((one) => one.key);
    expect(keys).toContain(INSPECTION);
    expect(keys).not.toContain(FOR_CONSULTANTS);
  });

  it('is_signed_only_by_the_kind_of_company_its_signature_names', async () => {
    const base = own(SIGNED_BY_PARTY, 'inspection');
    await seedForm({
      ...base,
      sections: base.sections.map((section) => ({
        ...section,
        fields: section.fields.map((field) =>
          'signerPermission' in field ? { ...field, signerParty: 'consultant' } : field,
        ),
      })),
    });
    const response = await send(filler, 'POST', '/form-submissions', {
      versionId: await versionId(filler, SIGNED_BY_PARTY),
      values: ownAnswers(),
    });
    const made = formSubmissionDetailSchema.parse(response.json());
    const refused = await send(
      filler,
      'POST',
      `/form-submissions/${made.id}/signature-challenges`,
      {},
      made.rowVersion,
    );
    expect(refused.statusCode, refused.body).toBe(403);
    expect(code(refused)).toBe('FORBIDDEN');
  });
});

describe('a submission', () => {
  const start = async (key: string, values: object) => {
    const response = await send(filler, 'POST', '/form-submissions', {
      versionId: await versionId(filler, key),
      values,
    });
    expect(response.statusCode, response.body).toBe(201);
    return formSubmissionDetailSchema.parse(response.json());
  };

  it('is_refused_when_any_place_it_names_is_outside_what_the_person_now_has', async () => {
    const base = own(TWO_PLACES, 'inspection');
    await seedForm({
      ...base,
      sections: base.sections.map((section) =>
        section.key === 'checks'
          ? {
              ...section,
              fields: [
                ...section.fields,
                {
                  key: 'also_at',
                  type: 'location',
                  label: { en: 'Also at', ar: 'وأيضا في' },
                },
              ],
            }
          : section,
      ),
    });
    const made = await start(TWO_PLACES, {
      ...ownAnswers(),
      also_at: { lbsNodeId: await secondPlace() },
    });
    await limit(filler, 'all', [place]);
    await stepUp(filler);
    const refused = await send(
      filler,
      'POST',
      `/form-submissions/${made.id}/signature-challenges`,
      {},
      made.rowVersion,
    );
    await limit(filler, 'all', 'all');
    expect(refused.statusCode, refused.body).toBe(403);
  });

  it('is_taken_once_when_it_is_sent_twice_at_the_same_moment', async () => {
    const base = own(NO_SIGNATURE, 'inspection');
    await seedForm({
      ...base,
      sections: base.sections.filter((section) => section.key !== 'sign_off'),
    });
    const made = await start(NO_SIGNATURE, ownAnswers());
    const both = await atOnce(
      made.id,
      [1, 2].map(
        () => () =>
          send(filler, 'POST', `/form-submissions/${made.id}/submit`, {}, made.rowVersion),
      ),
    );
    expect(both.map((one) => one.statusCode).sort()).toEqual([200, 409]);
    expect((await read(filler, made.id)).revisions).toHaveLength(1);
  });
});

describe('an installation that had the shipped forms as plain checklists', () => {
  const SHIPPED = ['hse.housekeeping_weekly', 'hse.plant_prestart', 'hse.scaffold_weekly'];
  const kinds = async () => {
    const { rows } = await run(
      'select kind from form_definition where key = any($1) order by key',
      [SHIPPED],
    );
    return (rows as { kind: string }[]).map((row) => row.kind);
  };
  const filled = async () => (await submit((await draft(answers())).id)).id;

  it('shares_them_once_upgraded', async () => {
    // As an installation seeded by the release before: a seeder never changes the kind.
    await run(`update form_definition set kind = 'checklist' where key = any($1)`, [SHIPPED]);
    expect(await status(consultant, await filled())).toBe(404);

    await asMigrator(
      migrationUnit('M18-3b').statements.filter((one) => one.includes('"form_definition"')),
    );

    expect(await kinds()).toEqual(['safety', 'safety', 'safety']);
    expect(await status(consultant, await filled())).toBe(200);
  });
});
