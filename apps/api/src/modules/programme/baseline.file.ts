/**
 * The M04 baseline programme file made from the programme (design programme.md §6): one row per
 * node of the breakdown that holds activities, and each node above it. Pure. What the file cannot
 * say truthfully is refused with the nodes to look at; nothing is left out or changed silently.
 */
import { PROGRAMME_LIMITS } from '../progress/baseline/programme.js';
import { ProgrammeError, type ProgrammeRefusal } from './programme.errors.js';

export interface BaselineNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly nodeType: string;
  /** Null while the node has no progress settings. */
  readonly method:
    'quantity_measured' | 'units_complete' | 'milestone_steps' | 'manual_percent' | null;
  readonly uom: string | null;
  readonly totalQuantityMilli: number | null;
  readonly discipline: string | null;
  readonly responsibleOrgId: string | null;
}

export interface BaselineActivity {
  readonly code: string;
  readonly wbsNodeId: string;
  readonly earlyStart: string;
  readonly earlyFinish: string;
  /** Null for a finished activity. */
  readonly totalFloatDays: number | null;
  readonly responsibleOrgId: string | null;
}

export interface BaselineInput {
  readonly nodes: readonly BaselineNode[];
  readonly activities: readonly BaselineActivity[];
  /** The companies with a place on the project, as M04 finds them by name. */
  readonly companies: readonly { readonly id: string; readonly name: string }[];
  readonly mainContractorId: string;
}

const COLUMNS = [
  'wbs_code',
  'parent_wbs_code',
  'name_en',
  'name_ar',
  'node_type',
  'planned_start',
  'planned_finish',
  'weight_pct',
  'effort_hours',
  'total_float_days',
  'responsible_org',
  'trade',
  'method',
  'uom',
  'total_quantity',
] as const;
type Row = Partial<Record<(typeof COLUMNS)[number], string>>;

/**
 * A cell a spreadsheet would run as a formula when the planner opens the file. Matches "=1+1",
 * " -A" and "@SUM(A1)"; rejects "Level -1" and "A=B".
 */
const FORMULA = /^\s*[=+\-@]|^[\t\r]/;
/** A cell that must be quoted. Matches "a,b" and "5\" pipe"; rejects "plain text". */
const NEEDS_QUOTES = /[",\r\n]/;

/** Without it Excel reads the file in the machine's code page and spoils Arabic; M04 drops it. */
const BYTE_ORDER_MARK = '\uFEFF';
const NAMED = 20;
const MILLI_PER_UNIT = 1000;

function refuse(reason: ProgrammeRefusal, message: string, codes: readonly string[] = []): never {
  throw new ProgrammeError(
    reason,
    message,
    codes.length === 0 ? undefined : { clientParams: { nodes: codes.slice(0, NAMED).join(', ') } },
  );
}

const cell = (value: string): string =>
  NEEDS_QUOTES.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

const quantity = (milli: number): string => String(milli / MILLI_PER_UNIT);

interface Leaf {
  start: string;
  finish: string;
  float: number | null;
  readonly companies: Set<string>;
}

/** What the activities of each node say together. */
function rollUp(activities: readonly BaselineActivity[]): Map<string, Leaf> {
  const leaves = new Map<string, Leaf>();
  for (const activity of activities) {
    const leaf = leaves.get(activity.wbsNodeId) ?? {
      start: activity.earlyStart,
      finish: activity.earlyFinish,
      float: null,
      companies: new Set<string>(),
    };
    if (activity.earlyStart < leaf.start) leaf.start = activity.earlyStart;
    if (activity.earlyFinish > leaf.finish) leaf.finish = activity.earlyFinish;
    if (activity.totalFloatDays !== null) {
      leaf.float = Math.min(leaf.float ?? activity.totalFloatDays, activity.totalFloatDays);
    }
    if (activity.responsibleOrgId !== null) leaf.companies.add(activity.responsibleOrgId);
    leaves.set(activity.wbsNodeId, leaf);
  }
  return leaves;
}

/** The nodes of the file, each after the node above it; the project itself is not a row. */
function rowsOf(nodes: readonly BaselineNode[], used: ReadonlySet<string>): BaselineNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const placed = new Set<string>();
  const rows: BaselineNode[] = [];
  for (const id of used) {
    const chain: BaselineNode[] = [];
    let node = byId.get(id);
    // The project itself has no parent and is no row.
    while (typeof node?.parentId === 'string' && !placed.has(node.id)) {
      placed.add(node.id);
      chain.push(node);
      node = byId.get(node.parentId);
    }
    rows.push(...chain.reverse());
  }
  return rows;
}

/** An activity whose node was removed has no row; it is named, never left out. */
function assertNodesStand(
  nodes: readonly BaselineNode[],
  activities: readonly BaselineActivity[],
): void {
  const standing = new Set(nodes.map((node) => node.id));
  const lost = activities.filter((activity) => !standing.has(activity.wbsNodeId));
  if (lost.length > 0) {
    throw new ProgrammeError('baselineNodeGone', 'Activities stand under a removed node.', {
      clientParams: {
        activities: lost
          .slice(0, NAMED)
          .map((activity) => activity.code)
          .join(', '),
      },
    });
  }
}

function assertLowestLevel(
  nodes: readonly BaselineNode[],
  leaves: ReadonlyMap<string, Leaf>,
): void {
  const parents = new Set(nodes.map((node) => node.parentId));
  const above = nodes.filter(
    (node) => leaves.has(node.id) && (node.parentId === null || parents.has(node.id)),
  );
  if (above.length > 0) {
    refuse(
      'baselineNotLeaf',
      'Activities stand above the lowest level.',
      above.map((node) => node.code),
    );
  }
}

/** The one company its activities name, else the node's, else the main contractor. */
function companyOf(node: BaselineNode, leaf: Leaf, input: BaselineInput): string {
  const [named] = leaf.companies;
  return named ?? node.responsibleOrgId ?? input.mainContractorId;
}

function rowOf(
  node: BaselineNode,
  leaf: Leaf | undefined,
  parentCode: string,
  company: string,
): Row {
  const row: Row = {
    wbs_code: node.code,
    parent_wbs_code: parentCode,
    name_en: node.nameEn,
    name_ar: node.nameAr ?? '',
    node_type: node.nodeType,
  };
  if (leaf === undefined) return row;
  return {
    ...row,
    planned_start: leaf.start,
    planned_finish: leaf.finish,
    total_float_days: leaf.float === null ? '' : String(leaf.float),
    responsible_org: company,
    trade: node.discipline ?? '',
    method: node.method ?? '',
    uom: node.uom ?? '',
    total_quantity: node.totalQuantityMilli === null ? '' : quantity(node.totalQuantityMilli),
  };
}

/** The file as CSV text, in the columns M04 reads. */
export function baselineFile(input: BaselineInput): string {
  const leaves = rollUp(input.activities);
  if (leaves.size === 0) refuse('baselineEmpty', 'The programme has no activities.');
  assertNodesStand(input.nodes, input.activities);
  assertLowestLevel(input.nodes, leaves);
  const mixed = input.nodes.filter((node) => (leaves.get(node.id)?.companies.size ?? 0) > 1);
  if (mixed.length > 0) {
    refuse(
      'baselineTwoCompanies',
      'Two companies stand on one node.',
      mixed.map((node) => node.code),
    );
  }
  const rows = rowsOf(input.nodes, new Set(leaves.keys()));
  if (rows.length > PROGRAMME_LIMITS.maxRows) {
    refuse('baselineTooLarge', `More than ${String(PROGRAMME_LIMITS.maxRows)} rows.`);
  }

  const codes = new Map(input.nodes.map((node) => [node.id, node]));
  const names = new Map(input.companies.map((company) => [company.id, company.name]));
  const strangers: string[] = [];
  const unsafe: string[] = [];
  const lines = rows.map((node) => {
    const parent = node.parentId === null ? undefined : codes.get(node.parentId);
    const leaf = leaves.get(node.id);
    const company = leaf === undefined ? '' : names.get(companyOf(node, leaf, input));
    if (company === undefined) strangers.push(node.code);
    const row = rowOf(
      node,
      leaf,
      parent === undefined || parent.parentId === null ? '' : parent.code,
      company ?? '',
    );
    const texts = [row.wbs_code, row.name_en, row.name_ar, row.responsible_org];
    if (texts.some((text) => FORMULA.test(text ?? ''))) unsafe.push(node.code);
    return COLUMNS.map((column) => cell(row[column] ?? '')).join(',');
  });
  if (strangers.length > 0) {
    refuse('baselineCompany', 'A named company is not on the project.', strangers);
  }
  if (unsafe.length > 0) {
    refuse('baselineText', 'A name starts like a spreadsheet formula.', unsafe);
  }
  return BYTE_ORDER_MARK + [COLUMNS.join(','), ...lines].join('\r\n') + '\r\n';
}
