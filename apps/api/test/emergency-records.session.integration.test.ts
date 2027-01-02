/** The services outside the site, and what the audit log keeps of every change. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  line,
  list,
  named,
  ok,
  OTHER_PHONE,
  patch,
  PHONE,
  post,
  run,
  startSite,
  stopSite,
  tree,
} from './support/emergency-site.js';

beforeAll(async () => {
  await startSite();
  ok(await post('hse', '/emergency-plan'));
}, 240_000);
afterAll(stopSite);

describe('outside services', () => {
  const hospital = {
    serviceKind: 'hospital',
    labelEn: 'Harbour hospital',
    labelAr: null,
    publicNumberCode: null,
    phone: OTHER_PHONE,
    addressEn: 'Road 1',
    addressAr: null,
    sourceUrl: null,
    sourceCheckedOn: null,
    verification: 'unverified',
  };

  it('calls no number verified without its source', async () => {
    const response = await post('hse', '/emergency-external-contacts', {
      ...hospital,
      verification: 'verified',
    });
    expect(response.statusCode).toBe(400);
  });

  it('records, changes and retires one that no line calls', async () => {
    let view = ok(await post('hse', '/emergency-external-contacts', hospital));
    const row = view.externals.find((one) => one.serviceKind === 'hospital');
    if (!row) throw new Error('No hospital.');
    const url = `/emergency-external-contacts/${row.id}`;
    const checked = {
      ...hospital,
      verification: 'verified',
      sourceUrl: 'https://example.ae/hospital',
      sourceCheckedOn: '2024-01-01',
    };
    view = ok(await patch('manager', url, row.rowVersion, checked));
    expect(view.externals.find((one) => one.id === row.id)?.recheck).toBe(true);
    view = ok(
      await post(
        'hse',
        '/emergency-entries',
        line('injury', { entryKind: 'external', externalId: row.id }, 'Hospital'),
      ),
    );
    expect((await post('hse', `${url}/retire`, { reason: 'Closed' })).statusCode).toBe(409);
    const entry = view.entries.find((one) => one.externalId === row.id);
    ok(await post('hse', `/emergency-entries/${entry?.id ?? ''}/retire`, { reason: 'Closed' }));
    view = ok(await post('hse', `${url}/retire`, { reason: 'Closed' }));
    expect(view.externals.some((one) => one.id === row.id)).toBe(false);
  });
});

describe('the audit log', () => {
  it('names every change and holds no number and no name', async () => {
    ok(await post('hse', '/emergency-plan/confirm'));
    const plan = (await tree()).plan;
    ok(
      await patch('hse', '/emergency-plan', plan?.rowVersion ?? 0, {
        siteAddressEn: 'Plot 12',
        siteAddressAr: null,
        siteGateNote: null,
      }),
    );
    let view = ok(await post('hse', '/emergency-entries', line('fire', named())));
    const entry = view.entries.find((one) => one.phone === PHONE);
    const { emergencyKind: _kind, ...body } = line('fire', named(OTHER_PHONE));
    const url = `/emergency-entries/${entry?.id ?? ''}`;
    view = ok(await patch('hse', url, entry?.rowVersion ?? 0, body));
    const entryIds = list(view, 'fire').map((one) => one.id);
    ok(await post('hse', '/emergency-entries/reorder', { emergencyKind: 'fire', entryIds }));
    ok(await post('hse', `${url}/retire`, { reason: 'Left the site' }));

    const { rows } = await run(
      `select a::text as whole, action from audit_event a where action like 'emergency.%'`,
    );
    const actions = new Set(rows.map((row: { action: string }) => row.action));
    expect([...actions].sort()).toEqual([
      'emergency.entry_changed',
      'emergency.entry_created',
      'emergency.entry_retired',
      'emergency.external_changed',
      'emergency.plan_changed',
      'emergency.plan_confirmed',
      'emergency.reordered',
    ]);
    const whole = rows.map((row: { whole: string }) => row.whole).join();
    expect(whole).not.toContain(PHONE);
    expect(whole).not.toContain(OTHER_PHONE);
    expect(whole).not.toContain('Sami Noor');
  });
});
