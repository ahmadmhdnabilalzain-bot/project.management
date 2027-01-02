/**
 * Who keeps a machine: the company that registered it while it is on the project; after it left,
 * the company that owns the machine, else the project's only main contractor.
 */
import type { PlantAssetDetail } from '@pm/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ASSETS,
  crane,
  ok,
  PROJECT,
  read,
  refused,
  register,
  run,
  subcontractor,
  usePlantProject,
  who,
} from './support/plant-session.js';

usePlantProject();

const setStatus = (organisationId: string, status: 'active' | 'removed') =>
  run(`update participants set status = $3 where project_id = $1 and organisation_id = $2`, [
    PROJECT,
    organisationId,
    status,
  ]);

const left: string[] = [];
const leaves = async (organisationId: string) => {
  left.push(organisationId);
  await setStatus(organisationId, 'removed');
};

afterEach(async () => {
  for (const organisationId of left.splice(0)) await setStatus(organisationId, 'active');
});

type Seat = typeof who.manager;

const rename = (status: 200 | 403, person: Seat, asset: PlantAssetDetail) => {
  const url = `${ASSETS}/${asset.id}`;
  const options = { version: asset.rowVersion, body: { plateNo: 'DXB 1' } };
  return status === 200
    ? ok<PlantAssetDetail>(200, person, 'PATCH', url, options)
    : refused(403, 'FORBIDDEN', person, 'PATCH', url, options);
};

describe('the right to keep a machine', () => {
  it('stays with the recording company while it is on the project, then is the owner’s', async () => {
    const owner = who.rival.organisationId;
    const asset = await register(who.second, {
      ...crane(who.second.organisationId, 'K-1'),
      ownership: 'hired',
      ownerOrgId: owner,
    });

    await rename(403, who.rival, asset);
    expect((await read(who.rival, asset.id)).actions).toEqual([]);

    await leaves(who.second.organisationId);

    expect((await read(who.rival, asset.id)).actions).toContain('edit');
    await rename(403, who.manager, asset);
    await rename(200, who.rival, asset);
  });

  it('is the only main contractor’s when the owner has no login, and nobody’s between two', async () => {
    const asset = await register(who.rival, {
      ...crane(who.rival.organisationId, 'K-2'),
      ownership: 'hired',
      ownerOrgId: subcontractor,
    });

    await leaves(who.rival.organisationId);
    await rename(403, who.manager, asset);
    await rename(403, who.second, asset);

    await leaves(who.second.organisationId);
    expect((await read(who.manager, asset.id)).actions).toContain('edit');
    await rename(200, who.manager, asset);
  });
});

describe('an edit that changes the using company', () => {
  it('passes the same company check as registering', async () => {
    const asset = await register(who.manager, crane(who.manager.organisationId, 'K-3'));
    const url = `${ASSETS}/${asset.id}`;
    const to = (userOrgId: string) => ({ version: asset.rowVersion, body: { userOrgId } });

    // A company that signs in records its own machines.
    await refused(403, 'FORBIDDEN', who.manager, 'PATCH', url, to(who.rival.organisationId));
    await leaves(who.rival.organisationId);
    await refused(
      400,
      'VALIDATION_FAILED',
      who.manager,
      'PATCH',
      url,
      to(who.rival.organisationId),
    );

    const changed = await ok<PlantAssetDetail>(200, who.manager, 'PATCH', url, to(subcontractor));
    expect(changed.user.organisationId).toBe(subcontractor);
  });
});
