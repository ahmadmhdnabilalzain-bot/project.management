/**
 * The variation register as signed-in people of each party use it. The money wall (L-086, L-090):
 * the client's own people and the raising contractor read a price; consultants, the cost consultant
 * included, learn only that there is one, in no answer, error, count, log, event or table read.
 * Real application, sessions, tables and row-level security; only the identity provider is a
 * stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { Variation, VariationDetail, VariationList } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import type { Person } from './support/seats.js';
import {
  AMOUNT,
  AUTHORITY,
  VARIATIONS,
  WALLED,
  call,
  command,
  draft,
  draftBody,
  nameOf,
  policyUrl,
  price,
  priceBody,
  priceUrl,
  read,
  submitted,
  who,
  useVariationWorld,
  TENANT,
  run,
  PROJECT,
} from './support/variation-session.js';

useVariationWorld();

describe('a draft', () => {
  it('is the raising company’s alone until it is served or submitted', async () => {
    const created = await draft();
    expect(created).toMatchObject({
      status: 'draft',
      ref: null,
      hasCost: false,
      ownerApprovalRequired: null,
      actions: ['edit', 'serve_early_warning', 'submit', 'withdraw'],
    });
    await price(created.id);

    expect((await read(who.manager, created.id)).hasCost).toBe(true);
    for (const person of [who.director, ...WALLED.map((name) => who[name])]) {
      const hidden = await call(person, 'GET', `${VARIATIONS}/${created.id}`);
      expect(hidden.statusCode, `${nameOf(person)} ${hidden.body}`).toBe(404);
      const list = await call(person, 'GET', VARIATIONS);
      expect(list.json<VariationList>().items.map((item) => item.id)).not.toContain(created.id);
      const asked = await call(person, 'GET', priceUrl(created.id));
      expect(asked.statusCode, asked.body).toBe(404);
    }
  });

  it('is changed by its company with If-Match, and by nobody else', async () => {
    const { id, rowVersion } = await draft();
    const edit = (person: Person, version: number) =>
      call(person, 'PATCH', `${VARIATIONS}/${id}`, { body: { titleEn: 'Move it' }, version });

    expect((await edit(who.rival, rowVersion)).statusCode).toBe(404);
    const changed = await edit(who.surveyor, rowVersion);
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<Variation>().titleEn).toBe('Move it');
    expect((await edit(who.surveyor, rowVersion)).statusCode).toBe(409);
  });

  it('once shown to every party, is still changed by its company alone', async () => {
    const { id } = await submitted();
    const open = await draft();
    const served = await command(who.surveyor, open.id, 'serve-early-warning', {
      awarenessDate: '2026-12-18',
      servedOn: '2026-12-20',
      servedTo: 'both',
    });
    expect(served.statusCode, served.body).toBe(200);
    const { rowVersion } = await read(who.surveyor, open.id);

    for (const person of [who.rival, who.director, who.certifier]) {
      const edited = await call(person, 'PATCH', `${VARIATIONS}/${open.id}`, {
        body: { titleEn: 'Theirs' },
        version: rowVersion,
      });
      expect(edited.statusCode, `${nameOf(person)} ${edited.body}`).toBe(403);
      for (const action of ['submit', 'withdraw']) {
        const done = await command(person, open.id, action);
        expect(done.statusCode, `${nameOf(person)} ${action} ${done.body}`).toBe(403);
      }
      const priced = await call(person, 'PUT', priceUrl(id), { body: priceBody(1) });
      expect(priced.statusCode, `${nameOf(person)} ${priced.body}`).toBe(403);
    }
  });

  it('refuses a price in its words, and a creator who is not the contractor', async () => {
    const priced = await call(who.surveyor, 'POST', VARIATIONS, {
      body: draftBody({ titleEn: 'Extra for AED 4,500' }),
    });
    expect(priced.statusCode, priced.body).toBe(422);
    for (const person of [who.director, who.certifier, who.costConsultant, who.representative]) {
      const response = await call(person, 'POST', VARIATIONS, { body: draftBody() });
      expect(response.statusCode, response.body).toBe(403);
    }
    // A contractor that is not the contractor of this contract.
    const rival = await call(who.rival, 'POST', VARIATIONS, { body: draftBody() });
    expect(rival.statusCode, rival.body).toBe(403);
  });

  it('is created once per idempotency key', async () => {
    const key = randomUUID();
    const first = await call(who.surveyor, 'POST', VARIATIONS, { body: draftBody(), key });
    const again = await call(who.surveyor, 'POST', VARIATIONS, { body: draftBody(), key });
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
  });
});

describe('submitting', () => {
  it('needs a price when there is cost, and a statement of time when there is none', async () => {
    const bare = await draft();
    const early = await command(who.surveyor, bare.id, 'submit');
    expect(early.statusCode, early.body).toBe(422);
    expect(early.json()).toMatchObject({ code: 'PROPOSAL_INCOMPLETE' });

    await price(bare.id, null);
    const unpriced = await command(who.surveyor, bare.id, 'submit');
    expect(unpriced.json()).toMatchObject({ code: 'PROPOSAL_INCOMPLETE' });

    const timeOnly = await draft({ timeEffectDaysClaimed: 12 });
    const sent = await command(who.surveyor, timeOnly.id, 'submit');
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json<Variation>()).toMatchObject({ status: 'under_assessment', hasCost: false });
  });

  it('numbers the variation and shows it, without an amount, to every party', async () => {
    const sent = await submitted();
    expect(sent.ref).toMatch(/^VAR-/);
    expect(sent.ownerApprovalRequired).toBe(true);
    for (const person of [who.director, ...WALLED.map((name) => who[name])]) {
      const seen = await read(person, sent.id);
      expect(seen).toMatchObject({ status: 'under_assessment', hasCost: true, actions: [] });
      const list = await call(person, 'GET', `${VARIATIONS}?limit=100`);
      expect(list.statusCode, list.body).toBe(200);
      const text = `${JSON.stringify(seen)}${list.body}`;
      expect(text).not.toContain(String(AMOUNT));
      expect(text).not.toMatch(/Minor|currency|justification|Extra cable/);
    }
  });

  it('freezes the price and the text', async () => {
    const { id, rowVersion } = await submitted();
    const edit = await call(who.surveyor, 'PATCH', `${VARIATIONS}/${id}`, {
      body: { titleEn: 'Later' },
      version: rowVersion,
    });
    expect(edit.json()).toMatchObject({ code: 'VARIATION_NOT_EDITABLE' });
    const repriced = await call(who.surveyor, 'PUT', priceUrl(id), {
      body: priceBody(1),
      version: 1,
    });
    expect(repriced.statusCode, repriced.body).toBe(422);
    expect(repriced.json()).toMatchObject({ code: 'VARIATION_NOT_EDITABLE' });
    const entries = await call(
      who.director,
      'GET',
      priceUrl(id).replace('commercial', 'cost-entries'),
    );
    expect(entries.json()).toMatchObject({
      items: [{ cycleNo: 1, kind: 'quotation', amountMinor: AMOUNT, currency: 'AED' }],
    });
  });
});

describe('when the owner must approve', () => {
  const set = (person: Person, body: object, version?: number) =>
    call(person, 'PUT', policyUrl(), { body, ...(version === undefined ? {} : { version }) });
  const policy = {
    currency: 'AED',
    engineerAuthorityMinor: AUTHORITY,
    ownerReservedCauses: ['statutory_change'],
    ownerApprovalAlways: false,
  };

  it('is the employer’s to set and the two parties’ to read', async () => {
    for (const person of [who.surveyor, who.certifier, who.costConsultant, who.director]) {
      expect((await set(person, policy)).statusCode).toBe(403);
    }
    const stored = await set(who.finance, policy);
    expect(stored.statusCode, stored.body).toBe(200);
    expect((await set(who.finance, policy)).statusCode).toBe(409);
    const theirs = await call(who.surveyor, 'GET', policyUrl());
    expect(theirs.json()).toMatchObject({ engineerAuthorityMinor: AUTHORITY, rowVersion: 1 });
    for (const name of WALLED) {
      const response = await call(who[name], 'GET', policyUrl());
      expect(response.statusCode, response.body).toBe(403);
      expect(response.body).not.toContain(String(AUTHORITY));
    }
  });

  it('is never set by the contractor or a consultant', async () => {
    const before = await call(who.director, 'GET', policyUrl());
    for (const person of [who.manager, who.surveyor, who.certifier, who.costConsultant]) {
      const response = await call(person, 'PUT', policyUrl(), {
        body: {
          currency: 'AED',
          engineerAuthorityMinor: null,
          ownerReservedCauses: [],
          ownerApprovalAlways: false,
        },
      });
      expect(response.statusCode, `${nameOf(person)} ${response.body}`).toBe(403);
    }
    expect((await call(who.director, 'GET', policyUrl())).body).toBe(before.body);
  });

  it('then follows the cause and the price', async () => {
    const within = await submitted({}, AUTHORITY);
    expect(within.ownerApprovalRequired).toBe(false);
    const above = await submitted({}, AUTHORITY + 1);
    expect(above.ownerApprovalRequired).toBe(true);
    const omission = await submitted({}, -(AUTHORITY + 1));
    expect(omission.ownerApprovalRequired).toBe(true);
    const reserved = await submitted({ cause: 'statutory_change' }, 1);
    expect(reserved.ownerApprovalRequired).toBe(true);
    // The contract states no measured basis, so a changed design is the owner's (Art. 829).
    const design = await submitted({ cause: 'design_change' }, 1);
    expect(design.ownerApprovalRequired).toBe(true);
  });
});

describe('the early warning and withdrawal', () => {
  it('shows the register row from the day it is served', async () => {
    const { id } = await draft();
    const served = await command(who.surveyor, id, 'serve-early-warning', {
      awarenessDate: '2026-12-01',
      servedOn: '2026-12-02',
      servedTo: 'both',
    });
    expect(served.statusCode, served.body).toBe(200);
    expect(served.json<Variation>().status).toBe('notified');
    expect((await read(who.certifier, id)).earlyWarning).toEqual({
      awarenessDate: '2026-12-01',
      servedOn: '2026-12-02',
      servedTo: 'both',
    });
  });

  it('ends with the company’s withdrawal, and only its own', async () => {
    const { id } = await submitted();
    for (const person of [who.director, who.certifier]) {
      expect((await command(person, id, 'withdraw')).statusCode).toBe(403);
    }
    const withdrawn = await command(who.surveyor, id, 'withdraw');
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    expect(withdrawn.json<VariationDetail>()).toMatchObject({ status: 'withdrawn', actions: [] });
    const again = await command(who.surveyor, id, 'withdraw');
    expect(again.json()).toMatchObject({ code: 'VARIATION_ALREADY_DECIDED' });
  });
});

describe('the register', () => {
  it('pages in order, filters, and says nothing of money', async () => {
    const seen: string[] = [];
    let cursor = '';
    do {
      const response = await call(who.certifier, 'GET', `${VARIATIONS}?limit=2${cursor}`);
      expect(response.statusCode, response.body).toBe(200);
      const page = response.json<VariationList>();
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor === null ? '' : `&cursor=${page.nextCursor}`;
    } while (cursor !== '');
    expect(new Set(seen).size).toBe(seen.length);
    const all = await call(who.certifier, 'GET', `${VARIATIONS}?limit=100`);
    expect(all.json<VariationList>().items.map((item) => item.id)).toEqual(seen);

    const filtered = await call(
      who.certifier,
      'GET',
      `${VARIATIONS}?status=withdrawn&hasCost=true&limit=100`,
    );
    const items = filtered.json<VariationList>().items;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.status === 'withdrawn' && item.hasCost)).toBe(true);
    expect((await call(who.certifier, 'GET', `${VARIATIONS}?sort=amount`)).statusCode).toBe(400);
    // A cursor is bound to the filters it was made for.
    const first = await call(who.certifier, 'GET', `${VARIATIONS}?limit=1`);
    const next = first.json<VariationList>().nextCursor ?? '';
    const moved = await call(who.certifier, 'GET', `${VARIATIONS}?status=withdrawn&cursor=${next}`);
    expect(moved.statusCode).toBe(400);
  });
});

describe('the trade and the place of a variation', () => {
  it('are stored, read back by another party once shared, and fixed with the words', async () => {
    const location = randomUUID();
    await run(
      `insert into location_nodes (id, tenant_id, project_id, node_type, code, name_en, path,
                                   depth, created_by, updated_by)
       values ($1, $2, $3, 'building', 'B1', 'Building 1', '/B1', 0, $4, $4)`,
      [location, TENANT, PROJECT, who.surveyor.userId],
    );
    const { id } = await draft({ disciplineCode: 'MEP', locationNodeId: location });
    const stored = { disciplineCode: 'MEP', locationNodeId: location };
    expect(await read(who.surveyor, id)).toMatchObject(stored);

    const unknown = await call(who.surveyor, 'PATCH', `${VARIATIONS}/${id}`, {
      body: { locationNodeId: randomUUID() },
      version: 1,
    });
    expect(unknown.statusCode, unknown.body).toBe(422);
    expect(unknown.json()).toMatchObject({ code: 'REFERENCE_INVALID' });

    await price(id);
    expect((await command(who.surveyor, id, 'submit')).statusCode).toBe(200);
    expect(await read(who.director, id)).toMatchObject(stored);
  });
});

describe('the trade code of a variation', () => {
  it('takes no price, on creation or on a change: every party reads it', async () => {
    const { id, rowVersion } = await draft({ disciplineCode: 'MEP' });
    const changed = await call(who.surveyor, 'PATCH', `${VARIATIONS}/${id}`, {
      body: { disciplineCode: 'AED4000' },
      version: rowVersion,
    });
    expect(changed.statusCode, changed.body).toBe(422);
    expect(changed.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    expect(await read(who.surveyor, id)).toMatchObject({ disciplineCode: 'MEP' });
  });
});
