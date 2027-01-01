/**
 * Every write route of the emergency tree, tried over a real session by everybody who must not use
 * it: those on the project who may only read are refused, and a company of another project does not
 * learn that there is anything to refuse.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  line,
  list,
  named,
  ok,
  OTHER_PHONE,
  patch,
  post,
  startSite,
  stopSite,
  tree,
} from './support/emergency-site.js';

const READERS = ['foreman', 'resident', 'representative'];

const SERVICE = {
  serviceKind: 'hospital',
  labelEn: 'Harbour hospital',
  labelAr: null,
  publicNumberCode: null,
  phone: OTHER_PHONE,
  addressEn: null,
  addressAr: null,
  sourceUrl: null,
  sourceCheckedOn: null,
  verification: 'unverified',
};

let writes: [string, (who: string) => ReturnType<typeof post>][] = [];

beforeAll(async () => {
  await startSite();
  ok(await post('hse', '/emergency-plan'));
  const view = ok(await post('hse', '/emergency-entries', line('fire', named())));
  const withService = ok(await post('hse', '/emergency-external-contacts', SERVICE));
  const entry = list(view, 'fire')[0];
  const service = withService.externals.find((one) => one.serviceKind === 'hospital');
  if (!entry || !service || !view.plan) throw new Error('The site was not set up.');
  const { rowVersion } = view.plan;
  writes = [
    ['change the site details', (who) => patch(who, '/emergency-plan', rowVersion, {})],
    ['confirm', (who) => post(who, '/emergency-plan/confirm')],
    ['add a line', (who) => post(who, '/emergency-entries', line('fire', named()))],
    [
      'change a line',
      (who) =>
        patch(who, `/emergency-entries/${entry.id}`, entry.rowVersion, line('fire', named())),
    ],
    [
      'remove a line',
      (who) => post(who, `/emergency-entries/${entry.id}/retire`, { reason: 'No' }),
    ],
    [
      'reorder',
      (who) =>
        post(who, '/emergency-entries/reorder', { emergencyKind: 'fire', entryIds: [entry.id] }),
    ],
    ['add a service', (who) => post(who, '/emergency-external-contacts', SERVICE)],
    [
      'change a service',
      (who) =>
        patch(who, `/emergency-external-contacts/${service.id}`, service.rowVersion, SERVICE),
    ],
    [
      'remove a service',
      (who) => post(who, `/emergency-external-contacts/${service.id}/retire`, { reason: 'No' }),
    ],
    [
      'change a line that is not there',
      (who) => post(who, `/emergency-entries/${randomUUID()}/retire`, { reason: 'No' }),
    ],
  ];
}, 240_000);
afterAll(stopSite);

describe('a write by somebody who may not keep the tree', () => {
  it('is refused to every reader, and changes nothing', async () => {
    const before = await tree();
    for (const name of READERS) {
      for (const [what, send] of writes) {
        const response = await send(name);
        expect(response.statusCode, `${name}: ${what} ${response.body}`).toBe(403);
      }
    }
    expect(await tree()).toEqual(before);
  });

  it('is not found by a company of another project', async () => {
    for (const [what, send] of writes) {
      const response = await send('outsider');
      expect(response.statusCode, `${what} ${response.body}`).toBe(404);
    }
  });
});
