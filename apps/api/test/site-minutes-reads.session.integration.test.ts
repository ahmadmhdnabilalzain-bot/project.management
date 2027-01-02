import { issuedMinutesSchema, latestMinutesSchema, meetingActionDetailSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  BASE,
  client,
  consultant,
  contractor,
  drafted,
  fixtureRun,
  issue,
  meeting,
  note,
  outsider,
  parsed,
  party,
  read,
  recordOnly,
  setStanding,
  task,
  type Party,
} from './support/minutes-world.js';

/** What the screens of minutes read: the choices of the draft, and the latest issued version. */
const LATEST = `${BASE}/minutes/latest`;

const latestOf = async (who: Party) => {
  const answer = await read(who, LATEST);
  expect(answer.statusCode, answer.body).toBe(200);
  return latestMinutesSchema.parse(answer.json()).latest;
};

const issuedOf = async (code: string, items: object[]) => {
  const held = await meeting(code);
  const page = await drafted(held.id, items);
  const after = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
  return issuedMinutesSchema.parse(after.issued);
};

describe('the latest issued minutes', () => {
  // Runs first: it reads a project on which nothing is issued yet.
  it('are_empty_until_something_is_issued', async () => {
    const held = await meeting('NONE');
    await drafted(held.id, [note('Only a draft')]);

    for (const who of [consultant, contractor, client, outsider]) {
      expect(await latestOf(who)).toBeNull();
    }
  });

  it('are_the_newest_the_company_has_an_item_of', async () => {
    const first = await issuedOf('ONE', [note('For everybody')]);
    const second = await issuedOf('TWO', [
      note('Inside the consultant', { visibility: 'restricted' }),
    ]);

    // The client was not invited and finds the minutes here: no meeting of theirs leads to them.
    expect((await latestOf(client))?.id).toBe(first.id);
    expect((await latestOf(contractor))?.id).toBe(first.id);
    expect((await latestOf(consultant))?.id).toBe(second.id);
    // Neither invited, nor on the client side, nor tagged: nothing, and no hint that there is any.
    expect(await latestOf(outsider)).toBeNull();
  });

  it('are_found_by_a_company_that_is_only_tagged', async () => {
    const tagged = await party('main_contractor', 'project_manager');
    const issued = await issuedOf('TAG', [
      note('For the tagged one', {
        visibility: 'restricted',
        taggedOrganisationIds: [tagged.person.organisationId],
      }),
    ]);

    const found = await latestOf(tagged);

    expect(found?.id).toBe(issued.id);
    expect(found?.items.map((item) => item.textEn)).toEqual(['For the tagged one']);
    expect(found?.withoutCopy).toEqual([]);
  });
});

describe('a company that no longer takes part', () => {
  it('is_told_nothing_of_the_latest_minutes_it_was_given', async () => {
    const leaver = await party('main_contractor', 'project_manager');
    await issuedOf('LEFT', [
      note('For the one who leaves', {
        visibility: 'restricted',
        taggedOrganisationIds: [leaver.person.organisationId],
      }),
    ]);
    expect(await latestOf(leaver)).not.toBeNull();
    // Invited again and not yet joined: the person still holds the seat and its permissions.
    await fixtureRun(`update participants set status = 'invited' where id = $1`, [
      leaver.person.participantId,
    ]);

    const answer = await read(leaver, LATEST);

    expect(answer.statusCode, answer.body).toBe(404);
  });
});

describe('an action', () => {
  it('leads_to_its_minutes_also_for_a_company_that_was_not_invited', async () => {
    const issued = await issuedOf('LINK', [task('Send the method statement')]);
    const actionId = issued.items[0]?.action?.id ?? '';

    const answer = await read(client, `${BASE}/meeting-actions/${actionId}`);

    expect(answer.statusCode, answer.body).toBe(200);
    expect(meetingActionDetailSchema.parse(answer.json()).minutesId).toBe(issued.id);
  });
});

describe('the draft of the minutes', () => {
  it('does_not_offer_a_person_who_was_absent', async () => {
    const held = await meeting('AWAY', { attendance: 'absent' });

    const { draft } = await drafted(held.id, [note('Progress')]);

    expect(draft?.people).toEqual([]);
  });

  it('names_who_can_be_asked_or_tagged_and_who_attended', async () => {
    const painters = await recordOnly('Painting works');
    const stopped = await party('main_contractor', 'project_manager');
    await setStanding(stopped, 'suspended');
    const held = await meeting('PICK');

    const { draft } = await drafted(held.id, [note('Progress')]);

    const companies = new Map(draft?.companies.map((one) => [one.organisationId, one]));
    for (const who of [consultant, contractor, client, outsider]) {
      expect(companies.get(who.person.organisationId)).toMatchObject({ hasLogin: true });
    }
    expect(companies.get(painters)).toMatchObject({
      name: { nameEn: 'Painting works' },
      hasLogin: false,
    });
    // A company that takes no part now can be asked nothing, so it is not offered.
    expect(companies.has(stopped.person.organisationId)).toBe(false);
    expect(draft?.people).toEqual([
      {
        userId: contractor.person.userId,
        organisationId: contractor.person.organisationId,
        name: 'Person',
      },
    ]);
  });
});
