/**
 * What must stay refused in the register: another main contractor on a machine it did not record,
 * files after a decision, a certificate that ran out, anything on a machine that left, a replayed
 * request after the role is gone, and a second writer while the first holds the machine.
 */
import { randomUUID } from 'node:crypto';
import type { PlantAssetDetail, PlantAssetList } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { plantCertificateAttachments } from '../src/modules/plant/plant.attachments.js';
import { waitForLockWait } from './support/lock-wait.js';
import {
  ASSETS,
  call,
  CERTIFICATES,
  crane,
  database,
  examination,
  file,
  fixture,
  ok,
  place,
  PROJECT,
  read,
  refused,
  register,
  run,
  subcontractor,
  TENANT,
  usePlantProject,
  who,
} from './support/plant-session.js';

usePlantProject();

/** A crane with one certificate that waits, its file passed. */
async function waiting(serial: string, userOrgId = who.manager.organisationId) {
  const asset = await register(who.manager, crane(userOrgId, serial));
  const detail = await ok<PlantAssetDetail>(
    201,
    who.manager,
    'POST',
    `${ASSETS}/${asset.id}/certificates`,
    { body: examination(serial, `C-${serial}`) },
  );
  const certificateId = detail.certificates[0]?.id ?? '';
  const fileId = await file(certificateId, who.manager);
  return { asset: detail, certificateId, fileId, version: detail.certificates[0]?.rowVersion ?? 0 };
}

const verify = (certificateId: string, version: number, attachmentIds: string[]) =>
  call(who.resident, 'POST', `${CERTIFICATES}/${certificateId}/verification`, {
    version,
    body: { attachmentIds },
  });

describe('a machine of a company without a login', () => {
  it('is changed only by the main contractor that registered it', async () => {
    const asset = await register(who.manager, crane(subcontractor, 'G-1'));
    const url = `${ASSETS}/${asset.id}`;
    const version = asset.rowVersion;

    await refused(403, 'FORBIDDEN', who.second, 'PATCH', url, {
      version,
      body: { plateNo: 'X1' },
    });
    await refused(403, 'FORBIDDEN', who.second, 'POST', `${url}/moves`, {
      version,
      body: { locationId: place },
    });
    await refused(403, 'FORBIDDEN', who.second, 'POST', `${url}/demobilisation`, { version });
    await refused(403, 'FORBIDDEN', who.second, 'POST', `${url}/certificates`, {
      body: examination('G-1', 'N-G1'),
    });
    const listed = await ok<PlantAssetList>(200, who.second, 'GET', ASSETS);
    expect(listed.items.find((one) => one.id === asset.id)?.actions).toEqual([]);
    expect((await read(who.manager, asset.id)).actions).toContain('edit');
  });
});

describe('files of a certificate', () => {
  const takes = (partyOrgId: string, certificateId: string) =>
    plantCertificateAttachments(database()).takesFiles?.(
      { tenantId: TENANT, projectId: PROJECT, partyOrgId },
      certificateId,
    );

  it('are added by the recording company only, and only while nobody has decided', async () => {
    const { certificateId, version, fileId } = await waiting('G-2');

    expect(await takes(who.manager.organisationId, certificateId)).toBe(true);
    expect(await takes(who.second.organisationId, certificateId)).toBe(false);
    expect(await takes(who.manager.organisationId, randomUUID())).toBe(false);
    expect((await verify(certificateId, version, [fileId])).statusCode).toBe(200);
    expect(await takes(who.manager.organisationId, certificateId)).toBe(false);
  });
});

describe('a certificate that may not be confirmed', () => {
  it('has run out', async () => {
    const { certificateId, version, fileId } = await waiting('G-3');
    // The day passed between recording and confirming. Each change raises the row's version.
    await run(
      `update plant_certificates set valid_from = '2020-01-01', valid_to = '2020-12-31'
        where id = $1`,
      [certificateId],
    );

    const response = await verify(certificateId, version + 1, [fileId]);

    expect(response.json<{ code: string }>().code, response.body).toBe('PLANT_CERTIFICATE_EXPIRED');
  });

  it('belongs to a machine that has left the site', async () => {
    const { asset, certificateId, version, fileId } = await waiting('G-4');
    await ok(200, who.manager, 'POST', `${ASSETS}/${asset.id}/demobilisation`, {
      version: asset.rowVersion,
    });

    const response = await verify(certificateId, version, [fileId]);
    expect(response.json<{ code: string }>().code, response.body).toBe('PLANT_DEMOBILISED');
    await refused(
      422,
      'PLANT_DEMOBILISED',
      who.manager,
      'POST',
      `${ASSETS}/${asset.id}/certificates`,
      {
        body: examination('G-4', 'N-G4'),
      },
    );
  });
});

describe('a request sent again', () => {
  it('is refused once the sender lost the permission, before the stored answer is read', async () => {
    const body = crane(who.second.organisationId, 'G-5');
    const key = randomUUID();
    const setRole = (role: string) =>
      run(
        `update project_member_roles set role_key = $2
          where project_member_id = (select id from project_members where user_id = $1)`,
        [who.second.userId, role],
      );
    expect((await call(who.second, 'POST', ASSETS, { body, key })).statusCode).toBe(201);
    await setRole('site_engineer');
    try {
      await refused(403, 'FORBIDDEN', who.second, 'POST', ASSETS, { body, key });
    } finally {
      await setRole('plant_manager');
    }
  });
});

describe('two writers of one machine', () => {
  it('makes the second wait and then see what the first wrote', async () => {
    const asset = await register(who.manager, crane(who.manager.organisationId, 'G-6'));
    const first = await fixture.adminPool.connect();
    try {
      await first.query('begin');
      await first.query('select 1 from plant_assets where id = $1 for update', [asset.id]);
      const second = call(who.manager, 'POST', `${ASSETS}/${asset.id}/certificates`, {
        body: examination('G-6', 'N-G6'),
      });
      await waitForLockWait(fixture.adminPool, second);
      await first.query('update plant_assets set demobilised_on = current_date where id = $1', [
        asset.id,
      ]);
      await first.query('commit');

      const response = await second;
      expect(response.json<{ code: string }>().code, response.body).toBe('PLANT_DEMOBILISED');
    } finally {
      await first.query('rollback');
      first.release();
    }
  });
});
