/**
 * The certificate board as signed-in people read it: which certificates it holds, in which order,
 * what the caller may do with each, and who is refused.
 */
import type { PlantAssetDetail, PlantCertificateBoard } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  ASSETS,
  CERTIFICATES,
  crane,
  examination,
  file,
  ok,
  refused,
  register,
  run,
  usePlantProject,
  who,
} from './support/plant-session.js';

usePlantProject();

const BOARD = `${CERTIFICATES}/board`;

/** A crane with one certificate that is valid until `validTo`. */
async function craneWith(serial: string, validTo: string) {
  const asset = await register(who.manager, crane(who.manager.organisationId, serial));
  const detail = await ok<PlantAssetDetail>(
    201,
    who.manager,
    'POST',
    `${ASSETS}/${asset.id}/certificates`,
    { body: { ...examination(serial, `C-${serial}`), validFrom: '2020-01-01', validTo } },
  );
  return { asset: detail, certificateId: detail.certificates[0]?.id ?? '' };
}

const board = (person = who.resident) => ok<PlantCertificateBoard>(200, person, 'GET', BOARD);

describe('the certificate board', () => {
  it('lists what waits or counts, the soonest to run out first, with the days left', async () => {
    const later = await craneWith('B-1', '2099-12-31');
    const sooner = await craneWith('B-2', '2020-12-31');
    const refusedOne = await craneWith('B-3', '2030-01-01');
    await ok(200, who.resident, 'POST', `${CERTIFICATES}/${refusedOne.certificateId}/rejection`, {
      version: refusedOne.asset.certificates[0]?.rowVersion ?? 0,
      body: { reason: 'Wrong file' },
    });
    const gone = await craneWith('B-4', '2030-01-01');
    await run(`update plant_assets set demobilised_on = current_date where id = $1`, [
      gone.asset.id,
    ]);

    const { items, truncated } = await board();

    expect(items.map((one) => one.assetId)).toEqual([sooner.asset.id, later.asset.id]);
    expect(truncated).toBe(false);
    expect(items[0]).toMatchObject({
      assetRef: sooner.asset.ref,
      category: 'tower_crane',
      makeModel: 'Liebherr 280',
      certificate: { id: sooner.certificateId, state: 'pending_verification' },
    });
    expect(items[0]?.daysLeft).toBeLessThan(0);
    expect(items[1]?.daysLeft).toBeGreaterThan(0);
  });

  it('offers a decision only to whoever may confirm', async () => {
    await craneWith('B-5', '2098-01-01');

    const decides = async (person: typeof who.resident) =>
      (await board(person)).items.some((one) => one.certificate.mayDecide);

    expect(await decides(who.resident)).toBe(true);
    expect(await decides(who.manager)).toBe(false);
  });

  it('announces a confirmed certificate, and not a refused one', async () => {
    const confirmed = await craneWith('E-1', '2099-12-31');
    const fileId = await file(confirmed.certificateId, who.manager);
    await ok(200, who.resident, 'POST', `${CERTIFICATES}/${confirmed.certificateId}/verification`, {
      version: confirmed.asset.certificates[0]?.rowVersion ?? 0,
      body: { attachmentIds: [fileId] },
    });
    const refusedOne = await craneWith('E-2', '2099-12-31');
    await ok(200, who.resident, 'POST', `${CERTIFICATES}/${refusedOne.certificateId}/rejection`, {
      version: refusedOne.asset.certificates[0]?.rowVersion ?? 0,
      body: { reason: 'Wrong file' },
    });

    const { rows } = await run(
      `select aggregate_id, payload from outbox_event where event_type = $1 and aggregate_id in ($2, $3)`,
      ['plant_certificate.status_changed.v1', confirmed.certificateId, refusedOne.certificateId],
    );

    expect(rows).toEqual([
      {
        aggregate_id: confirmed.certificateId,
        payload: {
          asset_id: confirmed.asset.id,
          category: 'tower_crane',
          cert_type: 'third_party_examination',
          valid_to: '2099-12-31',
          status: 'verified',
        },
      },
    ]);
  });

  it('is refused to a role without the permission and from another project', async () => {
    await refused(403, 'FORBIDDEN', who.director, 'GET', BOARD);
    // The site engineer reads the register, not the certificates.
    await refused(403, 'FORBIDDEN', who.site, 'GET', BOARD);
    await refused(404, 'NOT_FOUND', who.stranger, 'GET', BOARD);
  });
});
