/** The refusals of filling in a form (M18-3a), each with a real session. */
import { formSubmissionDetailSchema } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  answers,
  code,
  draft,
  filler,
  get,
  place,
  run,
  send,
  submit,
  startFormWorld,
  stopFormWorld,
} from './support/form-filling-world.js';
import { atOnce } from './support/form-sharing-world.js';

beforeAll(startFormWorld);
afterAll(stopFormWorld);

const save = (id: string, values: object, version: number) =>
  send(filler, 'PUT', `/form-submissions/${id}/values`, { values }, version);

describe('filling in a form is refused', () => {
  it('for_a_drawing_pin_which_no_form_can_check_yet', async () => {
    const made = await draft(answers());
    const pinned = await save(
      made.id,
      answers({ area: { lbsNodeId: place, drawingPinId: randomUUID() } }),
      made.rowVersion,
    );
    expect(pinned.statusCode, pinned.body).toBe(400);
    expect(pinned.body).toContain('FIELD_NOT_ALLOWED');
  });

  it('for_a_correction_of_a_form_that_is_not_submitted', async () => {
    const made = await draft(answers());
    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${made.id}/correct`,
      { reason: 'Too early.' },
      made.rowVersion,
    );
    expect(opened.statusCode, opened.body).toBe(422);
    expect(code(opened)).toBe('RECORD_STATE_INVALID');
  });

  it('for_money_in_the_reason_of_a_correction', async () => {
    const first = await submit((await draft(answers())).id);
    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${first.id}/correct`,
      { reason: 'The extra cost is AED 5,000.' },
      first.rowVersion,
    );
    expect(opened.statusCode, opened.body).toBe(422);
    expect(code(opened)).toContain('MONEY');
  });

  it('for_the_second_of_two_saves_of_the_same_version_made_at_once', async () => {
    const made = await draft(answers());
    const both = await atOnce(
      made.id,
      ['first', 'second'].map(
        (note) => () =>
          save(made.id, answers({ walkways_clear: { value: 'no', note } }), made.rowVersion),
      ),
    );
    expect(both.map((one) => one.statusCode).sort()).toEqual([200, 409]);
    const kept = await get(filler, `/form-submissions/${made.id}`);
    expect(formSubmissionDetailSchema.parse(kept.json()).rowVersion).toBe(made.rowVersion + 1);
  });

  it('to_a_company_that_is_suspended_which_keeps_its_reading', async () => {
    const made = await draft(answers());
    const status = (value: string) =>
      run(`update participants set status = $2 where organisation_id = $1`, [
        filler.organisationId,
        value,
      ]);
    await status('suspended');
    const refused = await save(made.id, answers(), made.rowVersion);
    expect(refused.statusCode, refused.body).toBe(403);
    await status('active');
  });

  // Last: the role is not given back.
  it('once_the_person_has_lost_the_role', async () => {
    const made = await draft(answers());
    await run(
      `delete from project_member_roles where project_member_id in
         (select id from project_members where user_id = $1)`,
      [filler.userId],
    );
    const refused = await save(made.id, answers(), made.rowVersion);
    expect([403, 404], refused.body).toContain(refused.statusCode);
  });
});
