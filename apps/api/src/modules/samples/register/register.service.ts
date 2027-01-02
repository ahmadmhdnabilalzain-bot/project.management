import {
  type ApprovedSample,
  type ApprovedSampleChoices,
  APPROVED_SAMPLE_PAGE_SIZE,
  type ApprovedSampleAreasRequest,
  type ApprovedSampleDetail,
  type ApprovedSamplePage,
  type ApprovedSampleQuery,
  type WithdrawApprovedSampleRequest,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { SubmittalCaller, SubmittalRepository } from '../../document-control/index.js';
import { recordOnlyAmong } from '../record-only.js';
import { badSampleReference } from '../sample.errors.js';
import { isGone } from './custody/custody.rules.js';
import type { EntryAttributes, RegisterAccess } from './register.access.js';
import { readChoices } from './register.choices.js';
import {
  approvedSampleNotAllowed,
  approvedSampleNotCurrent,
  approvedSampleNotFound,
} from './register.errors.js';
import {
  type Area,
  attributesOf,
  type EntryRow,
  type RegisterRepository,
} from './register.repository.js';

export interface RegisterRequest {
  readonly caller: SubmittalCaller;
  readonly projectId: string;
  readonly access: RegisterAccess;
}

export interface RegisterServiceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly register: RegisterRepository;
  readonly submittals: Pick<SubmittalRepository, 'locationPath'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

interface Target {
  readonly id: string;
  readonly version: number;
}

interface Loaded {
  readonly summary: ApprovedSample;
  readonly versions: ApprovedSampleDetail['versions'];
  readonly attributes: EntryAttributes;
}

function custodyOf(
  entry: EntryRow,
  companies: ReadonlyMap<string, ApprovedSample['responsibleOrganisation']>,
): ApprovedSample['custody'] {
  const { custodyState, custodyPlaceText, custodyHolderOrgId, custodyRecordedAt } = entry;
  if (custodyState === null || custodyRecordedAt === null) return null;
  const holder = custodyHolderOrgId === null ? undefined : companies.get(custodyHolderOrgId);
  if (!holder) throw new Error(`The custody of ${entry.id} names no company.`);
  return {
    state: custodyState,
    placeText: custodyPlaceText,
    holder,
    recordedAt: custodyRecordedAt.toISOString(),
  };
}

export class RegisterService {
  constructor(private readonly dependencies: RegisterServiceDependencies) {}

  list(request: RegisterRequest, query: ApprovedSampleQuery): Promise<ApprovedSamplePage> {
    return this.inScope(request, async (tx) => {
      const placePath =
        query.locationNodeId === undefined
          ? null
          : await this.placePath(tx, request.projectId, query.locationNodeId);
      const rows = await this.dependencies.register.page(tx, query, placePath);
      const shown = rows.slice(0, APPROVED_SAMPLE_PAGE_SIZE);
      const loaded = await this.load(tx, shown);
      const last = shown.at(-1);
      return {
        data: loaded.map(({ summary }) => summary),
        next: rows.length > shown.length && last ? last.ref : null,
      };
    });
  }

  get(request: RegisterRequest, id: string): Promise<ApprovedSampleDetail> {
    return this.inScope(request, (tx) => this.detail(tx, request, id));
  }

  withdraw(
    request: RegisterRequest,
    target: Target,
    { reason }: WithdrawApprovedSampleRequest,
  ): Promise<ApprovedSampleDetail> {
    return this.change(request, target, 'approved_sample:withdraw', async (tx, entry, at) => {
      await this.dependencies.register.change(
        tx,
        entry.id,
        {
          status: 'withdrawn',
          withdrawnReason: reason,
          withdrawnAt: at,
          withdrawnBy: request.caller.userId,
        },
        at,
      );
      return { action: 'approved_sample.withdrawn', after: { reason } };
    });
  }

  saveAreas(
    request: RegisterRequest,
    target: Target,
    areas: ApprovedSampleAreasRequest,
  ): Promise<ApprovedSampleDetail> {
    const permission = 'approved_sample:edit';
    return this.change(request, target, permission, async (tx, entry, at, attributes) => {
      const { register, submittals } = this.dependencies;
      const locationPaths: string[] = [];
      for (const nodeId of areas.locationNodeIds) {
        const path = await submittals.locationPath(tx, request.projectId, nodeId);
        if (path === null) throw badSampleReference('locationNodeIds', 'location');
        locationPaths.push(path);
      }
      // Where it will apply must be within reach too, not only where it applies now.
      if (!request.access.may(permission, { ...attributes, locationPaths })) {
        throw approvedSampleNotAllowed();
      }
      await register.replaceAreas(tx, entry, areas.locationNodeIds);
      await register.change(tx, entry.id, { appliesProjectWide: areas.appliesProjectWide }, at);
      return { action: 'approved_sample.areas_changed', after: areas };
    });
  }

  private async placePath(
    tx: TenantTransaction,
    projectId: string,
    nodeId: string,
  ): Promise<string> {
    const path = await this.dependencies.submittals.locationPath(tx, projectId, nodeId);
    if (path === null) throw badSampleReference('locationNodeId', 'location');
    return path;
  }

  choices(request: RegisterRequest): Promise<ApprovedSampleChoices> {
    return this.inScope(request, (tx) => readChoices(tx, request.projectId));
  }

  /** One change of a current entry: locked, permitted, at the version read, and audited. */
  private change(
    request: RegisterRequest,
    target: Target,
    permission: 'approved_sample:edit' | 'approved_sample:withdraw',
    write: (
      tx: TenantTransaction,
      entry: EntryRow,
      at: Date,
      attributes: EntryAttributes,
    ) => Promise<{ readonly action: string; readonly after: unknown }>,
  ): Promise<ApprovedSampleDetail> {
    return this.inScope(request, async (tx) => {
      const { register, audit, clock, logger } = this.dependencies;
      const entry = await register.lock(tx, target.id);
      if (entry === null) throw approvedSampleNotFound();
      const [loaded] = await this.load(tx, [entry]);
      if (!loaded || !request.access.may(permission, loaded.attributes)) {
        throw approvedSampleNotAllowed();
      }
      if (entry.rowVersion !== target.version) {
        throw new StaleVersionError(target.version, entry.rowVersion);
      }
      if (entry.status !== 'current') throw approvedSampleNotCurrent();
      const { action, after } = await write(tx, entry, clock.now(), loaded.attributes);
      await audit.record(tx, {
        actorType: 'user',
        actorId: request.caller.userId,
        action,
        recordType: 'approved_sample',
        recordId: entry.id,
        after,
      });
      logger.info({ projectId: request.projectId, approvedSampleId: entry.id }, action);
      return this.detail(tx, request, entry.id);
    });
  }

  private async detail(
    tx: TenantTransaction,
    { access }: RegisterRequest,
    id: string,
  ): Promise<ApprovedSampleDetail> {
    const entry = await this.dependencies.register.find(tx, id);
    if (entry === null) throw approvedSampleNotFound();
    const [loaded] = await this.load(tx, [entry]);
    if (!loaded) throw approvedSampleNotFound();
    const { summary, versions, attributes } = loaded;
    const actions = (['edit', 'withdraw'] as const).filter(
      (action) => entry.status === 'current' && access.may(`approved_sample:${action}`, attributes),
    );
    // The physical sample outlives the approval's standing, but not its own end.
    const custody =
      !isGone(entry) && access.mayRecordCustody(attributes) ? (['custody'] as const) : [];
    // A link that would end in "not found" is not offered: the review is private to its parties.
    const review = await this.dependencies.register.approvedRevision(tx, entry.submittalId);
    return {
      ...summary,
      versions,
      actions: [...actions, ...custody],
      canOpenSubmittal: review !== null,
    };
  }

  /** Entries with their versions, places and names, in the order given. */
  private async load(tx: TenantTransaction, entries: readonly EntryRow[]): Promise<Loaded[]> {
    const { register } = this.dependencies;
    const ids = entries.map((entry) => entry.id);
    const versions = await register.versions(tx, ids);
    const areas = await register.areas(tx, ids);
    const companies = await register.companies(
      tx,
      entries.flatMap((entry) =>
        [entry.responsibleOrgId, entry.custodyHolderOrgId].filter((id) => id !== null),
      ),
    );
    const [first] = entries;
    const recordOnly = first
      ? await recordOnlyAmong(
          tx,
          first.projectId,
          entries.map((entry) => entry.responsibleOrgId),
        )
      : new Set<string>();
    const refs = await register.refs(
      tx,
      entries.flatMap((entry) =>
        [entry.replacesSampleId, entry.supersededBySampleId].filter((id) => id !== null),
      ),
    );
    const linked = (id: string | null) => {
      const ref = id === null ? undefined : refs.get(id);
      return id === null || ref === undefined ? null : { id, ref };
    };
    return entries.map((entry) => {
      const found = versions.get(entry.id) ?? [];
      const [current] = found;
      const company = companies.get(entry.responsibleOrgId);
      if (!current || !company) {
        throw new Error(`The register entry ${entry.id} has no version or company.`);
      }
      const places: Area[] = areas.get(entry.id) ?? [];
      const shown = found.map(({ approvedByOrgId: _, ...version }) => version);
      const { approvedByOrgId: _approver, ...latest } = current;
      return {
        summary: {
          id: entry.id,
          submittalId: entry.submittalId,
          ref: entry.ref,
          status: entry.status,
          rowVersion: entry.rowVersion,
          categoryCode: entry.categoryCode,
          systemCode: entry.systemCode,
          disciplineCode: entry.disciplineCode,
          responsibleOrganisation: company,
          appliesProjectWide: entry.appliesProjectWide,
          locations: places.map(({ path: _, ...place }) => place),
          replaces: linked(entry.replacesSampleId),
          supersededBy: linked(entry.supersededBySampleId),
          withdrawnReason: entry.withdrawnReason,
          endedByRejection: entry.endedByRevisionId !== null,
          withdrawnAt: entry.withdrawnAt?.toISOString() ?? null,
          custody: custodyOf(entry, companies),
          current: latest,
        },
        versions: shown,
        attributes: attributesOf(entry, places, current.approvedByOrgId, recordOnly),
      };
    });
  }

  private inScope<T>(
    { caller, projectId }: RegisterRequest,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.dependencies.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      work,
    );
  }
}
