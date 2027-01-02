/**
 * The plant register as signed-in people use it: who may register, confirm a certificate, move and
 * demobilise a machine, and who is refused. Real application, sessions, tables and row-level
 * security; only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { PlantAssetDetail, PlantAssetList } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  ASSETS,
  call,
  CERTIFICATES,
  crane,
  examination,
  file,
  ok,
  place,
  read,
  refused,
  register,
  run,
  secondPlace,
  subcontractor,
  usePlantProject,
  who,
} from './support/plant-session.js';

usePlantProject();

const record = (person = who.manager, id: string, body: object) =>
  ok<PlantAssetDetail>(201, person, 'POST', `${ASSETS}/${id}/certificates`, { body });

/** A crane with a certificate that carries a clean file, waiting to be confirmed. */
async function waiting(serial: string) {
  const asset = await register(who.manager, crane(who.manager.organisationId, serial));
  const detail = await record(who.manager, asset.id, examination(serial, `C-${serial}`));
  const certificate = detail.certificates[0];
  expect(certificate).toBeDefined();
  const certificateId = certificate?.id ?? '';
  const fileId = await file(certificateId, who.manager);
  return { asset: detail, certificateId, fileId, version: certificate?.rowVersion ?? 0 };
}

const verify = (
  person = who.resident,
  certificateId: string,
  version: number,
  attachmentIds: readonly string[] = [randomUUID()],
) =>
  call(person, 'POST', `${CERTIFICATES}/${certificateId}/verification`, {
    version,
    body: { attachmentIds },
  });

describe('registering', () => {
  it('numbers a machine and starts it without a certificate', async () => {
    const asset = await register(who.manager, crane(who.manager.organisationId, 'TC-1'));

    expect(asset).toMatchObject({
      status: 'registered',
      certification: 'missing',
      owner: { name: 'Ironbark' },
      supplier: null,
      certificates: [],
    });
    expect(asset.ref).toMatch(/^EQP-TWR-\d{4}$/);
    expect(asset.actions).toEqual(['edit', 'demobilise', 'add_certificate']);
  });

  it('refuses one serial number twice, and a crane without one', async () => {
    await register(who.manager, crane(who.manager.organisationId, 'TC-2'));

    await refused(422, 'PLANT_SERIAL_DUPLICATE', who.manager, 'POST', ASSETS, {
      body: crane(who.manager.organisationId, 'TC-2'),
    });
    const { serialNo: _none, ...unnumbered } = crane(who.manager.organisationId, 'x');
    await refused(400, 'VALIDATION_FAILED', who.manager, 'POST', ASSETS, { body: unnumbered });
  });

  it('records for a company without a login, never for one that signs in', async () => {
    await register(who.manager, crane(subcontractor, 'TC-3'));

    await refused(403, 'FORBIDDEN', who.manager, 'POST', ASSETS, {
      body: crane(who.rival.organisationId, 'TC-4'),
    });
  });

  it('is refused without the permission and from another project', async () => {
    const body = crane(who.manager.organisationId, 'TC-5');

    await refused(403, 'FORBIDDEN', who.site, 'POST', ASSETS, { body });
    await refused(403, 'FORBIDDEN', who.resident, 'POST', ASSETS, { body });
    await refused(403, 'FORBIDDEN', who.director, 'POST', ASSETS, { body });
    await refused(404, 'NOT_FOUND', who.stranger, 'POST', ASSETS, { body });
  });

  it('refuses a price in a name (L-049)', async () => {
    await refused(422, 'MONEY_IN_TEXT', who.manager, 'POST', ASSETS, {
      body: { ...crane(who.manager.organisationId, 'TC-6'), makeModel: 'Hire AED 5,000' },
    });
    const asset = await register(who.manager, crane(who.manager.organisationId, 'TC-6'));
    await refused(422, 'MONEY_IN_TEXT', who.manager, 'POST', `${ASSETS}/${asset.id}/certificates`, {
      body: { ...examination('TC-6', 'N6'), issuingBody: 'Paid AED 900' },
    });
  });
});

describe('reading', () => {
  it('shows every party with a plant permission the same register, with its own actions', async () => {
    await register(who.manager, crane(who.manager.organisationId, 'TC-7'));

    const own = await ok<PlantAssetList>(200, who.manager, 'GET', ASSETS);
    const site = await ok<PlantAssetList>(200, who.site, 'GET', ASSETS);
    const consultant = await ok<PlantAssetList>(200, who.resident, 'GET', ASSETS);
    const other = await ok<PlantAssetList>(200, who.rival, 'GET', ASSETS);

    expect(own.mayCreate).toBe(true);
    expect(own.choices.users.map((one) => one.name)).toEqual(['Ironbark', 'Pumps LLC']);
    for (const reader of [site, consultant]) {
      expect(reader.items.map((one) => one.ref)).toEqual(own.items.map((one) => one.ref));
      expect(reader.items.flatMap((one) => one.actions)).toEqual([]);
      expect(reader.choices).toEqual({ users: [], owners: [], locations: [] });
    }
    expect(other.items.find((one) => one.serialNo === 'TC-7')?.actions).toEqual([]);
  });

  it('is refused to a role without it and from another project', async () => {
    await refused(403, 'FORBIDDEN', who.director, 'GET', ASSETS);
    await refused(404, 'NOT_FOUND', who.stranger, 'GET', ASSETS);
  });
});

describe('certificates', () => {
  it('refuses another serial number and an examination of another kind', async () => {
    const asset = await register(who.manager, crane(who.manager.organisationId, 'TC-8'));
    const url = `${ASSETS}/${asset.id}/certificates`;

    await refused(422, 'PLANT_CERTIFICATE_SERIAL_MISMATCH', who.manager, 'POST', url, {
      body: examination('TC-9', 'N1'),
    });
    await refused(422, 'PLANT_CERTIFICATE_TYPE_MISMATCH', who.manager, 'POST', url, {
      body: { ...examination('TC-8', 'N2'), certificateType: 'scaffold_inspection' },
    });
    await refused(403, 'FORBIDDEN', who.rival, 'POST', url, { body: examination('TC-8', 'N3') });
    await refused(403, 'FORBIDDEN', who.site, 'POST', url, { body: examination('TC-8', 'N4') });
  });

  it('is confirmed by a second person once its file has passed its check', async () => {
    const asset = await register(who.manager, crane(who.manager.organisationId, 'TC-10'));
    const detail = await record(who.manager, asset.id, examination('TC-10', 'N10'));
    const certificate = detail.certificates[0];
    const id = certificate?.id ?? '';
    const version = certificate?.rowVersion ?? 0;

    expect(detail.certification).toBe('unverified');
    const early = await verify(who.resident, id, version);
    expect(early.json<{ code: string }>().code).toBe('PLANT_CERTIFICATE_FILE_REQUIRED');
    const stuck = await file(id, who.manager, 'quarantined');
    const dirty = await verify(who.resident, id, version, [stuck]);
    expect(dirty.json<{ code: string }>().code).toBe('PLANT_CERTIFICATE_FILE_REQUIRED');
    await run(`update attachments set status = 'rejected' where id = $1`, [stuck]);
    const seen = await file(id, who.manager);

    expect((await verify(who.manager, id, version, [seen])).statusCode).toBe(403);
    expect((await verify(who.site, id, version, [seen])).statusCode).toBe(403);
    expect((await verify(who.stranger, id, version, [seen])).statusCode).toBe(404);
    expect((await verify(who.resident, id, version + 5, [seen])).statusCode).toBe(409);
    // No role holds both permissions today. Should one ever, the recorder still may not confirm.
    const recordedBy = (userId: string) =>
      run(`update plant_certificates set recorded_by = $2 where id = $1`, [id, userId]);
    await recordedBy(who.resident.userId);
    // Each change to the row raises its version.
    const own = await verify(who.resident, id, version + 1, [seen]);
    await recordedBy(who.manager.userId);
    expect(own.json<{ code: string }>().code).toBe('SEGREGATION_OF_DUTIES');

    const confirmed = await verify(who.resident, id, version + 2, [seen]);
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect(confirmed.json<PlantAssetDetail>()).toMatchObject({
      certification: 'certified',
      certificates: [{ state: 'verified', mayDecide: false, mayAttach: false }],
    });
    const again = await verify(who.resident, id, version + 3, [seen]);
    expect(again.json<{ code: string }>().code).toBe('PLANT_CERTIFICATE_DECIDED');
  });

  it('is confirmed only for exactly the files the confirmer saw', async () => {
    const { certificateId, version, fileId } = await waiting('TC-15');
    const other = await waiting('TC-16');
    const changed = async (attachmentIds: string[]) => {
      const response = await verify(who.resident, certificateId, version, attachmentIds);
      expect(response.json<{ code: string }>().code, response.body).toBe(
        'PLANT_CERTIFICATE_FILES_CHANGED',
      );
    };

    await changed([other.fileId]);
    await changed([fileId, other.fileId]);
    // A file added after the confirmer looked, whether or not its check has finished.
    const added = await file(certificateId, who.manager, 'quarantined');
    await changed([fileId]);
    await run(`update attachments set status = 'clean' where id = $1`, [added]);
    await changed([fileId]);
    expect((await verify(who.resident, certificateId, version, [added, fileId])).statusCode).toBe(
      200,
    );

    // A file that arrives afterwards is told apart: it is not among those confirmed.
    const { rows } = await run(`select verified_file_ids from plant_certificates where id = $1`, [
      certificateId,
    ]);
    expect((rows[0] as { verified_file_ids: string[] }).verified_file_ids.sort()).toEqual(
      [added, fileId].sort(),
    );
  });

  it('is refused with a reason, and then certifies nothing', async () => {
    const { certificateId, version, asset } = await waiting('TC-11');

    const rejected = await ok<PlantAssetDetail>(
      200,
      who.resident,
      'POST',
      `${CERTIFICATES}/${certificateId}/rejection`,
      { version, body: { reason: 'Wrong crane in the photograph' } },
    );

    expect(rejected.certification).toBe('missing');
    expect(rejected.certificates[0]).toMatchObject({ state: 'rejected' });
    await refused(
      422,
      'PLANT_CERTIFICATE_REQUIRED',
      who.manager,
      'POST',
      `${ASSETS}/${asset.id}/moves`,
      {
        version: asset.rowVersion,
        body: { locationId: place },
      },
    );
  });
});

describe('putting a machine to work', () => {
  it('needs a confirmed certificate, then keeps where it has been', async () => {
    const { certificateId, version, asset, fileId } = await waiting('TC-12');
    const url = `${ASSETS}/${asset.id}/moves`;

    await refused(422, 'PLANT_CERTIFICATE_REQUIRED', who.manager, 'POST', url, {
      version: asset.rowVersion,
      body: { locationId: place },
    });
    expect((await verify(who.resident, certificateId, version, [fileId])).statusCode).toBe(200);
    await refused(403, 'FORBIDDEN', who.rival, 'POST', url, {
      version: asset.rowVersion,
      body: { locationId: place },
    });
    const first = await ok<PlantAssetDetail>(200, who.manager, 'POST', url, {
      version: asset.rowVersion,
      body: { locationId: place },
    });
    const second = await ok<PlantAssetDetail>(200, who.manager, 'POST', url, {
      version: first.rowVersion,
      body: { locationId: secondPlace },
    });

    expect(first).toMatchObject({ status: 'in_service', location: { code: 'P1' } });
    expect(second.moves.map((move) => [move.from?.code ?? null, move.to.code])).toEqual([
      ['P1', 'P2'],
      [null, 'P1'],
    ]);
  });

  it('changes on the version seen, and no longer after it left the site', async () => {
    const asset = await register(who.manager, crane(who.manager.organisationId, 'TC-13'));
    const url = `${ASSETS}/${asset.id}`;

    await refused(428, 'PRECONDITION_REQUIRED', who.manager, 'PATCH', url, {
      body: { plateNo: 'A1' },
    });
    const changed = await ok<PlantAssetDetail>(200, who.manager, 'PATCH', url, {
      body: { plateNo: 'A1' },
      version: asset.rowVersion,
    });
    await refused(409, 'STALE_VERSION', who.manager, 'PATCH', url, {
      body: { plateNo: 'A2' },
      version: asset.rowVersion,
    });
    const gone = await ok<PlantAssetDetail>(200, who.manager, 'POST', `${url}/demobilisation`, {
      version: changed.rowVersion,
    });

    expect(changed).toMatchObject({ plateNo: 'A1', serialNo: 'TC-13' });
    expect(gone).toMatchObject({ status: 'demobilised', actions: [] });
    await refused(422, 'PLANT_DEMOBILISED', who.manager, 'PATCH', url, {
      body: { plateNo: 'A3' },
      version: gone.rowVersion,
    });
    expect((await read(who.resident, asset.id)).status).toBe('demobilised');
  });

  it('leaves a line in the audit log for each step', async () => {
    const { certificateId, version, asset, fileId } = await waiting('TC-14');
    await verify(who.resident, certificateId, version, [fileId]);

    const { rows } = await run(
      `select action from audit_event where record_id = any($1::uuid[]) order by action`,
      [[asset.id, certificateId]],
    );

    expect(rows.map((row) => (row as { action: string }).action)).toEqual([
      'plant_asset.registered',
      'plant_certificate.recorded',
      'plant_certificate.verified',
    ]);
  });
});
