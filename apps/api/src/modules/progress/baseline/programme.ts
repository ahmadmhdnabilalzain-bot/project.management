import {
  createNodeInputSchema,
  isNestingAllowed,
  MAX_TREE_DEPTH,
  moneyFreeText,
} from '@pm/contracts';
import { distributeLargestRemainder, equalWeightsBp } from '@pm/progress';
import type { ProgressMethod } from '../../../platform/database/schema/index.js';
import { z } from 'zod';
import { type CsvRow, readTable } from '../../../platform/csv/csv.js';

/**
 * The baseline programme file (design `live-progress-report.md` §3.1) read against the WBS as it
 * is. Pure: the caller gives the nodes and the companies, and writes what comes out.
 */
export const PROGRAMME_LIMITS = {
  maxRows: 5000,
  required: ['wbs_code', 'parent_wbs_code', 'name_en', 'node_type'],
  known: [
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
    'uom',
    'total_quantity',
    'method',
  ],
} as const;

export const MAX_IMPORT_ISSUES = 200;

export type ImportCode =
  | 'CODE_INVALID'
  | 'NAME_INVALID'
  | 'TYPE_INVALID'
  | 'TYPE_CHANGES'
  | 'NESTING'
  | 'DUPLICATE_CODE'
  | 'PARENT_UNKNOWN'
  | 'PARENT_AMBIGUOUS'
  | 'PARENT_CYCLE'
  | 'REQUIRED'
  | 'DATE_INVALID'
  | 'DATE_ORDER'
  | 'NUMBER_INVALID'
  | 'ORG_UNKNOWN'
  | 'ORG_AMBIGUOUS'
  | 'TRADE_INVALID'
  | 'METHOD_INVALID'
  | 'METHOD_FIXED'
  | 'METHOD_NEEDS_STEPS'
  | 'RESPONSIBLE_FIXED'
  | 'NODE_HAS_ENTRIES'
  | 'SCOPE_UNKNOWN'
  | 'FALLS'
  | 'NOT_COMPLETE'
  | 'WEEK_GAP'
  | 'TOO_MANY_WEEKS'
  | 'WEIGHT_SUM';

/** A fault of one cell. It never repeats the cell: the file may hold anything. */
export interface ImportIssue {
  readonly line: number;
  readonly column: string;
  readonly code: ImportCode;
}

export interface ExistingNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly code: string;
  readonly nodeType: string;
  /** Null while the node has no progress configuration. */
  readonly method: ProgressMethod | null;
  readonly uom: string | null;
  readonly responsibleOrgId: string | null;
  readonly hasSteps: boolean;
  readonly hasEntries: boolean;
}

export interface ProgrammeContext {
  readonly nodes: readonly ExistingNode[];
  readonly organisations: readonly { readonly id: string; readonly name: string }[];
}

export interface PlannedLeaf {
  readonly plannedStart: string;
  readonly plannedFinish: string;
  readonly method: ProgressMethod;
  readonly uom: string | null;
  readonly totalQuantityMilli: number | null;
  readonly responsibleOrgId: string;
  readonly discipline: string | null;
  readonly totalFloatDays: number | null;
}

export interface PlannedNode {
  /** The id of the node it is, or `new:<line>` until it is created. */
  readonly key: string;
  readonly parentKey: string | null;
  readonly existingId: string | null;
  readonly line: number;
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly nodeType: 'package' | 'activity';
  readonly weightBp: number | null;
  readonly effortMilli: number | null;
  /** Null for a node with children. */
  readonly leaf: PlannedLeaf | null;
}

export interface ProgrammePlan {
  /** Parents before children; only meaningful without errors. */
  readonly nodes: readonly PlannedNode[];
  readonly errors: readonly ImportIssue[];
  readonly warnings: readonly ImportIssue[];
  readonly rowCount: number;
  readonly ignoredColumns: readonly string[];
}

const METHODS: readonly ProgressMethod[] = [
  'quantity_measured',
  'units_complete',
  'milestone_steps',
  'manual_percent',
];
const QUANTITY_METHODS: ReadonlySet<ProgressMethod> = new Set([
  'quantity_measured',
  'units_complete',
]);
// The consultant and the client read these names, so no amount travels in one (L-062).
const NAME = moneyFreeText(z.string().max(200));
const UOM = /^[A-Za-z0-9/%.]{1,16}$/;
const TRADE = /^[a-z0-9_]{1,32}$/;
const FIRST_DATE = '2000-01-01';
const LAST_DATE = '2099-12-31';

interface Draft {
  readonly row: CsvRow;
  readonly code: string;
  parent: Draft | ExistingNode | null;
  existing: ExistingNode | null;
}

type Report = (line: number, column: string, code: ImportCode) => void;

export function readProgramme(file: Uint8Array, context: ProgrammeContext): ProgrammePlan {
  const table = readTable(file, PROGRAMME_LIMITS);
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const report: Report = (line, column, code) => {
    if (errors.length < MAX_IMPORT_ISSUES) errors.push({ line, column, code });
  };
  const root = context.nodes.find((node) => node.parentId === null) ?? null;
  const drafts = table.rows.map((row): Draft => ({
    row,
    code: (row.cells['wbs_code'] ?? '').toUpperCase(),
    parent: null,
    existing: null,
  }));
  linkParents(drafts, context.nodes, root, report);
  const ordered = parentsFirst(drafts, report);
  matchExisting(ordered, context.nodes, report);
  const nodes = ordered.map((draft) => plan(draft, drafts, context, report));
  warnings.push(...weightWarnings(nodes));
  return {
    nodes,
    errors,
    warnings,
    rowCount: table.rows.length,
    ignoredColumns: table.ignoredColumns,
  };
}

const isDraft = (node: Draft | ExistingNode): node is Draft => 'row' in node;

/** The parent a row names: a row of the file first, else a node of the tree. */
function linkParents(
  drafts: readonly Draft[],
  nodes: readonly ExistingNode[],
  root: ExistingNode | null,
  report: Report,
): void {
  const inFile = groupBy(drafts, (draft) => draft.code);
  const inTree = groupBy(nodes, (node) => node.code);
  for (const draft of drafts) {
    const wanted = (draft.row.cells['parent_wbs_code'] ?? '').toUpperCase();
    if (wanted === '') {
      draft.parent = root;
      continue;
    }
    const candidates: readonly (Draft | ExistingNode)[] =
      inFile.get(wanted) ?? inTree.get(wanted) ?? [];
    const [first, second] = candidates;
    if (first === undefined) report(draft.row.line, 'parent_wbs_code', 'PARENT_UNKNOWN');
    else if (second !== undefined) report(draft.row.line, 'parent_wbs_code', 'PARENT_AMBIGUOUS');
    else draft.parent = first;
  }
}

function parentsFirst(drafts: readonly Draft[], report: Report): Draft[] {
  const ordered: Draft[] = [];
  const state = new Map<Draft, 'open' | 'done'>();
  for (const start of drafts) {
    const chain: Draft[] = [];
    let next: Draft | ExistingNode | null = start;
    while (next !== null && isDraft(next) && !state.has(next)) {
      state.set(next, 'open');
      chain.push(next);
      next = next.parent;
    }
    if (next !== null && isDraft(next) && state.get(next) === 'open') {
      report(next.row.line, 'parent_wbs_code', 'PARENT_CYCLE');
      next.parent = null;
    }
    for (const draft of chain.reverse()) {
      state.set(draft, 'done');
      ordered.push(draft);
    }
  }
  return ordered;
}

/** A row is the node that already has its code under its parent. */
function matchExisting(
  ordered: readonly Draft[],
  nodes: readonly ExistingNode[],
  report: Report,
): void {
  const byPlace = new Map(nodes.map((node) => [`${node.parentId ?? ''}/${node.code}`, node]));
  const seen = new Set<string>();
  for (const draft of ordered) {
    const parent = draft.parent;
    const parentId = parent === null ? null : isDraft(parent) ? parent.existing?.id : parent.id;
    if (parentId !== undefined && parentId !== null) {
      draft.existing = byPlace.get(`${parentId}/${draft.code}`) ?? null;
    }
    const place = `${parentKeyOf(draft) ?? ''}/${draft.code}`;
    if (seen.has(place)) report(draft.row.line, 'wbs_code', 'DUPLICATE_CODE');
    seen.add(place);
  }
}

function keyOf(node: Draft | ExistingNode): string {
  if (!isDraft(node)) return node.id;
  return node.existing?.id ?? `new:${String(node.row.line)}`;
}

const parentKeyOf = (draft: Draft): string | null =>
  draft.parent === null ? null : keyOf(draft.parent);

function plan(
  draft: Draft,
  drafts: readonly Draft[],
  context: ProgrammeContext,
  report: Report,
): PlannedNode {
  const { row, existing } = draft;
  const cell = (name: string): string => row.cells[name] ?? '';
  const fault = (column: string, code: ImportCode): void => {
    report(row.line, column, code);
  };
  const nodeType = cell('node_type').toLowerCase() === 'package' ? 'package' : 'activity';
  if (!['package', 'activity'].includes(cell('node_type').toLowerCase())) {
    fault('node_type', 'TYPE_INVALID');
  } else if (existing !== null && existing.nodeType !== nodeType) {
    fault('node_type', 'TYPE_CHANGES');
  }
  checkPlace(draft, nodeType, fault);
  checkNames(draft.code, cell, nodeType, fault);

  const isLeaf =
    !drafts.some((other) => other.parent === draft) &&
    !context.nodes.some((node) => existing !== null && node.parentId === existing.id);
  const weight = decimal(cell('weight_pct'), 2, fault, 'weight_pct');
  if (weight !== null && (weight < 1 || weight > 10_000)) fault('weight_pct', 'NUMBER_INVALID');
  return {
    key: keyOf(draft),
    parentKey: parentKeyOf(draft),
    existingId: existing?.id ?? null,
    line: row.line,
    code: draft.code,
    nameEn: cell('name_en'),
    nameAr: cell('name_ar') === '' ? null : cell('name_ar'),
    nodeType,
    weightBp: weight,
    effortMilli: decimal(cell('effort_hours'), 3, fault, 'effort_hours'),
    leaf: isLeaf ? readLeaf(cell, existing, context, fault) : null,
  };
}

export type Fault = (column: string, code: ImportCode) => void;

function checkPlace(draft: Draft, nodeType: string, fault: Fault): void {
  const parent = draft.parent;
  if (parent !== null && !isDraft(parent) && parent.hasEntries) {
    fault('parent_wbs_code', 'NODE_HAS_ENTRIES');
  }
  if (parent !== null && isDraft(parent) && parent.existing?.hasEntries === true) {
    fault('parent_wbs_code', 'NODE_HAS_ENTRIES');
  }
  const parentType =
    parent === null
      ? 'project'
      : isDraft(parent)
        ? (parent.row.cells['node_type'] ?? '').toLowerCase()
        : parent.nodeType;
  let depth = 1;
  for (let up = parent; up !== null && depth <= MAX_TREE_DEPTH; depth += 1) {
    up = isDraft(up) ? up.parent : null;
  }
  if (!isNestingAllowed('wbs', parentType, nodeType) || depth >= MAX_TREE_DEPTH) {
    fault('node_type', 'NESTING');
  }
}

/** The same rules as the route that creates a node, the money guard on names included. */
function checkNames(
  code: string,
  cell: (name: string) => string,
  nodeType: 'package' | 'activity',
  fault: Fault,
): void {
  const parsed = createNodeInputSchema.safeParse({
    parentId: null,
    nodeType,
    code,
    nameEn: cell('name_en'),
    nameAr: cell('name_ar') === '' ? null : cell('name_ar'),
  });
  for (const column of ['name_en', 'name_ar']) {
    if (!NAME.safeParse(cell(column).slice(0, 200)).success) fault(column, 'NAME_INVALID');
  }
  if (parsed.success) return;
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (field === 'code') fault('wbs_code', 'CODE_INVALID');
    else fault(field === 'nameAr' ? 'name_ar' : 'name_en', 'NAME_INVALID');
  }
}

function readLeaf(
  cell: (name: string) => string,
  existing: ExistingNode | null,
  context: ProgrammeContext,
  fault: Fault,
): PlannedLeaf {
  const plannedStart = date(cell('planned_start'), 'planned_start', fault);
  const plannedFinish = date(cell('planned_finish'), 'planned_finish', fault);
  if (plannedStart !== '' && plannedFinish !== '' && plannedFinish < plannedStart) {
    fault('planned_finish', 'DATE_ORDER');
  }
  const method = readMethod(cell, existing, fault);
  const uom = cell('uom') === '' ? null : cell('uom');
  const total = decimal(cell('total_quantity'), 3, fault, 'total_quantity');
  if (QUANTITY_METHODS.has(method)) {
    if (uom === null) fault('uom', 'REQUIRED');
    if (total === null) fault('total_quantity', 'REQUIRED');
    else if (total === 0) fault('total_quantity', 'NUMBER_INVALID');
  }
  if (uom !== null && !UOM.test(uom)) fault('uom', 'NUMBER_INVALID');
  // A claim counts in the leaf's unit, so the unit of a leaf with progress stays.
  if (existing?.hasEntries === true && method === existing.method && uom !== existing.uom) {
    fault('uom', 'METHOD_FIXED');
  }
  const trade = cell('trade').toLowerCase();
  if (trade !== '' && !TRADE.test(trade)) fault('trade', 'TRADE_INVALID');
  return {
    plannedStart,
    plannedFinish,
    method,
    uom,
    totalQuantityMilli: total,
    responsibleOrgId: responsible(cell('responsible_org'), existing, context, fault),
    discipline: trade === '' ? null : trade,
    totalFloatDays: floatDays(cell('total_float_days'), fault),
  };
}

function readMethod(
  cell: (name: string) => string,
  existing: ExistingNode | null,
  fault: Fault,
): ProgressMethod {
  const written = cell('method').toLowerCase();
  const kept = existing?.method ?? 'manual_percent';
  if (written === '') return kept;
  const method = METHODS.find((known) => known === written);
  if (method === undefined) {
    fault('method', 'METHOD_INVALID');
    return kept;
  }
  if (existing?.hasEntries === true && method !== kept) fault('method', 'METHOD_FIXED');
  // The file cannot list the steps of a stepped leaf, so they must exist already.
  if (method === 'milestone_steps' && existing?.hasSteps !== true) {
    fault('method', 'METHOD_NEEDS_STEPS');
  }
  return method;
}

export function date(value: string, column: string, fault: Fault): string {
  if (value === '') {
    fault(column, 'REQUIRED');
    return '';
  }
  const time = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN;
  // A day past the end of its month parses as one of the next: it is written back differently.
  const real = !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
  if (!real || value < FIRST_DATE || value > LAST_DATE) {
    fault(column, 'DATE_INVALID');
    return '';
  }
  return value;
}

/** A non-negative decimal of at most `places`, as a whole number of the last place. */
export function decimal(
  value: string,
  places: number,
  fault: Fault,
  column: string,
): number | null {
  if (value === '') return null;
  const match = /^(\d{1,12})(?:\.(\d+))?$/.exec(value);
  const fraction = match?.[2] ?? '';
  if (match === null || fraction.length > places) {
    fault(column, 'NUMBER_INVALID');
    return null;
  }
  const scaled = Number(`${match[1] ?? ''}${fraction.padEnd(places, '0')}`);
  if (!Number.isSafeInteger(scaled)) {
    fault(column, 'NUMBER_INVALID');
    return null;
  }
  return scaled;
}

function floatDays(value: string, fault: Fault): number | null {
  if (value === '') return null;
  if (!/^-?\d{1,5}$/.test(value)) {
    fault('total_float_days', 'NUMBER_INVALID');
    return null;
  }
  return Number(value);
}

/**
 * A leaf with progress keeps its company: its claims belong to it, and a draft must not hand them
 * to another before anyone has approved anything.
 */
function responsible(
  name: string,
  existing: ExistingNode | null,
  context: ProgrammeContext,
  fault: Fault,
): string {
  const id = organisation(name, context, fault);
  const kept = existing?.hasEntries === true ? existing.responsibleOrgId : null;
  if (id !== '' && kept !== null && id !== kept) fault('responsible_org', 'RESPONSIBLE_FIXED');
  return id;
}

function organisation(name: string, context: ProgrammeContext, fault: Fault): string {
  if (name === '') {
    fault('responsible_org', 'REQUIRED');
    return '';
  }
  const wanted = name.toLocaleLowerCase('en');
  const [first, second] = context.organisations.filter(
    (company) => company.name.toLocaleLowerCase('en') === wanted,
  );
  if (first === undefined) fault('responsible_org', 'ORG_UNKNOWN');
  else if (second !== undefined) fault('responsible_org', 'ORG_AMBIGUOUS');
  return first?.id ?? '';
}

function weightWarnings(nodes: readonly PlannedNode[]): ImportIssue[] {
  const groups = groupBy(nodes, (node) => node.parentKey ?? '');
  return [...groups.values()]
    .filter((group) => group.every((node) => node.weightBp !== null))
    .filter((group) => group.reduce((sum, node) => sum + (node.weightBp ?? 0), 0) !== 10_000)
    .map(([first]) => ({ line: first?.line ?? 0, column: 'weight_pct', code: 'WEIGHT_SUM' }))
    .slice(0, MAX_IMPORT_ISSUES) as ImportIssue[];
}

export interface WeightedPlace {
  readonly key: string;
  readonly parentKey: string | null;
}

/**
 * The weights of a draft set over a whole tree (design §2.2), group by group: the declared ones
 * when every node of the group has one, else the split of the man-hours under each when every node
 * has some, else equal shares.
 */
export function weightsFor(
  tree: readonly WeightedPlace[],
  declared: ReadonlyMap<string, number>,
  effortByLeaf: ReadonlyMap<string, number>,
): { weights: Map<string, number>; basis: 'manual_declared' | 'effort' | 'equal' } {
  const children = groupBy(
    tree.filter((node) => node.parentKey !== null),
    (node) => node.parentKey ?? '',
  );
  const effort = new Map<string, number>();
  const effortUnder = (key: string): number => {
    const known = effort.get(key);
    if (known !== undefined) return known;
    const kids = children.get(key);
    const total =
      kids === undefined
        ? (effortByLeaf.get(key) ?? 0)
        : kids.reduce((sum, kid) => sum + effortUnder(kid.key), 0);
    effort.set(key, total);
    return total;
  };
  const weights = new Map<string, number>();
  let usedDeclared = false;
  let usedEffort = false;
  for (const group of children.values()) {
    const keys = group.map((node) => node.key);
    let shares: number[];
    if (keys.every((key) => declared.has(key))) {
      shares = keys.map((key) => declared.get(key) ?? 0);
      usedDeclared = true;
    } else if (keys.every((key) => effortUnder(key) > 0)) {
      shares = atLeastOne(distributeLargestRemainder(keys.map(effortUnder)));
      usedEffort = true;
    } else {
      shares = equalWeightsBp(keys.length);
    }
    keys.forEach((key, index) => weights.set(key, shares[index] ?? 0));
  }
  return { weights, basis: usedDeclared ? 'manual_declared' : usedEffort ? 'effort' : 'equal' };
}

/** A sliver of the hours still counts: the basis points it needs come off the largest share. */
function atLeastOne(shares: readonly number[]): number[] {
  const raised = shares.map((share) => Math.max(share, 1));
  let excess = raised.reduce((sum, share) => sum + share, 0) - 10_000;
  while (excess > 0) {
    const largest = raised.indexOf(Math.max(...raised));
    raised[largest] = (raised[largest] ?? 0) - 1;
    excess -= 1;
  }
  return raised;
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group === undefined) groups.set(key(item), [item]);
    else group.push(item);
  }
  return groups;
}
