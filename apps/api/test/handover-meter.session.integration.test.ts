/**
 * The readiness meter as signed-in people read it: the percentage, and what blocks the handover by
 * name. The order of the tests is the story of one project coming to its handover.
 */
import type { CloseoutItemDetail, HandoverAttestation, HandoverMeter } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  BASE,
  itemOf,
  ok,
  refused,
  run,
  useHandoverProject,
  who,
} from './support/handover-session.js';

useHandoverProject();

const METER = `${BASE}/handover-meter`;
const meter = (person = who.director) => ok<HandoverMeter>(200, person, 'GET', METER);
const attest = (kind: string) =>
  ok<HandoverAttestation>(201, who.director, 'POST', `${BASE}/handover-attestations`, {
    body: { kind, reason: 'On file' },
  });

describe('the readiness meter', () => {
  it('reads an empty project as not started, and names what is missing', async () => {
    const read = await meter();

    expect(read).toMatchObject({ readinessBp: 0, blockingCount: 3, state: 'not_started' });
    expect(read.blocking.map((row) => [row.kind, row.attestation, row.heldByRole])).toEqual([
      ['attestation', 'authority_outputs', 'employer'],
      ['attestation', 'package_not_required', 'employer'],
      ['attestation', 'quality_records', 'employer'],
    ]);
  });

  it('is read by every company of the project, and by nobody outside it', async () => {
    for (const person of [who.contractor, who.lead])
      expect((await meter(person)).state).toBeDefined();

    // Reads the items, and not the meter.
    await ok(200, who.representative, 'GET', `${BASE}/closeout-items`);
    await refused(403, 'FORBIDDEN', who.representative, 'GET', METER);
    await refused(404, 'NOT_FOUND', who.stranger, 'GET', METER);
  });

  it('stops counting an attestation that is taken back', async () => {
    const made = await attest('quality_records');
    expect((await meter()).blockingCount).toBe(2);

    await ok(200, who.director, 'POST', `${BASE}/handover-attestations/${made.id}/revoke`);

    expect(await meter()).toMatchObject({ blockingCount: 3, readinessBp: 0 });
  });

  it('names each open item with the company whose move it is', async () => {
    await ok(200, who.contractor, 'POST', `${BASE}/closeout-checklist`);
    const manual = await itemOf(who.contractor, 'om_manual');

    const read = await meter();
    const row = read.blocking.find((blocked) => blocked.recordId === manual.id);

    expect(read).toMatchObject({ blockingCount: 10, components: { package: { total: 8 } } });
    expect(row).toMatchObject({
      component: 'package',
      kind: 'closeout_item',
      ref: manual.ref,
      titleEn: manual.titleEn,
      state: 'draft',
      heldByRole: 'provider',
      heldBy: { name: 'Ironbark' },
    });

    // With its reviewer once it is submitted (the submission itself is the package test's).
    await run(`update closeout_item set status = 'in_review', reviewer_org_id = $2 where id = $1`, [
      manual.id,
      who.lead.organisationId,
    ]);
    const after = (await meter()).blocking.find((blocked) => blocked.recordId === manual.id);
    expect(after).toMatchObject({ heldByRole: 'reviewer', heldBy: { name: 'Keystone' } });
  });

  it('leaves out an item that does not apply, and counts the accepted and the waived', async () => {
    const training = await itemOf(who.director, 'training_record');
    await ok<CloseoutItemDetail>(
      200,
      who.director,
      'PUT',
      `${BASE}/closeout-items/${training.id}/applicability`,
      { body: { applies: false, reason: 'Nothing to train on' }, version: training.rowVersion },
    );
    await run(`update closeout_item set status = 'accepted' where category = 'keys'`);
    // A waived item names its waiver (the approval itself is the review test's).
    await run(
      `with waiver as (
         insert into closeout_waiver (id, tenant_id, project_id, item_id, reason, requested_by,
           requested_org_id, requested_at, outcome, review_instance_id)
         select gen_random_uuid(), tenant_id, project_id, id, 'None supplied', created_by,
           owner_org_id, now(), 'approved', gen_random_uuid()
           from closeout_item where category = 'spare_parts'
         returning id, item_id)
       update closeout_item set status = 'waived', waiver_id = waiver.id
         from waiver where closeout_item.id = waiver.item_id`,
    );

    const read = await meter();

    expect(read).toMatchObject({
      waivedUnits: 1,
      components: { package: { met: 2, total: 7 } },
    });
  });

  it('reads 100% only when nothing blocks', async () => {
    await run(
      `update closeout_item set status = 'accepted' where status not in ('not_applicable', 'accepted', 'waived')`,
    );
    await attest('authority_outputs');
    expect(await meter()).toMatchObject({ blockingCount: 1, state: 'in_progress' });
    await attest('quality_records');

    const read = await meter();

    expect(read).toMatchObject({ readinessBp: 10_000, blockingCount: 0, state: 'ready' });
    expect(read.blocking).toEqual([]);
    expect(read.warnings).toEqual(['authority_outputs_attested', 'quality_records_attested']);
  });
});
