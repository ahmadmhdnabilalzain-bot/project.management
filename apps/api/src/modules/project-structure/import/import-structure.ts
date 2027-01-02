/**
 * The work packages and the locations of one project, from a structure file (P-INSTALL). It adds
 * and renames, and never removes a node: records point at them. A second run with the same file
 * changes nothing. A node is known by the codes from the top of its tree, so a changed code or a
 * moved node is a new node, and the old one stays.
 *
 * The responsible company is kept where progress reads it: the measurement of each leaf, taken from
 * the row itself or the nearest package above it. Weights are not touched.
 */
import { createHash, randomUUID } from 'node:crypto';
import { isNestingAllowed, type StructureFaultCode, type TreeKind } from '@pm/contracts';
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { inSets } from '../in-sets.js';
import { type NodeNames, TreeRepository } from '../tree.repository.js';
import { type PlannedNode, TreeService } from '../tree.service.js';
import { type AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import {
  locationNodes,
  organisations,
  participants,
  progressEntry,
  wbsNodes,
  wbsProgressConfig,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type Fault, fault, type StructureFile, type StructureRow } from './structure-file.js';

const REFUSALS = {
  UNKNOWN_PROJECT: 'No project has this code.',
  NO_ADMINISTRATOR:
    "The host's administrator has not signed in yet. Accept the first invitation, then import.",
  FILE_FAULTS: 'The file has faults.',
} as const;

export class StructureRefused extends Error {
  constructor(
    readonly code: keyof typeof REFUSALS,
    readonly faults: readonly Fault[] = [],
  ) {
    super(REFUSALS[code]);
    this.name = 'StructureRefused';
  }
}

export interface StructureReport {
  /** False for a dry run: the counts say what a run would change. */
  readonly executed: boolean;
  readonly projectId: string;
  readonly added: number;
  readonly renamed: number;
  readonly companiesSet: number;
  /** Work packages and activities with nothing under them and no company: no progress on them. */
  readonly leavesWithoutCompany: number;
  /** Live nodes of the project that the file does not name. They stay. */
  readonly notInFile: number;
}

interface Existing {
  readonly id: string;
  readonly parentId: string | null;
  readonly nodeType: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly path: string;
  readonly rowVersion: number;
}

/** The report, and the rows behind it for the screen. The command prints the report alone. */
export interface ImportOutcome extends StructureReport {
  readonly entries: readonly Entry[];
  readonly exampleRows: number;
}

/** What the file is checked against and applied to. */
export interface Project {
  readonly tenantId: string;
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly actorUserId: string;
}

const TABLES = { wbs: wbsNodes, location: locationNodes } as const;
const QUIET = { info: () => undefined };

/** Nodes of one tree by their key: for the WBS, the path below the project's root. */
async function nodesByKey(
  tx: TenantTransaction,
  projectId: string,
  kind: TreeKind,
): Promise<{ root: Existing | null; byKey: Map<string, Existing> }> {
  const table = TABLES[kind];
  const rows: Existing[] = await tx
    .select({
      id: table.id,
      parentId: table.parentId,
      nodeType: table.nodeType,
      nameEn: table.nameEn,
      nameAr: table.nameAr,
      path: table.path,
      rowVersion: table.rowVersion,
    })
    .from(table)
    .where(and(eq(table.projectId, projectId), isNull(table.deletedAt)));
  const root = kind === 'wbs' ? (rows.find((row) => row.parentId === null) ?? null) : null;
  const below = root === null ? 1 : root.path.length + 1;
  const byKey = new Map(
    rows.filter((row) => row !== root).map((row) => [row.path.slice(below), row]),
  );
  return { root, byKey };
}

interface Company {
  readonly organisationId: string;
  readonly isContractor: boolean;
}

/** The companies on the project, by their name as written, without regard to case. */
async function companiesOf(
  tx: TenantTransaction,
  projectId: string,
): Promise<Map<string, Company[]>> {
  const rows = await tx
    .selectDistinct({
      organisationId: organisations.id,
      name: organisations.legalNameEn,
      partyClass: participants.partyClass,
    })
    .from(participants)
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(
      and(
        eq(participants.projectId, projectId),
        ne(participants.status, 'removed'),
        isNull(participants.deletedAt),
      ),
    );
  const byName = new Map<string, Company[]>();
  for (const { name, organisationId, partyClass } of rows) {
    const key = name.trim().toLowerCase();
    const company = { organisationId, isContractor: partyClass === 'contractor' };
    byName.set(key, [...(byName.get(key) ?? []), company]);
  }
  return byName;
}

interface Plan {
  readonly rows: readonly StructureRow[];
  readonly trees: Readonly<Record<TreeKind, Awaited<ReturnType<typeof nodesByKey>>>>;
  /** Leaf key of the WBS to the company that answers for it. */
  readonly responsible: ReadonlyMap<string, { organisationId: string; line: number }>;
  /** Stored measurements by node id. */
  readonly configs: ReadonlyMap<string, string | null>;
  readonly measured: ReadonlySet<string>;
  readonly leaves: readonly string[];
}

/** Every fault that needs the project to be seen; the file's own faults are already listed. */
async function check(
  tx: TenantTransaction,
  project: Project,
  rows: readonly StructureRow[],
): Promise<{ plan: Plan; faults: Fault[] }> {
  // A claim locks its package until it commits. Holding the same locks, what is read here as
  // having no progress stays so until the import commits.
  await tx
    .select({ id: wbsNodes.id })
    .from(wbsNodes)
    .where(and(eq(wbsNodes.projectId, project.id), isNull(wbsNodes.deletedAt)))
    .orderBy(asc(wbsNodes.id))
    .for('update');
  const trees = {
    wbs: await nodesByKey(tx, project.id, 'wbs'),
    location: await nodesByKey(tx, project.id, 'location'),
  };
  const inFile = new Map(rows.map((row) => [`${row.kind}:${row.key}`, row]));
  const typeOf = (kind: TreeKind, key: string): string | undefined =>
    inFile.get(`${kind}:${key}`)?.nodeType ?? trees[kind].byKey.get(key)?.nodeType;
  const faults: Fault[] = [];
  const report = (
    line: number,
    code: StructureFaultCode,
    column: Fault['column'],
    message: string,
    params?: Readonly<Record<string, string>>,
  ) => faults.push({ line, ...fault(code, column, message, params) });

  const companies = await companiesOf(tx, project.id);
  const named = new Map<string, { organisationId: string; line: number }>();
  for (const row of rows) {
    const existing = trees[row.kind].byKey.get(row.key);
    if (existing !== undefined && existing.nodeType !== row.nodeType) {
      report(
        row.line,
        'TYPE_CHANGE',
        'node_type',
        `This node is a ${existing.nodeType}; a node does not change its type.`,
        { type: existing.nodeType },
      );
    }
    const parentType =
      row.parentKey === ''
        ? row.kind === 'wbs'
          ? 'project'
          : null
        : typeOf(row.kind, row.parentKey);
    if (parentType === undefined) {
      report(
        row.line,
        'UNKNOWN_PARENT',
        'parent_code',
        `No node ${row.parentKey} in the file or in the project.`,
        { node: row.parentKey },
      );
    } else if (!isNestingAllowed(row.kind, parentType, row.nodeType)) {
      report(
        row.line,
        'BAD_NESTING',
        'parent_code',
        `A ${row.nodeType} cannot sit under ${parentType ?? 'nothing'}.`,
      );
    }
    if (row.responsibleOrg === null) continue;
    const found = companies.get(row.responsibleOrg.toLowerCase()) ?? [];
    const ids = new Set(found.map((company) => company.organisationId));
    const [company] = found;
    if (company === undefined) {
      report(
        row.line,
        'UNKNOWN_COMPANY',
        'responsible_org',
        'responsible_org: no company of this name is on the project.',
      );
    } else if (ids.size > 1) {
      report(
        row.line,
        'AMBIGUOUS_COMPANY',
        'responsible_org',
        'responsible_org: more than one company on the project has this name.',
      );
    } else if (!found.some((one) => one.isContractor)) {
      report(
        row.line,
        'NOT_CONTRACTOR',
        'responsible_org',
        'responsible_org: only a contractor carries out work packages.',
      );
    } else {
      named.set(row.key, { organisationId: company.organisationId, line: row.line });
    }
  }

  const configs = new Map(
    (
      await tx
        .select({
          id: wbsProgressConfig.wbsNodeId,
          responsibleOrgId: wbsProgressConfig.responsibleOrgId,
        })
        .from(wbsProgressConfig)
        .where(eq(wbsProgressConfig.projectId, project.id))
    ).map((row) => [row.id, row.responsibleOrgId]),
  );
  const measured = new Set(
    (
      await tx
        .selectDistinct({ id: progressEntry.wbsNodeId })
        .from(progressEntry)
        .where(eq(progressEntry.projectId, project.id))
    ).map((row) => row.id),
  );

  const keys = new Set([
    ...trees.wbs.byKey.keys(),
    ...rows.filter((row) => row.kind === 'wbs').map((row) => row.key),
  ]);
  const parents = new Set([...keys].map((key) => key.slice(0, Math.max(key.lastIndexOf('/'), 0))));
  const leaves = [...keys].filter((key) => !parents.has(key));
  const responsible = new Map<string, { organisationId: string; line: number }>();
  for (const leaf of leaves) {
    for (let key = leaf; key !== ''; key = key.slice(0, Math.max(key.lastIndexOf('/'), 0))) {
      const answer = named.get(key);
      if (answer === undefined) continue;
      responsible.set(leaf, answer);
      break;
    }
  }

  // What has progress on it keeps its company, and nothing is put under it.
  for (const [key, { organisationId, line }] of responsible) {
    const id = trees.wbs.byKey.get(key)?.id;
    if (id !== undefined && measured.has(id) && configs.get(id) !== organisationId) {
      report(
        line,
        'MEASURED_COMPANY',
        'responsible_org',
        `Progress is recorded on ${key}; its company is not changed by an import.`,
        { node: key },
      );
    }
  }
  for (const row of rows.filter((one) => one.kind === 'wbs')) {
    const parent = trees.wbs.byKey.get(row.parentKey);
    if (parent !== undefined && measured.has(parent.id) && !trees.wbs.byKey.has(row.key)) {
      report(
        row.line,
        'MEASURED_PARENT',
        'parent_code',
        `Progress is recorded on ${row.parentKey}; nothing is added under it.`,
        { node: row.parentKey },
      );
    }
  }
  return { plan: { rows, trees, responsible, configs, measured, leaves }, faults };
}

interface Change {
  action: string;
  recordType: string;
  recordId: string;
  after: object;
}

/** One node as it will be stored: what the person checks before an import that removes nothing. */
export interface Entry {
  readonly row: number;
  readonly kind: TreeKind;
  /** The codes from the top of the tree, as stored. */
  readonly code: string;
  readonly nameEn: string;
  /** Null for a row that changes nothing. */
  readonly change: 'added' | 'renamed' | 'company' | null;
}

/** How many rows that change nothing are shown beside every change. */
const UNCHANGED_SHOWN = 20;

/** In sets, never a query per row: a file holds 5,000 rows and the screen waits for the answer. */
async function apply(tx: TenantTransaction, project: Project, plan: Plan) {
  const context = { tenantId: project.tenantId, actorUserId: project.actorUserId };
  const changes: Change[] = [];
  const counts = { added: 0, renamed: 0, companiesSet: 0 };
  const ids = new Map<string, string>();
  const entries = new Map<string, Entry>();
  const unchanged: Entry[] = [];
  const depthOf = (row: StructureRow) => row.key.split('/').length;

  for (const kind of ['location', 'wbs'] as const) {
    const service = new TreeService(
      kind,
      { withTenant: (_tenant, work) => work(tx) },
      new TreeRepository(kind),
      QUIET,
    );
    const recordType = `${kind}_node`;
    for (const [key, node] of plan.trees[kind].byKey) ids.set(`${kind}:${key}`, node.id);
    let root = plan.trees[kind].root?.id ?? null;
    const rows = plan.rows
      .filter((row) => row.kind === kind)
      .toSorted((a, b) => depthOf(a) - depthOf(b) || a.line - b.line);
    const creates: PlannedNode[] = [];
    const renames: NodeNames[] = [];
    if (kind === 'wbs' && root === null && rows.length > 0) {
      root = randomUUID();
      creates.push({
        id: root,
        code: project.code,
        parentId: null,
        nodeType: 'project',
        nameEn: project.name,
        nameAr: null,
        sortOrder: 0,
        costCodeId: null,
      });
    }
    const added: StructureRow[] = [];
    for (const row of rows) {
      const identity = `${kind}:${row.key}`;
      const entry = { row: row.line, kind, code: row.key, nameEn: row.nameEn };
      const existing = plan.trees[kind].byKey.get(row.key);
      if (existing === undefined) {
        const id = randomUUID();
        creates.push({
          id,
          code: row.code,
          parentId: row.parentKey === '' ? root : (ids.get(`${kind}:${row.parentKey}`) ?? null),
          nodeType: row.nodeType,
          nameEn: row.nameEn,
          nameAr: row.nameAr,
          sortOrder: row.line,
          costCodeId: null,
        });
        ids.set(identity, id);
        added.push(row);
        entries.set(identity, { ...entry, change: 'added' });
        continue;
      }
      // An empty Arabic name in the file is no name given, not an order to remove one.
      const nameAr = row.nameAr ?? existing.nameAr;
      if (row.nameEn === existing.nameEn && nameAr === existing.nameAr) {
        unchanged.push({ ...entry, change: null });
        continue;
      }
      renames.push({
        id: existing.id,
        nameEn: row.nameEn,
        nameAr,
        expectedRowVersion: existing.rowVersion,
      });
      entries.set(identity, { ...entry, change: 'renamed' });
      changes.push({
        action: `${recordType}.renamed`,
        recordType,
        recordId: existing.id,
        after: { projectId: project.id, nameEn: row.nameEn, nameAr },
      });
    }

    const made = await service.createManyIn(tx, context, project.id, creates);
    await service.renameManyIn(tx, context, project.id, renames);
    const paths = new Map(made.map((node) => [node.id, node.path]));
    for (const row of added) {
      const id = ids.get(`${kind}:${row.key}`) ?? '';
      changes.push({
        action: `${recordType}.created`,
        recordType,
        recordId: id,
        after: {
          projectId: project.id,
          path: paths.get(id),
          nameEn: row.nameEn,
          nameAr: row.nameAr,
        },
      });
    }
    counts.added += added.length;
    counts.renamed += renames.length;
  }

  const companies: { node: string; organisation: string | null }[] = [];
  // A node that now has something under it is no longer measured by itself. None has progress.
  const leaves = new Set(plan.leaves);
  for (const [key, node] of plan.trees.wbs.byKey) {
    if (leaves.has(key) || !plan.configs.has(node.id) || plan.measured.has(node.id)) continue;
    companies.push({ node: node.id, organisation: null });
    changes.push({
      action: 'work_package.company_removed',
      recordType: 'wbs_node',
      recordId: node.id,
      after: { projectId: project.id },
    });
  }
  for (const [key, { organisationId, line }] of plan.responsible) {
    const nodeId = ids.get(`wbs:${key}`);
    if (nodeId === undefined || plan.configs.get(nodeId) === organisationId) continue;
    companies.push({ node: nodeId, organisation: organisationId });
    counts.companiesSet += 1;
    changes.push({
      action: 'work_package.company_set',
      recordType: 'wbs_node',
      recordId: nodeId,
      after: { projectId: project.id, organisationId },
    });
    // A work package the file does not name can still be given a company, from one above it.
    if (!entries.has(`wbs:${key}`)) {
      const nameEn = plan.trees.wbs.byKey.get(key)?.nameEn;
      const own = unchanged.findIndex((one) => one.kind === 'wbs' && one.code === key);
      const [row] = own === -1 ? [] : unchanged.splice(own, 1);
      entries.set(`wbs:${key}`, {
        row: row?.row ?? line,
        kind: 'wbs',
        code: key,
        nameEn: row?.nameEn ?? nameEn ?? key,
        change: 'company',
      });
    }
  }
  // The table takes no write from the runtime role: the function checks and makes each change.
  for (const set of inSets(companies)) {
    await tx.execute(
      sql`select installation_set_work_package_company(c.node, c.organisation, ${project.actorUserId})
          from jsonb_to_recordset(${JSON.stringify(set)}::jsonb)
            as c(node uuid, organisation uuid)`,
    );
  }
  const shown = [...entries.values(), ...unchanged.slice(0, UNCHANGED_SHOWN)].toSorted(
    (a, b) => a.row - b.row,
  );
  return { changes, counts, entries: shown };
}

/** Carries the result of a dry run out of the transaction it rolls back. */
class DryRun extends Error {
  constructor(readonly report: ImportOutcome) {
    super('Dry run: rolled back.');
    this.name = 'DryRun';
  }
}

export interface ImportOptions {
  readonly execute: boolean;
  readonly sha256: string;
  readonly audit: AuditWriter;
  readonly isCommand?: boolean;
}

/**
 * The import inside the caller's transaction, scoped to the project and to no company. Refuses a
 * faulty file before anything is written; without `execute` the caller must roll back.
 */
export async function importInto(
  tx: TenantTransaction,
  project: Project,
  read: StructureFile,
  { execute, sha256, audit, isCommand = false }: ImportOptions,
): Promise<ImportOutcome> {
  // The command acts for an administrator; on the screen the administrator acts.
  const actor = isCommand
    ? ({ actorType: 'system', actingForId: project.actorUserId } as const)
    : ({ actorType: 'user', actorId: project.actorUserId } as const);
  const { rows, faults } = read;
  // Two imports of one project take turns.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`pm.install.structure:${project.id}`}, 0))`,
  );
  const { plan, faults: against } = await check(tx, project, rows);
  const all = [...faults, ...against].toSorted((a, b) => a.line - b.line);
  if (all.length > 0) throw new StructureRefused('FILE_FAULTS', all);
  const { changes, counts, entries } = await apply(tx, project, plan);
  const events = changes.map((change) => ({ ...actor, ...change, after: { ...change.after } }));
  if (events.length > 0) {
    events.push({
      ...actor,
      action: 'project.structure_imported',
      recordType: 'project',
      recordId: project.id,
      after: { ...counts, fileSha256: sha256 },
    });
    await audit.recordMany(tx, events);
  }
  const inFile = new Set(rows.map((row) => `${row.kind}:${row.key}`));
  return {
    executed: execute,
    projectId: project.id,
    entries,
    exampleRows: read.exampleRows,
    ...counts,
    leavesWithoutCompany: plan.leaves.filter((key) => {
      const id = plan.trees.wbs.byKey.get(key)?.id;
      return !plan.responsible.has(key) && (id === undefined || !plan.configs.get(id));
    }).length,
    notInFile: (['wbs', 'location'] as const).reduce(
      (count, kind) =>
        count +
        [...plan.trees[kind].byKey.keys()].filter((key) => !inFile.has(`${kind}:${key}`)).length,
      0,
    ),
  };
}

/** The same without writing: what a run would change, or why it is refused. */
export async function previewStructure(
  app: Database,
  project: Project,
  read: StructureFile,
  options: Omit<ImportOptions, 'execute'>,
): Promise<ImportOutcome> {
  try {
    return await app.withScope(
      { tenantId: project.tenantId, projectId: project.id },
      async (tx) => {
        const report = await importInto(tx, project, read, { ...options, execute: false });
        throw new DryRun(report);
      },
    );
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
    return error.report;
  }
}

export const sha256Of = (content: string | Uint8Array): string =>
  createHash('sha256').update(content).digest('hex');
