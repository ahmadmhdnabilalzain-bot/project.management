/**
 * The baseline programme file made from the programme (design programme.md §6). Every file that is
 * made is read back by M04's own reader, so the two cannot drift apart unseen.
 */
import { describe, expect, it } from 'vitest';
import { readProgramme, weightsFor } from '../progress/baseline/programme.js';
import {
  type BaselineActivity,
  baselineFile,
  type BaselineInput,
  type BaselineNode,
} from './baseline.file.js';

const MAIN = 'main';
const OTHER = 'other';
const companies = [
  { id: MAIN, name: 'Main Build LLC' },
  { id: OTHER, name: 'Lift, Escalator "Co"' },
];

const node = (id: string, parentId: string | null, more: Partial<BaselineNode> = {}) => ({
  id,
  parentId,
  code: id.toUpperCase(),
  nameEn: `Node ${id}`,
  nameAr: null,
  nodeType: parentId === null ? 'project' : 'activity',
  method: null,
  uom: null,
  totalQuantityMilli: null,
  discipline: null,
  responsibleOrgId: null,
  ...more,
});

const activity = (wbsNodeId: string, more: Partial<BaselineActivity> = {}): BaselineActivity => ({
  code: `ACT-${wbsNodeId}`,
  wbsNodeId,
  earlyStart: '2027-01-04',
  earlyFinish: '2027-01-15',
  totalFloatDays: 0,
  responsibleOrgId: null,
  ...more,
});

const nodes = [
  node('root', null),
  node('sub', 'root', { nodeType: 'package', nameAr: 'الأساسات' }),
  node('piles', 'sub', {
    method: 'quantity_measured',
    uom: 'm',
    totalQuantityMilli: 1_250_500,
    discipline: 'civil',
    responsibleOrgId: MAIN,
  }),
  node('caps', 'sub'),
  node('unused', 'root'),
];

const input = (more: Partial<BaselineInput> = {}): BaselineInput => ({
  nodes,
  activities: [
    activity('piles', { earlyStart: '2027-01-11', totalFloatDays: 4 }),
    activity('piles', { earlyFinish: '2027-02-01', totalFloatDays: -2 }),
    activity('caps', { responsibleOrgId: OTHER, totalFloatDays: null }),
  ],
  companies,
  mainContractorId: MAIN,
  ...more,
});

/** As M04 reads it against the same breakdown. */
const readBack = (given: BaselineInput) => {
  const plan = readProgramme(new TextEncoder().encode(baselineFile(given)), {
    // What M04 also knows of a node, and this file does not depend on.
    nodes: given.nodes.map((n) => ({ ...n, hasSteps: false, hasEntries: false })),
    organisations: given.companies,
  });
  expect(plan.errors).toEqual([]);
  return new Map(plan.nodes.map((planned) => [planned.code, planned]));
};

const refusal = (given: BaselineInput) => {
  try {
    baselineFile(given);
  } catch (error) {
    const { code, clientParams } = error as {
      code: string;
      clientParams?: Record<string, string>;
    };
    return { code, ...clientParams };
  }
  throw new Error('not refused');
};

describe('the baseline file of a programme', () => {
  it('has_one_row_per_node_with_activities_and_each_node_above_it', () => {
    expect([...readBack(input()).keys()]).toEqual(['SUB', 'PILES', 'CAPS']);
  });

  it('rolls_dates_and_float_up_to_the_node', () => {
    const planned = readBack(input());

    expect(planned.get('PILES')?.leaf).toMatchObject({
      plannedStart: '2027-01-04',
      plannedFinish: '2027-02-01',
      totalFloatDays: -2,
    });
    expect(planned.get('CAPS')?.leaf?.totalFloatDays).toBeNull();
    expect(planned.get('SUB')).toMatchObject({ nameAr: 'الأساسات', leaf: null });
  });

  it('keeps_the_progress_settings_of_the_node', () => {
    expect(readBack(input()).get('PILES')?.leaf).toMatchObject({
      method: 'quantity_measured',
      uom: 'm',
      totalQuantityMilli: 1_250_500,
      discipline: 'civil',
    });
  });

  it('names_the_activities_company_else_the_nodes_else_the_main_contractor', () => {
    const planned = readBack(
      input({
        nodes: nodes.map((n) => (n.id === 'piles' ? { ...n, responsibleOrgId: OTHER } : n)),
        activities: [activity('piles'), activity('caps')],
      }),
    );
    expect(planned.get('PILES')?.leaf?.responsibleOrgId).toBe(OTHER);
    expect(planned.get('CAPS')?.leaf?.responsibleOrgId).toBe(MAIN);
    expect(readBack(input()).get('CAPS')?.leaf?.responsibleOrgId).toBe(OTHER);
  });

  it('refuses_a_programme_without_activities', () => {
    expect(refusal(input({ activities: [] }))).toEqual({ code: 'PROGRAMME_BASELINE_EMPTY' });
  });

  it('refuses_activities_above_the_lowest_level_and_names_the_nodes', () => {
    expect(
      refusal(input({ activities: [activity('sub'), activity('root'), activity('caps')] })),
    ).toEqual({ code: 'PROGRAMME_BASELINE_NOT_LEAF', nodes: 'ROOT, SUB' });
  });

  it('refuses_the_project_itself_even_when_nothing_is_under_it', () => {
    expect(refusal(input({ nodes: [node('root', null)], activities: [activity('root')] }))).toEqual(
      { code: 'PROGRAMME_BASELINE_NOT_LEAF', nodes: 'ROOT' },
    );
  });

  it('refuses_two_companies_on_one_node', () => {
    const activities = [
      activity('caps', { responsibleOrgId: OTHER }),
      activity('caps', { responsibleOrgId: MAIN }),
    ];
    expect(refusal(input({ activities }))).toEqual({
      code: 'PROGRAMME_BASELINE_TWO_COMPANIES',
      nodes: 'CAPS',
    });
  });

  it('refuses_a_company_that_is_no_longer_on_the_project', () => {
    const activities = [activity('caps', { responsibleOrgId: 'gone' })];
    expect(refusal(input({ activities }))).toEqual({
      code: 'PROGRAMME_BASELINE_COMPANY',
      nodes: 'CAPS',
    });
  });

  it.each(['=1+1', '+A1', '-A1', '@SUM(A1)', '\t=1'])(
    'refuses_a_name_that_a_spreadsheet_would_run: %j',
    (nameEn) => {
      const changed = nodes.map((n) => (n.id === 'sub' ? { ...n, nameEn } : n));
      expect(refusal(input({ nodes: changed }))).toEqual({
        code: 'PROGRAMME_BASELINE_TEXT',
        nodes: 'SUB',
      });
    },
  );

  it('refuses_an_arabic_name_that_starts_like_a_formula', () => {
    const changed = nodes.map((n) => (n.id === 'sub' ? { ...n, nameAr: '=الأساسات' } : n));

    expect(refusal(input({ nodes: changed }))).toEqual({
      code: 'PROGRAMME_BASELINE_TEXT',
      nodes: 'SUB',
    });
  });

  it('starts_with_the_mark_excel_needs_for_arabic_and_M04_reads_it', () => {
    const bytes = new TextEncoder().encode(baselineFile(input()));

    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(readBack(input()).get('SUB')?.nameAr).toBe('الأساسات');
  });

  it('names_the_activities_of_a_removed_node_instead_of_leaving_them_out', () => {
    const activities = [activity('caps'), activity('removed', { code: 'A900' })];

    expect(refusal(input({ activities }))).toEqual({
      code: 'PROGRAMME_BASELINE_NODE_GONE',
      activities: 'A900',
    });
  });

  it('gives_no_weights_so_the_import_drafts_equal_shares', () => {
    const planned = [...readBack(input()).values()];
    const places = [
      { key: 'root', parentKey: null },
      ...planned.map((row) => ({ key: row.code, parentKey: row.code === 'SUB' ? 'root' : 'SUB' })),
    ];
    const declared = new Map(
      planned.flatMap((row) => (row.weightBp === null ? [] : [[row.code, row.weightBp] as const])),
    );

    const { basis, weights } = weightsFor(places, declared, new Map());

    expect(declared.size).toBe(0);
    expect(basis).toBe('equal');
    expect([weights.get('PILES'), weights.get('CAPS')]).toEqual([5000, 5000]);
  });

  it('refuses_more_rows_than_M04_takes', () => {
    const many = Array.from({ length: 5001 }, (_, i) => node(`n${String(i)}`, 'root'));
    const given = input({
      nodes: [node('root', null), ...many],
      activities: many.map((n) => activity(n.id)),
    });
    expect(refusal(given)).toEqual({ code: 'PROGRAMME_BASELINE_TOO_LARGE' });
    expect(() => baselineFile({ ...given, activities: given.activities.slice(1) })).not.toThrow();
  });
});
