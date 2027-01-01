import { describe, expect, it } from 'vitest';
import {
  readProgramme,
  type ExistingNode,
  type ProgrammeContext,
  weightsFor,
} from './programme.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const HEADER =
  'wbs_code,parent_wbs_code,name_en,node_type,planned_start,planned_finish,weight_pct,effort_hours,responsible_org,method,uom,total_quantity,trade';

const root: ExistingNode = {
  id: 'root',
  parentId: null,
  code: 'ROOT',
  nodeType: 'project',
  method: null,
  uom: null,
  responsibleOrgId: null,
  hasSteps: false,
  hasEntries: false,
};

const context = (nodes: readonly ExistingNode[] = [root]): ProgrammeContext => ({
  nodes,
  organisations: [
    { id: ORG, name: 'Ironbark Contracting' },
    { id: 'x', name: 'Twin' },
    { id: 'y', name: 'twin' },
  ],
});

const read = (lines: string[], nodes?: readonly ExistingNode[]) =>
  readProgramme(new TextEncoder().encode([HEADER, ...lines].join('\n')), context(nodes));

const PACKAGE = 'sub,,Substructure,package,,,,,,,,,';
const leaf = (code: string, extra: Partial<Record<string, string>> = {}) => {
  const cell = {
    parent: 'sub',
    name: code,
    type: 'activity',
    start: '2026-02-01',
    finish: '2026-03-01',
    weight: '',
    effort: '',
    org: 'ironbark contracting',
    method: '',
    uom: '',
    total: '',
    trade: '',
    ...extra,
  };
  return [
    code,
    cell.parent,
    cell.name,
    cell.type,
    cell.start,
    cell.finish,
    cell.weight,
    cell.effort,
    cell.org,
    cell.method,
    cell.uom,
    cell.total,
    cell.trade,
  ].join(',');
};

describe('readProgramme', () => {
  it('builds the nodes parents first, codes in upper case, wherever the parent is listed', () => {
    const plan = read([leaf('a1', { effort: '12.5', trade: 'Civil' }), PACKAGE]);

    expect(plan.errors).toEqual([]);
    expect(plan.nodes.map((node) => [node.code, node.parentKey, node.existingId])).toEqual([
      ['SUB', 'root', null],
      ['A1', 'new:3', null],
    ]);
    expect(plan.nodes[1]?.leaf).toMatchObject({
      plannedStart: '2026-02-01',
      plannedFinish: '2026-03-01',
      responsibleOrgId: ORG,
      method: 'manual_percent',
      discipline: 'civil',
    });
    expect(plan.nodes[1]?.effortMilli).toBe(12_500);
  });

  it('matches a row to the node that already has its code under the same parent', () => {
    const sub = { ...root, id: 'sub', parentId: 'root', code: 'SUB', nodeType: 'package' };

    const plan = read([leaf('a1'), PACKAGE], [root, sub]);

    expect(plan.nodes.map((node) => node.existingId)).toEqual(['sub', null]);
  });

  it.each([
    ['a code twice under one parent', [PACKAGE, leaf('a1'), leaf('A1')], 'DUPLICATE_CODE'],
    ['an unknown parent', [leaf('a1', { parent: 'nope' })], 'PARENT_UNKNOWN'],
    [
      'a parent code used in two places',
      [
        PACKAGE,
        'two,,Two,package,,,,,,,,,',
        leaf('k'),
        leaf('k', { parent: 'two' }),
        leaf('z', { parent: 'k' }),
      ],
      'PARENT_AMBIGUOUS',
    ],
    [
      'rows that are each other’s parent',
      ['p,q,P,package,,,,,,,,,', 'q,p,Q,package,,,,,,,,,'],
      'PARENT_CYCLE',
    ],
    ['a leaf without dates', [PACKAGE, leaf('a1', { start: '' })], 'REQUIRED'],
    ['a finish before its start', [PACKAGE, leaf('a1', { finish: '2026-01-01' })], 'DATE_ORDER'],
    ['a date that is none', [PACKAGE, leaf('a1', { start: '2026-02-30' })], 'DATE_INVALID'],
    ['a date after 2099', [PACKAGE, leaf('a1', { finish: 'infinity' })], 'DATE_INVALID'],
    ['an unknown company', [PACKAGE, leaf('a1', { org: 'Nobody' })], 'ORG_UNKNOWN'],
    ['two companies of one name', [PACKAGE, leaf('a1', { org: 'Twin' })], 'ORG_AMBIGUOUS'],
    ['a weight of zero', [PACKAGE, leaf('a1', { weight: '0' })], 'NUMBER_INVALID'],
    ['three decimals of a weight', [PACKAGE, leaf('a1', { weight: '1.005' })], 'NUMBER_INVALID'],
    [
      'a quantity method without unit',
      [PACKAGE, leaf('a1', { method: 'units_complete' })],
      'REQUIRED',
    ],
    [
      'steps nobody defined',
      [PACKAGE, leaf('a1', { method: 'milestone_steps' })],
      'METHOD_NEEDS_STEPS',
    ],
    ['an activity under the root', [leaf('a1', { parent: '' })], 'NESTING'],
    ['a code that is none', [PACKAGE, leaf('a/1')], 'CODE_INVALID'],
    ['money in a name', [PACKAGE, leaf('a1', { name: 'Pay AED 500' })], 'NAME_INVALID'],
  ])('refuses %s', (_name, lines, code) => {
    expect(read(lines).errors.map((error) => error.code)).toContain(code);
  });

  it('keeps the method of a leaf that has progress', () => {
    const sub = { ...root, id: 'sub', parentId: 'root', code: 'SUB', nodeType: 'package' };
    const used = {
      ...sub,
      id: 'a1',
      parentId: 'sub',
      code: 'A1',
      nodeType: 'activity',
      method: 'units_complete' as const,
      uom: 'no',
      hasEntries: true,
    };

    const changed = read([PACKAGE, leaf('a1', { method: 'manual_percent' })], [root, sub, used]);
    expect(changed.errors).toEqual([{ line: 3, column: 'method', code: 'METHOD_FIXED' }]);

    const parent = read([PACKAGE, leaf('a2', { parent: 'a1' })], [root, sub, used]);
    expect(parent.errors.map((error) => error.code)).toContain('NODE_HAS_ENTRIES');
  });

  it('keeps the responsible company of a leaf that has progress', () => {
    const sub = { ...root, id: 'sub', parentId: 'root', code: 'SUB', nodeType: 'package' };
    const used = {
      ...sub,
      id: 'a1',
      parentId: 'sub',
      code: 'A1',
      nodeType: 'activity',
      method: 'manual_percent' as const,
      responsibleOrgId: 'somebody else',
      hasEntries: true,
    };

    expect(read([PACKAGE, leaf('a1')], [root, sub, used]).errors).toEqual([
      { line: 3, column: 'responsible_org', code: 'RESPONSIBLE_FIXED' },
    ]);
    const unused = { ...used, hasEntries: false };
    expect(read([PACKAGE, leaf('a1')], [root, sub, unused]).errors).toEqual([]);
  });

  it('warns when the declared weights of one group do not add up', () => {
    const plan = read([PACKAGE, leaf('a1', { weight: '40' }), leaf('a2', { weight: '40' })]);

    expect(plan.errors).toEqual([]);
    expect(plan.warnings).toContainEqual({ line: 3, column: 'weight_pct', code: 'WEIGHT_SUM' });
  });
});

describe('weightsFor', () => {
  const nodes = [
    { key: 'root', parentKey: null },
    { key: 'a', parentKey: 'root' },
    { key: 'b', parentKey: 'root' },
    { key: 'a1', parentKey: 'a' },
    { key: 'a2', parentKey: 'a' },
    { key: 'b1', parentKey: 'b' },
    { key: 'b2', parentKey: 'b' },
  ];

  it('takes the declared weights of a full group, then man-hours, then the equal split', () => {
    const { weights, basis } = weightsFor(
      nodes,
      new Map([
        ['a1', 7000],
        ['a2', 3000],
        ['b1', 9000],
      ]),
      new Map([
        ['a1', 1000],
        ['a2', 1000],
        ['b1', 3000],
        ['b2', 1000],
      ]),
    );

    expect(Object.fromEntries(weights)).toEqual({
      a: 3333,
      b: 6667,
      a1: 7000,
      a2: 3000,
      b1: 7500,
      b2: 2500,
    });
    expect(basis).toBe('manual_declared');
  });

  it('never gives a node with a sliver of the hours no weight at all', () => {
    const { weights, basis } = weightsFor(
      nodes.slice(0, 3),
      new Map(),
      new Map([
        ['a', 1],
        ['b', 1_000_000_000],
      ]),
    );

    expect(Object.fromEntries(weights)).toEqual({ a: 1, b: 9999 });
    expect(basis).toBe('effort');
  });

  it('is equal when nothing says otherwise', () => {
    expect(weightsFor(nodes.slice(0, 3), new Map(), new Map()).basis).toBe('equal');
  });
});
