/** An owner tender taken through the consultant's own routes, as far as a test needs it. */
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { issueDrawing } from './tender-drawings.js';
import { draft, ownerTender, tendersUrl, type TenderWorld, writeHeaders } from './tender-world.js';

export function issuedTender(world: TenderWorld) {
  const { consultant, developer } = world.members;

  /** A draft with everything an issue needs, and an invitation for each company. */
  async function prepare(bidderOrgIds: readonly string[]) {
    const drawing = await issueDrawing(world, consultant.participantId);
    const created = await draft(consultant, ownerTender(developer.participantId));
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json<{ id: string }>();
    const url = `${tendersUrl()}/${id}`;
    let version = 1;
    const write = async (method: 'PUT' | 'PATCH', part: string, body: object) => {
      const response = await consultant.browser.request(
        method,
        `${url}${part}`,
        writeHeaders({ 'if-match': `"${String(version)}"` }),
        undefined,
        body,
      );
      expect(response.statusCode, response.body).toBe(200);
      version = response.json<{ rowVersion: number }>().rowVersion;
    };
    await write('PATCH', '', {
      bidDeadline: '2031-03-15T08:00:00.000Z',
      bidValidityDays: 90,
    });
    await write('PUT', '/criteria', {
      criteria: [{ kind: 'technical', labelEn: 'Method', maxScore: 10, weightPct: 100 }],
    });
    await write('PUT', '/boq-items', {
      items: [{ itemNo: '1', descriptionEn: 'Blockwork', uom: 'm2', quantity: '10' }],
    });
    await write('PUT', '/items', { items: [{ drawingRevisionId: drawing }] });
    for (const bidderOrgId of bidderOrgIds) {
      const invited = await consultant.browser.request(
        'POST',
        `${url}/invitations`,
        writeHeaders({ 'idempotency-key': `"${randomUUID()}"` }),
        undefined,
        { bidderOrgId },
      );
      expect(invited.statusCode, invited.body).toBe(201);
      version += 1; // who is invited is part of the package
    }
    return { id, url, version: () => version };
  }

  return {
    async drafted(bidderOrgIds: readonly string[]): Promise<string> {
      return (await prepare(bidderOrgIds)).id;
    },
    async issued(bidderOrgIds: readonly string[]): Promise<string> {
      const tender = await prepare(bidderOrgIds);
      const response = await consultant.browser.request(
        'POST',
        `${tender.url}/issue`,
        writeHeaders({
          'if-match': `"${String(tender.version())}"`,
          'idempotency-key': `"${randomUUID()}"`,
        }),
      );
      expect(response.statusCode, response.body).toBe(200);
      return tender.id;
    },
  };
}
