import {
  type AcceptedEquals,
  type ImportRequirements,
  type IssueRequirement,
  requirementBodySchema,
  type RequirementDraft,
  type RequirementImport,
  type RequirementRevision,
  type RequirementSystems,
  type SaveRequirementDraft,
  requirementIssuedV1,
} from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches, parseIfMatch } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { readRequirementFiles } from './domain/requirement-files.js';
import { contentHash } from './domain/revision-content.js';
import {
  draftChanged,
  incompleteRequirement,
  refusedSystem,
  requirementNotFound,
  systemTaken,
  unknownSpecSection,
  unknownAcceptedEqual,
} from './requirement.errors.js';
import { toDraft, toRevision } from './requirement.mapper.js';
import * as repository from './requirement.repository.js';
import type { StoredDraft } from './requirement.repository.js';

export interface RequirementCaller {
  readonly caller: {
    readonly tenantId: string;
    readonly userId: string;
    readonly orgId: string;
  };
  readonly projectId: string;
}

export interface RequirementDependencies {
  readonly database: Database;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
}

const DRAFT_RECORD = 'requirement_draft';
const SYSTEM_RECORD = 'requirement_system';

const written = <T>(row: T | undefined): T => {
  if (row === undefined) throw new Error('The insert returned no row.');
  return row;
};

/** Refused when an issue would publish something nobody can comply with. */
function assertComplete({ clauses, makers, orEqual }: StoredDraft['body']): void {
  if (clauses.length === 0) {
    throw incompleteRequirement('Write at least one clause before issuing.', 'clauses');
  }
  if (makers.length === 0 && !orEqual) {
    throw incompleteRequirement('Name a maker, or allow an equal.', 'makers');
  }
}

export class RequirementService {
  constructor(private readonly deps: RequirementDependencies) {}

  readDraft(target: RequirementCaller, systemCode: string): Promise<RequirementDraft> {
    return this.scoped(target, async (tx) => {
      const draft = await repository.lockDraft(tx, target.projectId, systemCode);
      if (draft === undefined) throw requirementNotFound();
      return toDraft(draft);
    });
  }

  /**
   * `ifMatch` is what the writer read. A draft that exists is replaced only with it, and a writer
   * who names a version of a draft that has gone (issued meanwhile) does not start a new one.
   */
  saveDraft(
    target: RequirementCaller,
    systemCode: string,
    save: SaveRequirementDraft,
    ifMatch: string | undefined,
    mayWrite: (disciplineCode: string) => void,
  ): Promise<RequirementDraft> {
    const { caller, projectId } = target;
    return this.scoped(target, async (tx) => {
      mayWrite(save.disciplineCode);
      // An issue closes the draft, so the trade of an issued system is on its latest revision.
      const issued = await repository.latestOwnRevision(tx, projectId, caller.orgId, systemCode);
      if (issued !== undefined) mayWrite(issued.disciplineCode);
      if (!(await repository.hasSection(tx, projectId, save.specSectionId))) {
        throw unknownSpecSection();
      }
      const before = await repository.lockDraft(tx, projectId, systemCode);
      if (before !== undefined) {
        mayWrite(before.disciplineCode);
        assertRowVersionMatches(before.rowVersion, parseIfMatch(ifMatch));
      } else if (ifMatch !== undefined) {
        throw draftChanged();
      }
      const saved =
        before === undefined
          ? await repository
              .insertDraft(tx, {
                tenantId: caller.tenantId,
                projectId,
                ownerOrgId: caller.orgId,
                systemCode,
                ...save,
                // A tab left open on the issued draft holds an older version, and is refused.
                rowVersion: (issued?.draftVersion ?? 0) + 1,
                updatedBy: caller.userId,
              })
              // Two people started the same system at the same moment.
              .catch((cause: unknown) => {
                if (isUniqueViolation(cause)) throw draftChanged();
                throw cause;
              })
          : await repository.updateDraft(tx, before, { ...save, updatedBy: caller.userId });
      const draft = toDraft(written(saved));
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'requirement_draft.saved',
        recordType: DRAFT_RECORD,
        recordId: written(saved).id,
        after: { systemCode, rowVersion: draft.rowVersion },
      });
      return draft;
    });
  }

  /** The files replace the clauses, and the makers when sent, of drafts that exist. */
  import(
    target: RequirementCaller,
    files: ImportRequirements,
    mayWrite: (disciplineCode: string) => void,
  ): Promise<RequirementImport> {
    const { caller, projectId } = target;
    const { systems, ignoredColumns } = readRequirementFiles(files.clausesCsv, files.makersCsv);
    return this.scoped(target, async (tx) => {
      const done: RequirementImport['systems'] = [];
      for (const [systemCode, rows] of [...systems].sort(([a], [b]) => a.localeCompare(b))) {
        const draft = await repository.lockDraft(tx, projectId, systemCode);
        if (draft === undefined) {
          throw new RequestValidationError([
            {
              path: 'clausesCsv',
              message: `System ${systemCode} has no draft. Create it first, then load its lines.`,
            },
          ]);
        }
        mayWrite(draft.disciplineCode);
        const body = requirementBodySchema.safeParse({
          ...draft.body,
          clauses: rows.clauses ?? draft.body.clauses,
          makers: rows.makers ?? draft.body.makers,
        });
        if (!body.success) throw refusedSystem(systemCode, body.error.issues);
        const saved = await repository.updateDraft(tx, draft, {
          body: body.data,
          updatedBy: caller.userId,
        });
        await this.deps.audit.record(tx, {
          actorType: 'user',
          actorId: caller.userId,
          action: 'requirement_draft.imported',
          recordType: DRAFT_RECORD,
          recordId: written(saved).id,
          after: { systemCode, rowVersion: written(saved).rowVersion },
        });
        done.push({
          systemCode,
          clauses: body.data.clauses.length,
          makers: body.data.makers.length,
        });
      }
      return { systems: done, ignoredColumns: [...ignoredColumns] };
    });
  }

  issue(
    target: RequirementCaller,
    systemCode: string,
    request: IssueRequirement,
    mayIssue: (disciplineCode: string) => void,
  ): Promise<RequirementRevision> {
    const { caller, projectId } = target;
    return this.scoped(target, async (tx) => {
      const draft = await repository.lockDraft(tx, projectId, systemCode);
      if (draft === undefined) throw requirementNotFound();
      mayIssue(draft.disciplineCode);
      assertComplete(draft.body);
      const scope = { tenantId: caller.tenantId, projectId, ownerOrgId: caller.orgId };
      const header = {
        nameEn: draft.nameEn,
        nameAr: draft.nameAr,
        disciplineCode: draft.disciplineCode,
        specSectionId: draft.specSectionId,
      };
      const existing = await repository.systemByCode(tx, projectId, systemCode);
      if (existing !== undefined && existing.ownerOrgId !== caller.orgId) {
        throw systemTaken(systemCode);
      }
      const system =
        existing ??
        written(
          await repository
            .insertSystem(tx, { ...scope, systemCode, ...header, createdBy: caller.userId })
            .catch((cause: unknown) => {
              if (isUniqueViolation(cause)) throw systemTaken(systemCode);
              throw cause;
            }),
        );
      const earlier = await repository.revisionsOf(tx, projectId, system.id);
      const latest = earlier.at(-1)?.revision;
      if (latest !== undefined) mayIssue(latest.disciplineCode);
      const revisionNo = earlier.length + 1;
      const first = revisionNo === 1;
      if (!first && request.reason === undefined) {
        throw incompleteRequirement('Say why the requirements change.', 'reason');
      }
      const { acceptedEqualId } = request;
      if (
        acceptedEqualId !== undefined &&
        !(await repository.acceptedEqualsOf(tx, projectId, system.id)).some(
          (row) => row.id === acceptedEqualId,
        )
      ) {
        throw unknownAcceptedEqual();
      }
      const basis = acceptedEqualId === undefined ? 'correction' : 'accepted_equal';
      const revision = written(
        await repository.insertRevision(
          tx,
          {
            ...scope,
            systemId: system.id,
            revisionNo,
            ...header,
            orEqual: draft.body.orEqual,
            basis: first ? 'initial' : basis,
            basisRecordId: acceptedEqualId ?? null,
            reason: first ? null : request.reason,
            issuedBy: caller.userId,
            draftVersion: draft.rowVersion,
            contentSha256: contentHash({ systemCode, ...header, body: draft.body }),
          },
          draft.body,
        ),
      );
      await repository.deleteDraft(tx, draft.id);
      await this.deps.outbox.emit(tx, requirementIssuedV1, {
        aggregateId: system.id,
        aggregateVersion: revisionNo,
        projectId,
        actor: { type: 'user', id: caller.userId },
        payload: { system_id: system.id, revision_id: revision.id },
      });
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'requirement.issued',
        recordType: SYSTEM_RECORD,
        recordId: system.id,
        after: { revisionNo, contentSha256: revision.contentSha256 },
      });
      return toRevision(tx, system, revision, latest);
    });
  }

  listSystems(target: RequirementCaller): Promise<RequirementSystems> {
    return this.scoped(target, async (tx) => ({
      data: (await repository.issuedSystems(tx, target.projectId)).map(({ system, revision }) => ({
        id: system.id,
        systemCode: system.systemCode,
        nameEn: revision.nameEn,
        nameAr: revision.nameAr,
        disciplineCode: revision.disciplineCode,
        specSectionId: revision.specSectionId,
        latestRevisionNo: revision.revisionNo,
        issuedAt: revision.issuedAt.toISOString(),
      })),
    }));
  }

  listAcceptedEquals(target: RequirementCaller, systemId: string): Promise<AcceptedEquals> {
    return this.scoped(target, async (tx) => {
      // A system exists only with an issued revision.
      const revisions = await repository.revisionsOf(tx, target.projectId, systemId);
      if (revisions.length === 0) throw requirementNotFound();
      const rows = await repository.acceptedEqualsOf(tx, target.projectId, systemId);
      return { data: rows.map((row) => ({ ...row, acceptedAt: row.acceptedAt.toISOString() })) };
    });
  }

  readRevision(
    target: RequirementCaller,
    systemId: string,
    revisionNo: number,
  ): Promise<RequirementRevision> {
    return this.scoped(target, async (tx) => {
      const revisions = await repository.revisionsOf(tx, target.projectId, systemId);
      const found = revisions.find((row) => row.revision.revisionNo === revisionNo);
      if (found === undefined) throw requirementNotFound();
      const previous = revisions.find((row) => row.revision.revisionNo === revisionNo - 1);
      return toRevision(tx, found.system, found.revision, previous?.revision);
    });
  }

  private scoped<T>(
    { caller, projectId }: RequirementCaller,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const { tenantId, orgId: partyOrgId } = caller;
    return this.database.withScope({ tenantId, projectId, partyOrgId }, work);
  }

  private get database(): Database {
    return this.deps.database;
  }
}
