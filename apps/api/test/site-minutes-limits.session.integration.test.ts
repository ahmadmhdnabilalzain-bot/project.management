import { randomUUID } from 'node:crypto';
import { issuedMinutesSchema, meetingMinutesSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { ORIGIN } from './support/auth-session-harness.js';
import {
  BASE,
  consultant,
  drafted,
  fixtureRun,
  holding,
  issue,
  meeting,
  minutesUrl,
  note,
  parsed,
  party,
  type Party,
  PROJECT,
  read,
  setStanding,
  task,
  TENANT,
  write,
} from './support/minutes-world.js';

/** Large minutes, odd item keys, and companies whose login or standing changed. */

/** More than the 64 KiB the store of repeated requests holds. */
const LARGE = Array.from({ length: 60 }, (_, at) =>
  note(`${at} ${'x'.repeat(490)}`, { textAr: 'ع'.repeat(500) }),
);

const repeatable = (who: Party, url: string, payload: object, version?: number) => {
  const key = `"${randomUUID()}"`;
  return () =>
    who.browser.request(
      'POST',
      url,
      {
        'x-pm-csrf': '1',
        origin: ORIGIN,
        'idempotency-key': key,
        ...(version === undefined ? {} : { 'if-match': `"${version}"` }),
      },
      undefined,
      payload,
    );
};

const issuedOf = async (meetingId: string, items: object[]) => {
  const page = await drafted(meetingId, items);
  const after = parsed(await issue(consultant, meetingId, page.draft?.rowVersion ?? 0));
  if (!after.issued) throw new Error('Nothing was issued.');
  return after.issued;
};

const give = (minutesId: string, organisationId: string) =>
  write(consultant, 'POST', `${BASE}/minutes/${minutesId}/copies`, { organisationId });

describe('two item keys that differ only in capital letters', () => {
  it('are_refused_when_the_draft_is_saved', async () => {
    const held = await meeting('CASE');
    const started = parsed(await write(consultant, 'POST', minutesUrl(held.id)), 201);
    const itemKey = randomUUID();

    const saved = await write(
      consultant,
      'PUT',
      `${minutesUrl(held.id)}/draft`,
      { items: [note('One', { itemKey }), note('Two', { itemKey: itemKey.toUpperCase() })] },
      started.draft?.rowVersion,
    );

    expect(saved.statusCode, saved.body).toBe(400);
  });
});

describe('minutes larger than the store of repeated requests', () => {
  it('are_answered_to_a_repeat_of_the_issue_as_issued', async () => {
    const held = await meeting('BIG');
    const page = await drafted(held.id, LARGE);
    const send = repeatable(consultant, `${minutesUrl(held.id)}/issue`, {}, page.draft?.rowVersion);

    const first = parsed(await send());
    const again = await send();

    expect(first.issued?.items).toHaveLength(LARGE.length);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(parsed(again).issued?.items).toHaveLength(LARGE.length);
  });

  it('are_given_to_a_company_that_missed_them_and_only_once', async () => {
    const stopped = await party('main_contractor', 'project_manager');
    const { organisationId } = stopped.person;
    const held = await meeting('BIGC', { alsoInvite: [stopped] });
    await setStanding(stopped, 'suspended');
    const issued = await issuedOf(held.id, LARGE);
    await setStanding(stopped, 'active');
    const send = repeatable(consultant, `${BASE}/minutes/${issued.id}/copies`, { organisationId });

    const first = await send();
    const again = await send();

    expect(first.statusCode, first.body).toBe(200);
    expect(issuedMinutesSchema.parse(first.json()).withoutCopy).toEqual([]);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(issuedMinutesSchema.parse(again.json()).items).toHaveLength(LARGE.length);
    const theirs = await read(stopped, `${BASE}/minutes/${issued.id}`);
    expect(issuedMinutesSchema.parse(theirs.json()).items).toHaveLength(LARGE.length);
  });
});

describe('a company that had a login and came back without one', () => {
  it('is_carried_by_the_main_contractor_and_not_asked_directly', async () => {
    const gone = await party('main_contractor', 'project_manager');
    const { organisationId } = gone.person;
    await setStanding(gone, 'removed');
    await fixtureRun(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status, access_mode)
       values ($1, $2, $3, $4, 'domestic_subcontractor', 'active', 'record_only')`,
      [randomUUID(), TENANT, PROJECT, organisationId],
    );
    const held = await meeting('BACK');

    const issued = await issuedOf(held.id, [task('Repaint', { organisationId })]);

    const action = issued.items[0]?.action;
    expect(action?.forOrganisationName).not.toBeNull();
    expect(action?.organisationId).not.toBe(organisationId);
    expect(issued.withoutCopy).toEqual([]);
  });
});

describe('a suspended company that reads the minutes without being invited', () => {
  it('is_recorded_as_held_back_and_gets_its_copy_once_reinstated', async () => {
    const developer = await party('developer', 'developer_representative');
    const { organisationId } = developer.person;
    const held = await meeting('DEVS');
    await setStanding(developer, 'suspended');

    const issued = await issuedOf(held.id, [note('Progress')]);

    expect(issued.withoutCopy).toEqual([
      expect.objectContaining({ organisationId, reason: 'suspended' }),
    ]);
    await setStanding(developer, 'active');
    expect((await give(issued.id, organisationId)).statusCode).toBe(200);
    const theirs = await read(developer, `${BASE}/minutes/${issued.id}`);
    expect(issuedMinutesSchema.parse(theirs.json()).items).toHaveLength(1);
  });

  it('is_not_recorded_when_it_was_removed', async () => {
    const developer = await party('developer', 'developer_representative');
    const held = await meeting('DEVR');
    await setStanding(developer, 'removed');

    const issued = await issuedOf(held.id, [note('Progress')]);

    expect(issued.withoutCopy).toEqual([]);
  });
});

describe('a held row whose test fails', () => {
  it('is_released', async () => {
    const held = await meeting('HOLD');
    await drafted(held.id, [note('Draft')]);
    const row = `select 1 from meeting_minute_drafts where meeting_id = $1 for update`;

    await expect(
      holding(row, [held.id], () => Promise.reject(new Error('a check failed'))),
    ).rejects.toThrow('a check failed');

    await expect(fixtureRun(`${row} nowait`, [held.id])).resolves.toMatchObject({ rowCount: 1 });
    expect(
      meetingMinutesSchema.parse((await read(consultant, minutesUrl(held.id))).json()).draft,
    ).not.toBeNull();
  });
});
