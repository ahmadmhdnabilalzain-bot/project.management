/**
 * Who reads a variation at all: the parties of its contract, the client side and the consultants.
 * Another contractor of the same project learns nothing of it, not even that it exists. Real
 * application, sessions, tables and row-level security; only the identity provider is a stand-in.
 */
import type { VariationList } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { describeVariations } from '../src/modules/variations/variation.describe.js';
import { recordingLogger } from './events/support.js';
import { seatsOn } from './support/seats.js';
import {
  call,
  command,
  company,
  database,
  nameOf,
  priceUrl,
  PROJECT,
  read,
  run,
  submitted,
  TENANT,
  useVariationWorld,
  VARIATIONS,
  who,
} from './support/variation-session.js';

useVariationWorld();

/** Words that occur nowhere else. */
const TITLE = 'Quillfeather culvert';

const noticeFor = async (person: (typeof who)['rival'], id: string) => {
  const shown = await describeVariations(database, recordingLogger())(
    {
      tenantId: TENANT,
      userId: person.userId,
      organisationId: person.organisationId,
      locale: 'en',
    },
    [{ type: 'variation', id, projectId: PROJECT }],
  );
  return shown.get(id);
};

describe('another contractor of the project', () => {
  it('learns nothing of a variation on list, record, price, search or notice', async () => {
    const { id } = await submitted({ titleEn: TITLE });

    const list = await call(who.rival, 'GET', VARIATIONS);
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json<VariationList>().items).toEqual([]);
    for (const url of [`${VARIATIONS}/${id}`, priceUrl(id)]) {
      const answer = await call(who.rival, 'GET', url);
      expect(answer.statusCode, answer.body).toBe(404);
      expect(answer.body).not.toContain(TITLE);
    }
    const edit = await call(who.rival, 'PATCH', `${VARIATIONS}/${id}`, {
      body: { titleEn: 'Theirs' },
      version: 1,
    });
    expect(edit.statusCode, edit.body).toBe(404);
    expect((await command(who.rival, id, 'withdraw')).statusCode).toBe(404);
    const found = await call(who.rival, 'GET', `/api/v1/projects/${PROJECT}/search?q=Quillfeather`);
    expect(found.statusCode, found.body).toBe(200);
    expect(found.body).not.toContain(id);
    expect(await noticeFor(who.rival, id)).toBeUndefined();
  });
});

describe('the contract, the client side and the consultants', () => {
  it('still read it, and are told of it', async () => {
    const { id } = await submitted({ titleEn: TITLE });

    for (const person of [
      who.surveyor,
      who.manager,
      who.director,
      who.representative,
      who.costConsultant,
      who.certifier,
      who.consultantQs,
    ]) {
      expect((await read(person, id)).titleEn, nameOf(person)).toBe(TITLE);
      expect(await noticeFor(person, id), nameOf(person)).toMatchObject({ title: TITLE });
    }
  });

  it('include a consultant and a PMC who are no party of the contract', async () => {
    const { id } = await submitted({ titleEn: TITLE });

    for (const [type, role, name] of [
      ['mep_consultant', 'certifier', 'Ductline'],
      ['pmc', 'developer_representative', 'Meridian'],
    ] as const) {
      const outside = await seatsOn(run, TENANT).seat(PROJECT);
      await company(outside, type, role, name);
      expect((await read(outside, id)).titleEn, type).toBe(TITLE);
    }
  });
});
