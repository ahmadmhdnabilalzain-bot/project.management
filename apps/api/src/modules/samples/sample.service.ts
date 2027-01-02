import type {
  CreateMaterialSampleRequest,
  MaterialSample,
  MaterialSampleChoices,
  MaterialSampleFields,
  SampleLogEntryRequest,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import {
  SAMPLE_KIND,
  type Submittal,
  type SubmittalAccess,
  type SubmittalCaller,
  type SubmittalDraftService,
  type SubmittalRepository,
} from '../document-control/index.js';
import { approvedSampleNotCurrent } from './register/register.errors.js';
import {
  hasTaken,
  lineOfDraft,
  lineOfEntry,
  type ReplacementReader,
} from './register/replacement.js';
import {
  badSampleReference,
  sampleClosed,
  sampleDetailsMissing,
  sampleLogFull,
  sampleNotAllowed,
  sampleNotFound,
} from './sample.errors.js';
import type { PartKey, SampleRepository } from './sample.repository.js';
import { MAX_SAMPLE_LOG_ENTRIES } from '@pm/contracts';
import { mayTakeThePlaceOf } from './domain/sample-rules.js';

/** The states in which the physical sample may still be handed in. */
const TAKES_LOG: ReadonlySet<Submittal['state']> = new Set(['draft', 'submitted', 'in_review']);

const SAMPLE_RECORD_TYPE = 'submittal';

function actionsOn(submittal: Submittal, access: SubmittalAccess): MaterialSample['actions'] {
  if (!access.mayEdit(submittal)) return [];
  const edit = submittal.state === 'draft' ? (['edit'] as const) : [];
  const log = TAKES_LOG.has(submittal.state) ? (['log'] as const) : [];
  return [...edit, ...log];
}

export interface SampleServiceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly drafts: Pick<SubmittalDraftService, 'createIn' | 'changeDraft' | 'viewIn'>;
  readonly submittals: Pick<SubmittalRepository, 'locationPath' | 'isWorkingParty' | 'find'>;
  readonly samples: SampleRepository;
  readonly register: ReplacementReader;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

export interface SampleRequest {
  readonly caller: SubmittalCaller;
  readonly projectId: string;
  readonly access: SubmittalAccess;
}

/** The material sample as a whole: its submittal's rules, then its own rows. */
export class SampleService {
  constructor(private readonly dependencies: SampleServiceDependencies) {}

  /** The draft submittal and its sample details, in the caller's transaction. */
  async createIn(
    tx: TenantTransaction,
    request: SampleRequest,
    body: CreateMaterialSampleRequest,
  ): Promise<MaterialSample> {
    const { caller, projectId, access } = request;
    const created = await this.dependencies.drafts.createIn(
      tx,
      caller,
      projectId,
      access,
      body.submittal,
    );
    await this.write(tx, request, created, body.sample, null);
    return this.bodyOf(tx, request, created);
  }

  get(request: SampleRequest, id: string): Promise<MaterialSample> {
    return this.inScope(request, async (tx) =>
      this.bodyOf(tx, request, await this.sample(tx, request, id)),
    );
  }

  /** What the form of a sample offers: the companies the caller enters for, and the places. */
  choices(request: SampleRequest): Promise<MaterialSampleChoices> {
    const { caller, projectId } = request;
    return this.inScope(request, (tx) =>
      this.dependencies.samples.choices(tx, projectId, caller.orgId),
    );
  }

  /** Replaces the sample details of the draft, and moves the submittal's version. */
  async save(
    request: SampleRequest,
    target: { readonly id: string; readonly version: number },
    fields: MaterialSampleFields,
  ): Promise<MaterialSample> {
    const { caller, projectId, access } = request;
    const changed = await this.dependencies.drafts.changeDraft(
      caller,
      projectId,
      access,
      target,
      async (tx, draft) => {
        if (draft.kind !== SAMPLE_KIND) throw sampleNotFound();
        const before = await this.dependencies.samples.find(tx, draft.revisionId);
        await this.write(tx, request, draft, fields, before);
      },
    );
    return this.inScope(request, (tx) => this.bodyOf(tx, request, changed));
  }

  /** May this caller add to the log? Asked before a stored answer is replayed to them. */
  async assertMayLog(
    tx: TenantTransaction,
    request: SampleRequest,
    id: string,
  ): Promise<Submittal> {
    const submittal = await this.sample(tx, request, id);
    if (!request.access.mayEdit(submittal)) throw sampleNotAllowed();
    return submittal;
  }

  async addLogEntryIn(
    tx: TenantTransaction,
    request: SampleRequest,
    id: string,
    entry: SampleLogEntryRequest,
  ): Promise<MaterialSample> {
    const { samples, audit, clock, logger } = this.dependencies;
    // Before the state and the count are read: a decision and a second entry wait.
    await samples.lockSubmittal(tx, id);
    const submittal = await this.assertMayLog(tx, request, id);
    if (!TAKES_LOG.has(submittal.state)) throw sampleClosed();
    if ((await samples.find(tx, submittal.revisionId)) === null) throw sampleDetailsMissing();
    if ((await samples.log(tx, submittal.revisionId)).length >= MAX_SAMPLE_LOG_ENTRIES) {
      throw sampleLogFull();
    }
    const entryId = randomUUID();
    await samples.addLogEntry(tx, {
      ...this.key(request, submittal),
      ...entry,
      id: entryId,
      createdAt: clock.now(),
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: request.caller.userId,
      action: 'material_sample.log',
      recordType: SAMPLE_RECORD_TYPE,
      recordId: id,
      after: { entryId, revisionNo: submittal.revisionNo, ...entry },
    });
    logger.info({ projectId: request.projectId, submittalId: id }, 'Sample log entry recorded');
    return this.bodyOf(tx, request, submittal);
  }

  private key(request: SampleRequest, submittal: Submittal): PartKey {
    return {
      tenantId: request.caller.tenantId,
      projectId: request.projectId,
      submittalRevisionId: submittal.revisionId,
      createdBy: request.caller.userId,
    };
  }

  private async sample(
    tx: TenantTransaction,
    { projectId, access }: SampleRequest,
    id: string,
  ): Promise<Submittal> {
    const submittal = await this.dependencies.drafts.viewIn(tx, projectId, access, id);
    if (submittal.kind !== SAMPLE_KIND) throw sampleNotFound();
    return submittal;
  }

  private async write(
    tx: TenantTransaction,
    request: SampleRequest,
    submittal: Submittal,
    fields: MaterialSampleFields,
    before: MaterialSample['sample'] | null,
  ): Promise<void> {
    await this.checkReferences(tx, request, submittal, fields);
    const { samples, audit, clock } = this.dependencies;
    await samples.save(tx, this.key(request, submittal), fields, clock.now());
    await audit.record(tx, {
      actorType: 'user',
      actorId: request.caller.userId,
      action: 'material_sample.save',
      recordType: SAMPLE_RECORD_TYPE,
      recordId: submittal.id,
      ...(before === null ? {} : { before }),
      after: fields,
    });
  }

  private async checkReferences(
    tx: TenantTransaction,
    { projectId, access }: SampleRequest,
    submittal: Submittal,
    fields: MaterialSampleFields,
  ): Promise<void> {
    const { submittals } = this.dependencies;
    if (!(await submittals.isWorkingParty(tx, projectId, fields.responsibleOrganisationId))) {
      throw badSampleReference('responsibleOrganisationId', 'responsible company');
    }
    for (const nodeId of new Set(fields.usageLocationNodeIds)) {
      if ((await submittals.locationPath(tx, projectId, nodeId)) === null) {
        throw badSampleReference('usageLocationNodeIds', 'location');
      }
    }
    await this.checkReplaced(tx, access, submittal, fields);
    if (fields.relatedMasSubmittalId === null) return;
    const related = await submittals.find(tx, projectId, fields.relatedMasSubmittalId);
    if (related?.kind !== 'mas' || !access.mayView(related)) {
      throw badSampleReference('relatedMasSubmittalId', 'material submittal');
    }
  }

  /** The approval this sample is to replace: one the caller can read, that stands, of its line. */
  private async checkReplaced(
    tx: TenantTransaction,
    access: SubmittalAccess,
    submittal: Submittal,
    fields: MaterialSampleFields,
  ): Promise<void> {
    const { replacesSubmittalId } = fields;
    if (replacesSubmittalId === null) return;
    const own = await this.dependencies.register.findBySubmittal(tx, submittal.id);
    if (await hasTaken(this.dependencies.register, tx, own, fields)) return;
    const replaced = await this.dependencies.submittals.find(
      tx,
      submittal.projectId,
      replacesSubmittalId,
    );
    const entry =
      replaced?.kind === SAMPLE_KIND && access.mayView(replaced)
        ? await this.dependencies.register.findBySubmittal(tx, replacesSubmittalId)
        : null;
    if (entry === null) throw badSampleReference('replacesSubmittalId', 'approved sample');
    if (entry.status !== 'current') throw approvedSampleNotCurrent();
    const { register } = this.dependencies;
    const replacedLine = await lineOfEntry(register, tx, entry);
    if (!mayTakeThePlaceOf(replacedLine, await lineOfDraft(register, tx, submittal, fields))) {
      throw badSampleReference('replacesSubmittalId', 'approved sample');
    }
  }

  private async bodyOf(
    tx: TenantTransaction,
    { access }: SampleRequest,
    submittal: Submittal,
  ): Promise<MaterialSample> {
    const { samples } = this.dependencies;
    const sample = await samples.find(tx, submittal.revisionId);
    if (sample === null) throw sampleNotFound();
    return {
      submittalId: submittal.id,
      revisionId: submittal.revisionId,
      revisionNo: submittal.revisionNo,
      rowVersion: submittal.rowVersion,
      sample,
      names: {
        ...(await samples.names(tx, sample)),
        replaces: await this.replacedRef(tx, sample.replacesSubmittalId),
      },
      actions: actionsOn(submittal, access),
      log: await samples.log(tx, submittal.revisionId),
    };
  }

  private async replacedRef(tx: TenantTransaction, id: string | null): Promise<string | null> {
    if (id === null) return null;
    return (await this.dependencies.register.findBySubmittal(tx, id))?.ref ?? null;
  }

  private inScope<T>(
    { caller, projectId }: SampleRequest,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.dependencies.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      work,
    );
  }
}
