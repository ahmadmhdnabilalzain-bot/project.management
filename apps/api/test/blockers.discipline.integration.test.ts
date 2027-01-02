import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RaiseBlocker } from '../src/modules/blockers/blocker.model.js';
import { BlockerReading } from '../src/modules/blockers/blocker.reading.js';
import { BlockerRepository } from '../src/modules/blockers/blocker.repository.js';
import { may } from '../src/modules/blockers/blocker.visibility.js';
import { notInDisciplines } from '../src/platform/database/discipline-key.sql.js';
import { blockers } from '../src/platform/database/schema/index.js';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { PROJECT_A1 } from './support/project-structure-fixture.js';

/** Discipline-limited roles (leader ruling of 2026-12-22, design section 3). */
let f: BlockerFixture;
let main: Company;
let other: Company;

/** `null` is a blocker that concerns every discipline; `activity` has no location. */
const DISCIPLINES = [null, 'MEP', 'CIV', 'ARC'] as const;
const PLACES = ['towerA', 'towerB'] as const;
const made: { id: string; discipline: string | null; path: string }[] = [];

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  other = await f.company('enabling_contractor');
  const { rows } = await f.db.postgres.adminPool.query<{ id: string; path: string }>(
    `select id, path from location_nodes where id = any($1)`,
    [[f.towerA, f.towerB]],
  );
  for (const discipline of DISCIPLINES) {
    for (const place of PLACES) {
      const { blockerId } = await raise(
        f.raiseInput(main, other, {
          locationId: f[place],
          ...(discipline === null ? {} : { discipline }),
        }),
      );
      const path = rows.find((row) => row.id === f[place])?.path ?? '';
      made.push({ id: blockerId, discipline, path });
    }
  }
});

afterAll(async () => {
  await f.db.postgres.stop();
});

type Roles = ReturnType<typeof role>[];
const raise = (input: RaiseBlocker, roles?: Roles) =>
  f.as(main, (tx, viewer) => f.service.raise(tx, viewer, input), roles ? { roles } : {});

const storedDiscipline = async (blockerId: string) => {
  const { rows } = await f.db.postgres.adminPool.query<{ discipline: string | null }>(
    `select discipline from blockers where id = $1`,
    [blockerId],
  );
  return rows[0]?.discipline;
};

/** A record from before codes were written in upper case: only a direct write makes one now. */
const storeAsTyped = (blockerId: string, discipline: string) =>
  f.db.postgres.adminPool.query(`update blockers set discipline = $2 where id = $1`, [
    blockerId,
    discipline,
  ]);

const listed = (roles: Roles) =>
  f.as(
    main,
    async (tx, viewer) => {
      const page = await f.service.list(tx, viewer, { limit: 100 });
      return page.items.map((item) => item.id).sort();
    },
    { roles },
  );

const engineer = (disciplines: string[], locations?: string[]) =>
  role('site_engineer', {
    disciplines,
    locationPrefixes: locations ?? [f.towerAPath],
  });

/** Every mix a filter must treat like the single check: none, one or two limits of each kind. */
function assignments(): Record<string, Roles> {
  const towerB = made.find((blocker) => blocker.path !== f.towerAPath)?.path ?? '';
  return {
    'one discipline, one tower': [engineer(['MEP'])],
    'two disciplines, both towers': [engineer(['MEP', 'CIV'], [f.towerAPath, towerB])],
    'a different discipline per tower': [engineer(['MEP']), engineer(['CIV'], [towerB])],
    'a discipline nothing has': [engineer(['LAN'])],
    'a limited role with no discipline listed': [engineer([])],
    "another party's role": [
      role('resident_engineer', { disciplines: ['ARC'], locationPrefixes: [towerB] }),
    ],
    'no limit': [role('project_manager')],
    'limited here, unlimited there': [
      engineer(['MEP']),
      role('project_manager', { locationPrefixes: [towerB] }),
    ],
    'no right to view': [role('foreman', { locationPrefixes: [f.towerAPath] })],
  };
}

describe('the list filter and the single-record check', () => {
  it('agree for every mix of roles', async () => {
    const seen: Record<string, number> = {};
    for (const [name, roles] of Object.entries(assignments())) {
      const allowed = await f.as(
        main,
        (_tx, viewer) =>
          Promise.resolve(
            made
              .filter((b) =>
                may(viewer, 'blocker:view', { locationPath: b.path, discipline: b.discipline }),
              )
              .map((b) => b.id)
              .sort(),
          ),
        { roles },
      );
      expect({ name, ids: await listed(roles) }).toEqual({ name, ids: allowed });
      seen[name] = allowed.length;
    }

    // Pinned, so the two cannot agree by both allowing nothing.
    expect(seen).toEqual({
      'one discipline, one tower': 2,
      'two disciplines, both towers': 6,
      'a different discipline per tower': 4,
      'a discipline nothing has': 1,
      'a limited role with no discipline listed': 0,
      "another party's role": 0,
      'no limit': 8,
      'limited here, unlimited there': 6,
      'no right to view': 0,
    });
  });

  it("holds the consultant's resident engineer to discipline and place too", async () => {
    const consultant = await f.company('supervision_consultant');
    const roles = [
      role('resident_engineer', { disciplines: ['ARC'], locationPrefixes: [f.towerAPath] }),
    ];

    const page = await f.as(
      consultant,
      (tx, viewer) => f.service.list(tx, viewer, { limit: 100 }),
      { roles },
    );

    expect(page.items.map((item) => item.discipline).sort()).toEqual(['ARC', null]);
  });

  it('answers a get for another discipline like a missing blocker', async () => {
    const civil = made.find((b) => b.discipline === 'CIV' && b.path === f.towerAPath);

    await expect(
      f.as(main, (tx, viewer) => f.service.get(tx, viewer, civil?.id ?? ''), {
        roles: [engineer(['MEP'])],
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('raising with a discipline', () => {
  it('lets a limited engineer raise their own discipline or none', async () => {
    const roles = [engineer(['MEP'])];

    await expect(
      raise(f.raiseInput(main, other, { discipline: 'MEP' }), roles),
    ).resolves.toMatchObject({ created: true });
    await expect(raise(f.raiseInput(main, other), roles)).resolves.toMatchObject({
      created: true,
    });
  });

  it('refuses a discipline outside the limit, and a place outside it', async () => {
    const roles = [engineer(['MEP'])];

    await expect(
      raise(f.raiseInput(main, other, { discipline: 'CIV' }), roles),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      raise(f.raiseInput(main, other, { locationId: f.towerB }), roles),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('takes the discipline of the source record, and holds the raiser to it', async () => {
    f.sources.register('snag', () => Promise.resolve({ discipline: 'CIV' }));
    const source = () => ({ kind: 'inspection', refType: 'snag', refId: randomUUID() }) as const;

    const { blockerId } = await raise(f.raiseInput(main, other, { source: source() }));
    const { rows } = await f.db.postgres.adminPool.query(
      `select discipline from blockers where id = $1 and project_id = $2`,
      [blockerId, PROJECT_A1],
    );
    expect(rows).toEqual([{ discipline: 'CIV' }]);

    await expect(
      raise(f.raiseInput(main, other, { source: source(), discipline: 'MEP' })),
    ).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });
    await expect(
      raise(f.raiseInput(main, other, { source: source() }), [engineer(['MEP'])]),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('a discipline typed in another case', () => {
  const idsOf = (filter: string, roles: Roles) =>
    f.as(
      main,
      async (tx, viewer) => {
        const page = await f.service.list(tx, viewer, { limit: 100, discipline: filter });
        return page.items.map((item) => item.id).sort();
      },
      { roles },
    );

  it('limits the list and the single record as the same discipline', async () => {
    const upper = await listed([engineer(['MEP'])]);

    expect(upper.length).toBeGreaterThan(0);
    await expect(listed([engineer(['mep'])])).resolves.toEqual(upper);
  });

  it('is found by the register filter, and offered once', async () => {
    const roles = [role('project_manager')];
    const { blockerId } = await raise(f.raiseInput(main, other, { discipline: 'mep' }));
    await storeAsTyped(blockerId, 'mep');

    const found = await idsOf('Mep', roles);
    expect(found).toContain(blockerId);
    await expect(idsOf('MEP', roles)).resolves.toEqual(found);
    const reading = new BlockerReading(new BlockerRepository());
    const { disciplines } = await f.as(main, (tx, viewer) => reading.directory(tx, viewer), {
      roles,
    });
    expect(disciplines.map((code) => code.toUpperCase())).toEqual(['ARC', 'CIV', 'MEP']);
  });

  it('is written in upper case', async () => {
    const { blockerId } = await raise(f.raiseInput(main, other, { discipline: 'Mep' }));

    await expect(storedDiscipline(blockerId)).resolves.toBe('MEP');
  });

  it('is the discipline of the source record, written in upper case', async () => {
    f.sources.register('permit', () => Promise.resolve({ discipline: 'Civ' }));
    const source = { kind: 'inspection', refType: 'permit', refId: randomUUID() } as const;

    const { blockerId } = await raise(f.raiseInput(main, other, { source, discipline: 'civ' }), [
      engineer(['civ']),
    ]);

    await expect(storedDiscipline(blockerId)).resolves.toBe('CIV');
  });

  it('is left out by "none of these disciplines" however it is stored', async () => {
    const { blockerId } = await raise(f.raiseInput(main, other, { discipline: 'MEP' }));
    await storeAsTyped(blockerId, 'Mep');

    const outside = await f.as(main, (tx) =>
      tx
        .select({ id: blockers.id, discipline: blockers.discipline })
        .from(blockers)
        .where(notInDisciplines(blockers.discipline, ['mep'])),
    );

    expect(outside.map((row) => row.id)).not.toContain(blockerId);
    expect(outside.map((row) => row.discipline)).toContain('CIV');
  });
});

describe('the words searched in the register', () => {
  const found = (q: string) =>
    f.as(
      main,
      async (tx, viewer) => {
        const page = await f.service.list(tx, viewer, { limit: 100, q });
        return page.items.map((item) => item.id);
      },
      { roles: [role('project_manager')] },
    );

  it('are looked for in the reference and both titles, whatever the case', async () => {
    const { blockerId } = await raise(
      f.raiseInput(main, other, { titleEn: 'Riser shaft 50% open', titleAr: 'فتحة المنور' }),
    );

    await expect(found('riser SHAFT')).resolves.toEqual([blockerId]);
    await expect(found('المنور')).resolves.toEqual([blockerId]);
    const ref = (
      await f.db.postgres.adminPool.query<{ ref: string }>(
        `select ref from blockers where id = $1`,
        [blockerId],
      )
    ).rows[0]?.ref;
    await expect(found((ref ?? '').toLowerCase())).resolves.toEqual([blockerId]);
  });

  it('are characters as typed, never a pattern', async () => {
    const wall = await raise(f.raiseInput(main, other, { titleEn: 'Wall set out wrong' }));
    const tray = await raise(f.raiseInput(main, other, { titleEn: 'Cable tray 70% done' }));

    // As a pattern, `0%` would match the reference of the wall too.
    const percent = await found('0%');
    expect(percent).toContain(tray.blockerId);
    expect(percent).not.toContain(wall.blockerId);
    await expect(found('W_ll')).resolves.toEqual([]);
    await expect(found('%%')).resolves.toEqual([]);
  });

  it('show nothing beyond what the caller may see', async () => {
    const { blockerId } = await raise(
      f.raiseInput(main, other, { titleEn: 'Plant room flooded', discipline: 'MEP' }),
    );
    const limited = await f.as(
      main,
      (tx, viewer) => f.service.list(tx, viewer, { limit: 100, q: 'flooded' }),
      { roles: [engineer(['CIV'])] },
    );

    expect(limited.items).toEqual([]);
    await expect(found('flooded')).resolves.toEqual([blockerId]);
  });
});
