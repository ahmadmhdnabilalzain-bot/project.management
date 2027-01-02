/**
 * After a hand-over the company that received the records runs the meetings: the minutes that were
 * being written are its to finish and to issue (RULINGS section 21).
 */
import { describe, expect, it } from 'vitest';
import {
  asCompany,
  BASE,
  client,
  consultant,
  contractor,
  drafted,
  fixtureRun,
  issue,
  meeting,
  minutesUrl,
  note,
  parsed,
  PROJECT,
  read,
  signedIn,
  TENANT,
  write,
} from './support/minutes-world.js';
import { seatsOn } from './support/seats.js';

describe('minutes of a company that left the project', () => {
  it('are_finished_and_issued_by_the_company_that_received_the_records', async () => {
    const held = await meeting('HND');
    await drafted(held.id, [note('Agreed before leaving')]);
    const past = await meeting('ISS');
    const pastDraft = await drafted(past.id, [note('Issued before leaving')]);
    parsed(await issue(consultant, past.id, pastDraft.draft?.rowVersion ?? 0));
    // The host mark is set when a participant is created; the seats here came without one, and the
    // database never moves it, so the test does with triggers off.
    await fixtureRun(
      `do $$ begin
         set local session_replication_role = replica;
         update participants set is_host = true where id = '${client.person.participantId}';
       end $$`,
      [],
    );
    const people = seatsOn(fixtureRun, TENANT);
    const director = await people.colleague(PROJECT, client.person, 'project_director');
    const host = await signedIn(director);

    const removed = await write(
      host,
      'POST',
      `${BASE}/participants/${consultant.person.participantId}/removal`,
      { reason: 'Left the project.', handOverTo: contractor.person.organisationId },
    );
    expect(removed.statusCode, removed.body).toBe(200);

    const page = parsed(await read(contractor, minutesUrl(held.id)));
    expect(page.draft?.items.map((item) => item.textEn)).toEqual(['Agreed before leaving']);
    expect(page.actions).toEqual(['editDraft', 'issue']);
    const saved = parsed(
      await write(
        contractor,
        'PUT',
        `${minutesUrl(held.id)}/draft`,
        { items: [note('Agreed before leaving'), note('Added by who chairs now')] },
        page.draft?.rowVersion,
      ),
    );
    const issued = parsed(await issue(contractor, held.id, saved.draft?.rowVersion ?? 0));
    expect(issued.issued?.items).toHaveLength(2);
    expect((await read(consultant, minutesUrl(held.id))).statusCode).toBe(404);

    // The application updates no issued minutes, so the column is granted here: the row rule is what
    // is tested, and it must follow the originator grant, not the company that issued them.
    await fixtureRun(`grant update (status) on meeting_minutes to pm_app`, []);
    await expect(
      asCompany(
        contractor,
        `update meeting_minutes set status = status where meeting_id = '${past.id}' returning meeting_id`,
      ),
    ).resolves.toEqual([{ meeting_id: past.id }]);
  });
});
