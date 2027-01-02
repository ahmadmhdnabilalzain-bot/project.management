/**
 * The extension of time record as signed-in people of each party use it (design variations and
 * deviations §6). Days are read by every party; no amount exists here. Real application, sessions,
 * tables and row-level security; only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { EotClaimDetail, EotClaimList } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { hashState } from '../src/platform/audit/canonical-json.js';
import { seatsOn, type Person } from './support/seats.js';
import {
  BASE,
  PROJECT,
  TENANT,
  VARIATIONS,
  call,
  command,
  company,
  contractId,
  draft,
  mainContract,
  nameOf,
  price,
  run,
  submitted,
  useVariationWorld,
  who,
} from './support/variation-session.js';

useVariationWorld();

const CLAIMS = `${BASE}/eot-claims`;
const NOTICE = { noticeServedOn: '2026-12-20', noticeServedTo: 'both', noticeClauseRef: '20.2.1' };

const body = (extra: object = {}) => ({
  contractId,
  titleEn: 'Late access to the substation',
  causeParty: 'owner',
  daysClaimed: 14,
  ...extra,
});
const resting = async () => {
  const basis = await submitted();
  return { basis: basis.id, claim: await claim({ variationLinks: [{ variationId: basis.id }] }) };
};

async function claim(extra: object = {}): Promise<EotClaimDetail> {
  const response = await call(who.surveyor, 'POST', CLAIMS, { body: body(extra) });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<EotClaimDetail>();
}

async function read(person: Person, id: string): Promise<EotClaimDetail> {
  const response = await call(person, 'GET', `${CLAIMS}/${id}`);
  expect(response.statusCode, `${nameOf(person)} ${response.body}`).toBe(200);
  return response.json<EotClaimDetail>();
}

const act = async (person: Person, id: string, action: string, extra?: object) =>
  call(person, 'POST', `${CLAIMS}/${id}/${action}`, {
    ...(extra === undefined ? {} : { body: extra }),
    version: (await read(who.surveyor, id)).rowVersion,
  });

const patch = async (id: string, change: object, person = who.surveyor) =>
  call(person, 'PATCH', `${CLAIMS}/${id}`, {
    body: change,
    version: (await read(who.surveyor, id)).rowVersion,
  });

const listed = async (person: Person) =>
  (await call(person, 'GET', CLAIMS)).json<EotClaimList>().items.map((item) => item.id);

const others = () =>
  [who.director, who.representative, who.certifier, who.consultantQs, who.costConsultant] as const;

describe('a draft claim', () => {
  it('is the raising company’s alone', async () => {
    const created = await claim();
    expect(created).toMatchObject({
      status: 'draft',
      ref: null,
      daysClaimed: 14,
      hasCost: false,
      ownerAcceptanceRequired: null,
      actions: ['edit', 'submit', 'withdraw'],
    });
    expect((await read(who.manager, created.id)).id).toBe(created.id);
    for (const person of [...others(), who.rival]) {
      const hidden = await call(person, 'GET', `${CLAIMS}/${created.id}`);
      expect(hidden.statusCode, `${nameOf(person)} ${hidden.body}`).toBe(404);
      expect(await listed(person)).not.toContain(created.id);
    }
  });

  it('is raised by the contractor of the main contract and by nobody else', async () => {
    for (const person of [...others(), who.finance]) {
      const refused = await call(person, 'POST', CLAIMS, { body: body() });
      expect(refused.statusCode, `${nameOf(person)} ${refused.body}`).toBe(403);
    }
    const rival = await call(who.rival, 'POST', CLAIMS, { body: body() });
    expect(rival.statusCode, rival.body).toBe(403);
  });

  it('takes no price in its words, no amount field and no days out of range', async () => {
    for (const words of [
      { titleEn: 'Costs AED 4,000' },
      { entitlementClauseRef: 'AED 4,000' },
      { climaticDataRef: 'AED 4,000' },
    ]) {
      const response = await call(who.surveyor, 'POST', CLAIMS, { body: body(words) });
      expect(response.json(), response.body).toMatchObject({ code: 'MONEY_IN_TEXT' });
    }
    const extra = await call(who.surveyor, 'POST', CLAIMS, { body: body({ amountMinor: 1 }) });
    expect(extra.statusCode, extra.body).toBe(400);
    for (const daysClaimed of [0, 3651]) {
      const response = await call(who.surveyor, 'POST', CLAIMS, { body: body({ daysClaimed }) });
      expect(response.json(), response.body).toMatchObject({ code: 'EOT_DAYS_INVALID' });
    }
    const unnamed = await call(who.surveyor, 'POST', CLAIMS, {
      body: body({ causeParty: 'neutral' }),
    });
    expect(unnamed.statusCode, unnamed.body).toBe(400);
  });

  it('rests only on a variation of its contract that was not withdrawn', async () => {
    const gone = await draft();
    expect((await command(who.surveyor, gone.id, 'withdraw')).statusCode).toBe(200);
    for (const variationId of [randomUUID(), gone.id]) {
      const response = await call(who.surveyor, 'POST', CLAIMS, {
        body: body({ variationLinks: [{ variationId }] }),
      });
      expect(response.json(), response.body).toMatchObject({ code: 'REFERENCE_INVALID' });
    }
  });
});

describe('a claim that has been shown', () => {
  const TITLE = 'Late access to the chiller yard 7730925';

  it('is read by a consultant and a PMC who are no party of the contract', async () => {
    const { claim: made } = await resting();
    expect((await patch(made.id, NOTICE)).statusCode).toBe(200);

    for (const [type, role, name] of [
      ['mep_consultant', 'certifier', 'Ductline'],
      ['pmc', 'developer_representative', 'Meridian'],
    ] as const) {
      const outside = await seatsOn(run, TENANT).seat(PROJECT);
      await company(outside, type, role, name);
      expect((await read(outside, made.id)).id, type).toBe(made.id);
    }
  });

  it('is nothing to another main contractor, not even that it exists', async () => {
    const { claim: made } = await resting();
    expect((await patch(made.id, { ...NOTICE, titleEn: TITLE })).statusCode).toBe(200);
    for (const person of others()) {
      expect((await read(person, made.id)).titleEn, nameOf(person)).toBe(TITLE);
    }

    const list = await call(who.rival, 'GET', CLAIMS);
    expect(list.statusCode, list.body).toBe(200);
    expect(list.body).not.toContain(made.id);
    expect(list.body).not.toContain(TITLE);
    const record = await call(who.rival, 'GET', `${CLAIMS}/${made.id}`);
    expect(record.statusCode, record.body).toBe(404);
    for (const inbox of ['/api/v1/me/work-items', '/api/v1/me/notifications']) {
      const shown = await call(who.rival, 'GET', inbox);
      expect(shown.body, inbox).not.toContain(made.id);
    }
  });
});

describe('a change', () => {
  it('keeps the days in range and the neutral cause with a neutral cause only', async () => {
    const { id } = await claim({ causeParty: 'neutral', neutralCause: 'force_majeure' });
    const range = await patch(id, { daysClaimed: 0 });
    expect(range.json(), range.body).toMatchObject({ code: 'EOT_DAYS_INVALID' });

    const owner = await patch(id, { causeParty: 'owner' });
    expect(owner.statusCode, owner.body).toBe(200);
    expect(owner.json()).toMatchObject({ causeParty: 'owner', neutralCause: null });
    const orphan = await patch(id, { neutralCause: 'other' });
    expect(orphan.json(), orphan.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('names no variation of another contract', async () => {
    const elsewhere = await mainContract(who.rival, 'ORD-2');
    const other = await call(who.rival, 'POST', VARIATIONS, {
      body: { contractId: elsewhere, titleEn: 'Theirs', lang: 'en', cause: 'other' },
    });
    expect(other.statusCode, other.body).toBe(201);
    const response = await call(who.surveyor, 'POST', CLAIMS, {
      body: body({ variationLinks: [{ variationId: other.json<{ id: string }>().id }] }),
    });
    expect(response.json(), response.body).toMatchObject({ code: 'REFERENCE_INVALID' });
  });
});

describe('the notice', () => {
  it('shows the claim to every party and is not taken back', async () => {
    const { id } = await claim();
    for (const incomplete of [
      { noticeServedOn: '2026-12-20', noticeClauseRef: '20.2.1' },
      { noticeServedOn: '2026-12-20', noticeServedTo: 'both' },
      { ...NOTICE, noticeServedOn: '2999-01-01' },
    ]) {
      const unsaid = await patch(id, incomplete);
      expect(unsaid.json(), unsaid.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }

    const served = await patch(id, NOTICE);
    expect(served.statusCode, served.body).toBe(200);
    expect(served.json()).toMatchObject({ status: 'notice_served', ...NOTICE });
    for (const person of [...others(), who.resident, who.finance]) {
      expect((await read(person, id)).actions, nameOf(person)).toEqual([]);
    }

    const corrected = await patch(id, { noticeServedOn: '2026-12-21' });
    expect(corrected.statusCode, corrected.body).toBe(200);
    const trail = await run(
      `select before_hash from audit_event
        where record_id = $1 and action = 'eot_claim.notice_recorded' order by seq`,
      [id],
    );
    expect(trail.rows).toHaveLength(2);
    expect(trail.rows[1]).toEqual({ before_hash: hashState({ noticeServedOn: '2026-12-20' }) });
    const removed = await patch(id, { noticeServedOn: null, noticeServedTo: null });
    expect(removed.json(), removed.body).toMatchObject({ code: 'EOT_NOTICE_KEPT' });
  });

  it('is recorded by the raising company alone, with the current version', async () => {
    const { id, rowVersion } = await claim();
    expect((await patch(id, NOTICE)).statusCode).toBe(200);
    for (const person of [who.director, who.certifier]) {
      const response = await patch(id, { daysClaimed: 1 }, person);
      expect(response.statusCode, `${nameOf(person)} ${response.body}`).toBe(403);
    }
    const unseen = await patch(id, { daysClaimed: 1 }, who.rival);
    expect(unseen.statusCode, unseen.body).toBe(404);
    const stale = await call(who.surveyor, 'PATCH', `${CLAIMS}/${id}`, {
      body: { daysClaimed: 2 },
      version: rowVersion,
    });
    expect(stale.statusCode, stale.body).toBe(409);
  });
});

describe('submission', () => {
  it('needs days and a basis the other parties can read', async () => {
    const unfounded = await claim();
    const none = await act(who.surveyor, unfounded.id, 'submit');
    expect(none.json(), none.body).toMatchObject({ code: 'EOT_BASIS_REQUIRED' });

    const hidden = await draft();
    const linked = await act(who.surveyor, unfounded.id, 'variation-links', {
      variationId: hidden.id,
    });
    expect(linked.statusCode, linked.body).toBe(200);
    const private_ = await act(who.surveyor, unfounded.id, 'submit');
    expect(private_.json(), private_.body).toMatchObject({ code: 'EOT_BASIS_REQUIRED' });

    const { claim: dayless } = await resting();
    expect((await patch(dayless.id, { daysClaimed: null })).statusCode).toBe(200);
    const noDays = await act(who.surveyor, dayless.id, 'submit');
    expect(noDays.json(), noDays.body).toMatchObject({ code: 'EOT_DAYS_INVALID' });
  });

  it('numbers the claim, shows it with its basis and closes it to change', async () => {
    const { basis, claim: created } = await resting();
    const sent = await act(who.surveyor, created.id, 'submit');
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json()).toMatchObject({
      status: 'submitted',
      ref: expect.stringMatching(/^EOT-/) as unknown,
      ownerAcceptanceRequired: true,
      actions: [],
    });
    for (const person of others()) {
      expect((await read(person, created.id)).variationLinks).toEqual([
        { variationId: basis, relation: 'results_from' },
      ]);
    }
    const changed = await patch(created.id, { daysClaimed: 30 });
    expect(changed.json(), changed.body).toMatchObject({ code: 'EOT_NOT_EDITABLE' });
    expect((await act(who.surveyor, created.id, 'withdraw')).json()).toMatchObject({
      code: 'EOT_NOT_EDITABLE',
    });
  });

  it('shows another party no link to a variation still hidden from it', async () => {
    const { basis, claim: created } = await resting();
    const hidden = await draft();
    await price(hidden.id);
    expect(
      (await act(who.surveyor, created.id, 'variation-links', { variationId: hidden.id }))
        .statusCode,
    ).toBe(200);
    const twice = await act(who.surveyor, created.id, 'variation-links', { variationId: basis });
    expect(twice.json(), twice.body).toMatchObject({ code: 'REFERENCE_INVALID' });
    expect((await act(who.surveyor, created.id, 'submit')).statusCode).toBe(200);

    expect((await read(who.surveyor, created.id)).variationLinks).toHaveLength(2);
    for (const person of others()) {
      const response = await call(person, 'GET', `${CLAIMS}/${created.id}`);
      expect(response.body).not.toContain(hidden.id);
    }
  });

  it('refuses weather, which no contract offers yet', async () => {
    const basis = await submitted();
    const created = await claim({
      causeParty: 'neutral',
      neutralCause: 'weather',
      variationLinks: [{ variationId: basis.id }],
    });
    const sent = await act(who.surveyor, created.id, 'submit');
    expect(sent.json(), sent.body).toMatchObject({ code: 'WEATHER_GROUND_NOT_CONFIGURED' });
  });

  it('is on the audit trail and announced, with no words and no days', async () => {
    const { claim: created } = await resting();
    expect((await act(who.surveyor, created.id, 'submit')).statusCode).toBe(200);
    const audit = await run(
      `select action from audit_event where record_id = $1 and record_type = 'eot_claim'
        order by action`,
      [created.id],
    );
    expect(audit.rows.map((row: { action: string }) => row.action)).toEqual([
      'eot_claim.created',
      'eot_claim.submitted',
    ]);
    const events = await run(`select * from outbox_event where aggregate_id = $1`, [created.id]);
    expect(events.rows).toHaveLength(2);
    expect(JSON.stringify(events.rows)).not.toContain('substation');
  });
});

describe('a withdrawn claim', () => {
  it('that was never shown stays private', async () => {
    const { id } = await claim();
    expect((await act(who.surveyor, id, 'withdraw')).statusCode).toBe(200);
    expect((await read(who.surveyor, id)).status).toBe('withdrawn');
    for (const person of others()) {
      expect((await call(person, 'GET', `${CLAIMS}/${id}`)).statusCode).toBe(404);
    }
  });
});
