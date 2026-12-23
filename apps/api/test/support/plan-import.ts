import { randomUUID } from 'node:crypto';
import type { BaselineImport, WeightSet } from '@pm/contracts';
import { expect, vi } from 'vitest';
import { ObjectStorage } from '../../src/platform/storage/object-storage.js';
import { PROJECT, type PlanWorld, TENANT } from './plan-world.js';

/** Files through the import routes; the upload and its virus scan are stood in. */
export function planImports(world: PlanWorld) {
  const stored = new Map<string, Uint8Array>();
  vi.spyOn(world.app.app.get(ObjectStorage), 'readBytes').mockImplementation((key) => {
    const found = stored.get(key);
    return found === undefined ? Promise.reject(new Error('no object')) : Promise.resolve(found);
  });

  async function checked(kind: 'programme' | 'weekly', text: string): Promise<string> {
    const opened = await world.call('planner', 'POST', 'baseline-imports', { body: { kind } });
    expect(opened.statusCode, opened.body).toBe(201);
    const { id } = opened.json<BaselineImport>();
    const attachmentId = randomUUID();
    const storageKey = `${TENANT}/${attachmentId}`;
    stored.set(storageKey, new TextEncoder().encode(text));
    await world.run(
      `insert into attachments
         (id, tenant_id, project_id, record_type, record_id, uploaded_by, original_filename,
          declared_content_type, size_bytes, status, storage_key)
       values ($1, $2, $3, 'baseline_import', $4, $5, 'p.csv', 'text/csv', 1, 'clean', $6)`,
      [attachmentId, TENANT, PROJECT, id, world.members.planner.userId, storageKey],
    );
    const validated = await world.call('planner', 'POST', `baseline-imports/${id}/validate`, {
      body: { attachmentId },
    });
    expect(validated.json<BaselineImport>().status, validated.body).toBe('valid');
    return id;
  }

  const commit = (importId: string) =>
    world.call('planner', 'POST', `baseline-imports/${importId}/commit`);

  /** A committed programme: its draft baseline and draft weight set. */
  async function programme(text: string): Promise<BaselineImport> {
    const response = await commit(await checked('programme', text));
    expect(response.statusCode, response.body).toBe(200);
    return response.json<BaselineImport>();
  }

  async function activate(weightSetId: string) {
    const found = await world.call('planner', 'GET', `progress/weight-sets/${weightSetId}`);
    const response = await world.call(
      'planner',
      'POST',
      `progress/weight-sets/${weightSetId}/activate`,
      { ifMatch: found.json<WeightSet>().rowVersion },
    );
    expect(response.statusCode, response.body).toBe(200);
  }

  return { checked, commit, programme, activate };
}
