import { randomUUID } from 'node:crypto';
import { issuedMinutesSchema, meetingMinutesSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  BASE,
  alsoSeat,
  asCompany,
  client,
  consultant,
  contractor,
  drafted,
  fixtureRun,
  holding,
  issue,
  meeting,
  minutesUrl,
  note,
  outsider,
  parsed,
  party,
  read,
  recordOnly,
  setStanding,
  task,
  write,
  type Party,
} from './support/minutes-world.js';

/** Issuing when a company was suspended or removed since the meeting, or has no login. */
const give = (who: Party, minutesId: string, organisationId: string) =>
  write(who, 'POST', `${BASE}/minutes/${minutesId}/copies`, { organisationId });

const issuedOf = async (meetingId: string, items: object[]) => {
  const page = await drafted(meetingId, items);
  const after = parsed(await issue(consultant, meetingId, page.draft?.rowVersion ?? 0));
  if (!after.issued) throw new Error('Nothing was issued.');
  return after.issued;
};

const textsFor = async (who: Party, minutesId: string) => {
  const answer = await read(who, `${BASE}/minutes/${minutesId}`);
  if (answer.statusCode !== 200) return answer.statusCode;
  return issuedMinutesSchema.parse(answer.json()).items.map((item) => item.textEn);
};

describe('minutes of a meeting whose company was suspended since', () => {
  it('are_issued_and_the_chair_gives_the_copy_once_it_is_active_again', async () => {
    const stopped = await party('main_contractor', 'project_manager');
    const orgId = stopped.person.organisationId;
    const held = await meeting('SUSP', { alsoInvite: [stopped] });
    await setStanding(stopped, 'suspended');
    const issued = await issuedOf(held.id, [
      note('For everybody'),
      note('For the suspended one', { visibility: 'restricted', taggedOrganisationIds: [orgId] }),
    ]);
    expect(issued.withoutCopy).toEqual([
      expect.objectContaining({ organisationId: orgId, reason: 'suspended', mayGive: false }),
    ]);
    expect(issued.attendees.map((one) => one.organisationId)).toContain(orgId);
    expect(await textsFor(stopped, issued.id)).toBe(404);
    const early = await give(consultant, issued.id, orgId);
    expect(early.statusCode, early.body).toBe(422);

    await setStanding(stopped, 'active');
    const page = parsed(await read(consultant, minutesUrl(held.id)));
    expect(page.issued?.withoutCopy).toEqual([expect.objectContaining({ mayGive: true })]);
    expect((await give(contractor, issued.id, orgId)).statusCode).toBe(403);
    expect((await give(outsider, issued.id, orgId)).statusCode).toBe(404);
    const given = await give(consultant, issued.id, orgId);
    expect(given.statusCode, given.body).toBe(200);
    expect(issuedMinutesSchema.parse(given.json()).withoutCopy).toEqual([]);
    expect(await textsFor(stopped, issued.id)).toEqual(['For everybody', 'For the suspended one']);
    expect((await give(consultant, issued.id, orgId)).statusCode).toBe(409);
  });

  it('are_issued_without_a_company_that_left_the_project', async () => {
    const gone = await party('main_contractor', 'project_manager');
    const orgId = gone.person.organisationId;
    const held = await meeting('LEFT', { alsoInvite: [gone] });
    await setStanding(gone, 'removed');
    const issued = await issuedOf(held.id, [note('Progress')]);
    expect(issued.withoutCopy).toEqual([
      expect.objectContaining({ organisationId: orgId, reason: 'left', mayGive: false }),
    ]);
    const refused = await give(consultant, issued.id, orgId);
    expect(refused.statusCode, refused.body).toBe(422);
  });

  it.each(['suspended', 'removed'] as const)(
    'cannot_ask_a_%s_company_to_act_and_say_which_item',
    async (status) => {
      const stopped = await party('main_contractor', 'project_manager');
      const orgId = stopped.person.organisationId;
      const held = await meeting(status === 'suspended' ? 'ASKS' : 'ASKR', {
        alsoInvite: [stopped],
      });
      await setStanding(stopped, status);
      const page = await drafted(held.id, [note('First'), task('Do', { organisationId: orgId })]);
      const answer = await issue(consultant, held.id, page.draft?.rowVersion ?? 0);
      expect(answer.statusCode, answer.body).toBe(422);
      const problem = answer.json<{ code: string; detail: string }>();
      expect(problem.code).toBe('ACTION_OWNER_INVALID');
      expect(problem.detail).toMatch(/^Item 2: Org .*Choose another company\.$/);
    },
  );
});

describe('a company with more than one place', () => {
  const held = (id: string) => `select id from meeting_minutes where id = '${id}'`;

  it.each([
    ['invited', { status: 'invited' }],
    ['suspended', { status: 'suspended' }],
  ] as const)('is_no_reader_because_of_a_%s_place_of_a_reading_kind', async (name, place) => {
    const other = await party('main_contractor', 'project_manager');
    await alsoSeat(other.person.organisationId, 'supervision_consultant', place);
    const found = await meeting(`TWO${name.slice(0, 3).toUpperCase()}`);
    const issued = await issuedOf(found.id, [note('Progress')]);

    expect(await textsFor(other, issued.id)).toBe(404);
    expect(await asCompany(other, held(issued.id))).toEqual([]);
  });

  it('is_given_nothing_while_its_place_with_a_login_is_suspended', async () => {
    const stopped = await party('main_contractor', 'project_manager');
    const orgId = stopped.person.organisationId;
    await alsoSeat(orgId, 'domestic_subcontractor', { accessMode: 'record_only' });
    const found = await meeting('TWOSTP', { alsoInvite: [stopped] });
    await setStanding(stopped, 'suspended');
    const issued = await issuedOf(found.id, [note('Progress')]);

    expect(issued.withoutCopy).toEqual([
      expect.objectContaining({ organisationId: orgId, reason: 'suspended', mayGive: false }),
    ]);
    expect(await asCompany(stopped, held(issued.id))).toEqual([]);
  });

  it('has_no_login_once_its_place_with_one_has_ended', async () => {
    const gone = await party('main_contractor', 'project_manager');
    const orgId = gone.person.organisationId;
    await alsoSeat(orgId, 'domestic_subcontractor', { accessMode: 'record_only' });
    const found = await meeting('TWOEND', { alsoInvite: [gone] });
    await setStanding(gone, 'removed');
    const issued = await issuedOf(found.id, [task('Repaint', { organisationId: orgId })]);

    // The main contractor carries its action, as for any company without a login (L-061).
    const action = issued.items[0]?.action;
    expect([contractor.person.organisationId, outsider.person.organisationId]).toContain(
      action?.organisationId,
    );
    const { rows } = await fixtureRun(`select legal_name_en from organisations where id = $1`, [
      orgId,
    ]);
    const [own] = rows as [{ legal_name_en: string }];
    expect(action?.forOrganisationName?.nameEn).toBe(own.legal_name_en);
    expect(issued.withoutCopy).toEqual([]);
    expect(await asCompany(gone, held(issued.id))).toEqual([]);
  });
});

describe('a copy held back from a company that then lost its login', () => {
  it('is_not_offered_and_is_refused_in_plain_words', async () => {
    const stopped = await party('main_contractor', 'project_manager');
    const orgId = stopped.person.organisationId;
    await alsoSeat(orgId, 'domestic_subcontractor', { accessMode: 'record_only' });
    const found = await meeting('LOSTL', { alsoInvite: [stopped] });
    await setStanding(stopped, 'suspended');
    const issued = await issuedOf(found.id, [note('Progress')]);
    await setStanding(stopped, 'removed');

    const after = await read(consultant, `${BASE}/minutes/${issued.id}`);
    expect(issuedMinutesSchema.parse(after.json()).withoutCopy).toEqual([
      expect.objectContaining({ organisationId: orgId, mayGive: false }),
    ]);
    const refused = await give(consultant, issued.id, orgId);
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json<{ code: string }>().code).toBe('MEETING_STATE_INVALID');
  });
});

describe('a suspended company that reads the minutes without being invited', () => {
  it('is_recorded_as_held_back_and_gets_its_copy_once_reinstated', async () => {
    const developer = await party('developer', 'developer_representative');
    const orgId = developer.person.organisationId;
    const found = await meeting('DEVS');
    await setStanding(developer, 'suspended');

    const issued = await issuedOf(found.id, [note('Progress')]);

    expect(issued.withoutCopy).toContainEqual(
      expect.objectContaining({ organisationId: orgId, reason: 'suspended' }),
    );
    await setStanding(developer, 'active');
    const given = await give(consultant, issued.id, orgId);
    expect(given.statusCode, given.body).toBe(200);
    expect(await textsFor(developer, issued.id)).toEqual(['Progress']);
  });

  it('waits_for_a_reading_place_while_only_another_one_is_active', async () => {
    const developer = await party('developer', 'developer_representative');
    const orgId = developer.person.organisationId;
    const held = await meeting('RDWAIT');
    await setStanding(developer, 'suspended');
    const issued = await issuedOf(held.id, [note('Progress')]);
    await alsoSeat(orgId, 'main_contractor', { status: 'active' });

    // Given now, it would count as given and hold nothing, with no second chance.
    const page = parsed(await read(consultant, minutesUrl(held.id)));
    expect(page.issued?.withoutCopy).toEqual([expect.objectContaining({ mayGive: false })]);
    const early = await give(consultant, issued.id, orgId);
    expect(early.statusCode, early.body).toBe(422);

    await setStanding(developer, 'active');
    const given = await give(consultant, issued.id, orgId);
    expect(given.statusCode, given.body).toBe(200);
    expect(await textsFor(developer, issued.id)).toEqual(['Progress']);
  });

  it('waits_for_its_suspended_reading_place_even_when_an_item_names_it', async () => {
    const developer = await party('developer', 'developer_representative');
    const orgId = developer.person.organisationId;
    const held = await meeting('RDNAMED');
    await setStanding(developer, 'suspended');
    const issued = await issuedOf(held.id, [
      note('Progress'),
      note('For the developer', { visibility: 'restricted', taggedOrganisationIds: [orgId] }),
    ]);
    await alsoSeat(orgId, 'main_contractor', { status: 'active' });

    const early = await give(consultant, issued.id, orgId);
    expect(early.statusCode, early.body).toBe(422);

    await setStanding(developer, 'active');
    const given = await give(consultant, issued.id, orgId);
    expect(given.statusCode, given.body).toBe(200);
    expect(await textsFor(developer, issued.id)).toEqual(['Progress', 'For the developer']);
  });

  it('is_not_recorded_when_it_was_removed', async () => {
    const developer = await party('developer', 'developer_representative');
    const orgId = developer.person.organisationId;
    const found = await meeting('DEVR');
    await setStanding(developer, 'removed');

    const issued = await issuedOf(found.id, [note('Progress')]);

    expect(issued.withoutCopy.map((entry) => entry.organisationId)).not.toContain(orgId);
  });
});

describe('a company that does not take part', () => {
  it('is_not_recorded_as_held_back_when_it_is_invited_and_has_not_joined', async () => {
    const developer = await party('developer', 'developer_representative');
    const orgId = developer.person.organisationId;
    const found = await meeting('DEVI');
    await fixtureRun(`update participants set status = 'invited' where id = $1`, [
      developer.person.participantId,
    ]);

    const issued = await issuedOf(found.id, [note('Progress')]);

    expect(issued.withoutCopy.map((entry) => entry.organisationId)).not.toContain(orgId);
  });

  it('may_still_be_tagged_once_it_has_left_and_is_named_as_without_a_copy', async () => {
    const gone = await party('main_contractor', 'project_manager');
    const orgId = gone.person.organisationId;
    const held = await meeting('TAGL');
    await setStanding(gone, 'removed');

    const issued = await issuedOf(held.id, [
      note('About them', { visibility: 'restricted', taggedOrganisationIds: [orgId] }),
    ]);

    expect(issued.withoutCopy).toEqual([
      expect.objectContaining({ organisationId: orgId, reason: 'left', mayGive: false }),
    ]);
  });
});

describe('the companies that were given no copy', () => {
  const rows = 'select organisation_id from meeting_minute_no_copies where minutes_id = ';

  it('are_named_only_to_the_company_that_runs_the_series', async () => {
    const stopped = await party('main_contractor', 'project_manager');
    const orgId = stopped.person.organisationId;
    const held = await meeting('HID', { alsoInvite: [stopped] });
    await setStanding(stopped, 'suspended');
    const issued = await issuedOf(held.id, [
      note('For everybody'),
      note('For the suspended one', { visibility: 'restricted', taggedOrganisationIds: [orgId] }),
    ]);

    const seenBy = async (who: Party) =>
      issuedMinutesSchema.parse((await read(who, `${BASE}/minutes/${issued.id}`)).json())
        .withoutCopy;

    // Who else was to get a copy, and how it stands, is no business of another reader.
    expect(await seenBy(contractor)).toEqual([]);
    expect(await seenBy(client)).toEqual([]);
    expect(parsed(await read(contractor, minutesUrl(held.id))).issued?.withoutCopy).toEqual([]);
    // The company that runs the series is told, also a person of it who may give nothing.
    await setStanding(consultant, 'suspended');
    const readOnly = await seenBy(consultant);
    await setStanding(consultant, 'active');
    expect(readOnly).toEqual([
      expect.objectContaining({ organisationId: orgId, reason: 'suspended', mayGive: false }),
    ]);

    const query = `${rows}'${issued.id}'`;
    expect(await asCompany(consultant, query)).toEqual([{ organisation_id: orgId }]);
    expect(await asCompany(contractor, query)).toEqual([]);
    expect(await asCompany(client, query)).toEqual([]);
  });
});

describe('an action for a company without a login', () => {
  it('is_carried_by_the_main_contractor_under_that_company_name', async () => {
    const orgId = await recordOnly('Painting works');
    const held = await meeting('SUB');
    const issued = await issuedOf(held.id, [task('Repaint', { organisationId: orgId })]);
    const action = issued.items[0]?.action;
    expect(action?.forOrganisationName?.nameEn).toBe('Painting works');
    expect([contractor.person.organisationId, outsider.person.organisationId]).toContain(
      action?.organisationId,
    );
    expect(issued.withoutCopy).toEqual([]);
  });
});

describe('who checks an action', () => {
  it('is_never_the_company_another_one_asked', async () => {
    const held = await meeting('SELF');
    const page = await drafted(held.id, [
      task('Do', { checkOrganisationId: contractor.person.organisationId }),
    ]);
    const answer = await issue(consultant, held.id, page.draft?.rowVersion ?? 0);
    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json()).toMatchObject({ code: 'ACTION_OWNER_INVALID' });
  });
});

describe('a save that waits for an issue', () => {
  it('is_refused_and_does_not_report_success', async () => {
    const held = await meeting('RACE');
    const page = await drafted(held.id, [note('As issued')]);
    const version = page.draft?.rowVersion ?? 0;
    const lock = await holding(
      `select 1 from meeting_minute_drafts where meeting_id = $1 for update`,
      [held.id],
    );
    const issuing = issue(consultant, held.id, version);
    const running = issuing.then((answer) => answer);
    await lock.waiters(1);
    const saving = write(
      consultant,
      'PUT',
      `${minutesUrl(held.id)}/draft`,
      { items: [note('Too late', { itemKey: randomUUID() })] },
      version,
    ).then((answer) => answer);
    await lock.waiters(2);
    await lock.release();

    expect((await running).statusCode).toBe(200);
    const saved = await saving;
    expect(saved.statusCode, saved.body).toBe(409);
    const after = meetingMinutesSchema.parse((await read(consultant, minutesUrl(held.id))).json());
    expect(after.issued?.items.map((item) => item.textEn)).toEqual(['As issued']);
  });
});
