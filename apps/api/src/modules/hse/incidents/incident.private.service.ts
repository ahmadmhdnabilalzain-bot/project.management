/**
 * Recording and reading who was hurt. Values are sealed under a key of the case before they reach
 * the database and opened only after row security gave the row. Nothing here is logged, returned
 * by a write or put in an audit entry but identifiers.
 */
import { randomUUID } from 'node:crypto';
import type { InjuredPerson, InjuryMedical } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { ColumnEncryption } from '../../../platform/crypto/column-encryption.js';
import { hasSqlState, isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { may } from '../hse.access.js';
import type { Caller } from '../hse.commands.js';
import { hseForbidden, hseNotFound, referenceInvalid } from '../hse.errors.js';
import { alreadyRecorded, takesNoRecord } from './incident.errors.js';
import type { IncidentPrivateRepository } from './incident.private.repository.js';
import type { IncidentReads } from './incident.read.js';

export interface CaseRef {
  readonly incidentId: string;
  readonly caseId: string;
}

type Mode = 'person' | 'medical';

const TABLES = { person: 'incident_persons', medical: 'incident_medical' } as const;

/** Each field of the request and the column its sealed value lives in. */
const COLUMNS = {
  person: {
    fullName: 'full_name_enc',
    nationality: 'nationality_enc',
    contact: 'contact_enc',
    identityDocumentRef: 'identity_document_ref_enc',
  },
  medical: {
    injuryNature: 'injury_nature_enc',
    bodyPart: 'body_part_enc',
    treatmentLevel: 'treatment_level_enc',
    treatmentNotes: 'treatment_notes_enc',
    lostDaysBasis: 'lost_days_basis_enc',
    fitToReturnOn: 'fit_to_return_on_enc',
  },
} as const;

const WRITE: Record<Mode, Permission> = {
  person: 'incident:create',
  medical: 'incident:view_medical',
};
const READ: Record<Mode, Permission> = {
  person: 'incident:view_person',
  medical: 'incident:view_medical',
};

export interface PrivateDependencies {
  readonly repository: IncidentPrivateRepository;
  readonly reads: IncidentReads;
  readonly encryption: Pick<ColumnEncryption, 'encryptText' | 'decryptText'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

export class IncidentPrivateService {
  constructor(private readonly deps: PrivateDependencies) {}

  async record(
    tx: TenantTransaction,
    caller: Caller,
    at: CaseRef,
    entry:
      | { readonly mode: 'person'; readonly values: InjuredPerson }
      | { readonly mode: 'medical'; readonly values: InjuryMedical },
  ): Promise<void> {
    const { mode } = entry;
    await this.reach(tx, caller, at, WRITE[mode]);
    const values: Readonly<Record<string, string | undefined>> = entry.values;
    const rowId = randomUUID();
    const sealed: Record<string, string | null> = { id: rowId };
    for (const [field, column] of Object.entries(COLUMNS[mode])) {
      const text = values[field];
      sealed[field] =
        text === undefined
          ? null
          : Buffer.from(
              await this.deps.encryption.encryptText(tx, {
                subjectId: at.caseId,
                text,
                binding: { table: TABLES[mode], column, rowId },
              }),
            ).toString('base64');
    }
    try {
      await this.deps.repository.record(tx, at.caseId, mode, sealed);
    } catch (error) {
      throw this.refusal(error);
    }
    await this.audit(tx, caller, at, `incident.${mode}_recorded`);
  }

  async person(tx: TenantTransaction, caller: Caller, at: CaseRef): Promise<InjuredPerson> {
    await this.reach(tx, caller, at, READ.person);
    const row = await this.deps.repository.person(tx, at.caseId);
    if (row === null) throw hseNotFound();
    const open = this.opener(tx, at.caseId, 'person', row.id);
    const result = {
      fullName: await open('fullName', row.fullName),
      nationality: row.nationality ? await open('nationality', row.nationality) : undefined,
      contact: row.contact ? await open('contact', row.contact) : undefined,
      identityDocumentRef: row.identityDocumentRef
        ? await open('identityDocumentRef', row.identityDocumentRef)
        : undefined,
    };
    await this.audit(tx, caller, at, 'incident.person_read');
    return result;
  }

  async medical(tx: TenantTransaction, caller: Caller, at: CaseRef): Promise<InjuryMedical> {
    await this.reach(tx, caller, at, READ.medical);
    const row = await this.deps.repository.medical(tx, at.caseId);
    if (row === null) throw hseNotFound();
    const open = this.opener(tx, at.caseId, 'medical', row.id);
    const result = {
      injuryNature: await open('injuryNature', row.injuryNature),
      bodyPart: row.bodyPart ? await open('bodyPart', row.bodyPart) : undefined,
      treatmentLevel: (await open(
        'treatmentLevel',
        row.treatmentLevel,
      )) as InjuryMedical['treatmentLevel'],
      treatmentNotes: row.treatmentNotes
        ? await open('treatmentNotes', row.treatmentNotes)
        : undefined,
      lostDaysBasis: row.lostDaysBasis ? await open('lostDaysBasis', row.lostDaysBasis) : undefined,
      fitToReturnOn: row.fitToReturnOn ? await open('fitToReturnOn', row.fitToReturnOn) : undefined,
    };
    await this.audit(tx, caller, at, 'incident.medical_read');
    return result;
  }

  /** The incident is one the caller sees, the case is its own, and the right reaches it. */
  private async reach(
    tx: TenantTransaction,
    caller: Caller,
    at: CaseRef,
    permission: Permission,
  ): Promise<void> {
    const incident = await this.deps.reads.visible(tx, caller, at.incidentId);
    if (!(await this.deps.repository.hasCase(tx, at.incidentId, at.caseId))) throw hseNotFound();
    const record = { ownerOrgId: incident.ownerOrgId, locationPath: incident.locationPath };
    if (!may(caller.principal, caller.projectId, permission, record)) throw hseForbidden();
  }

  private opener(tx: TenantTransaction, caseId: string, mode: Mode, rowId: string) {
    const columns: Readonly<Record<string, string>> = COLUMNS[mode];
    return (field: string, envelope: Uint8Array) =>
      this.deps.encryption.decryptText(tx, {
        subjectId: caseId,
        envelope,
        binding: { table: TABLES[mode], column: columns[field] ?? '', rowId },
      });
  }

  private refusal(error: unknown): unknown {
    if (isUniqueViolation(error)) return alreadyRecorded();
    if (hasSqlState(error, 'PH404')) return hseNotFound();
    if (hasSqlState(error, 'PH403')) return hseForbidden();
    if (hasSqlState(error, 'PH409')) return takesNoRecord();
    if (hasSqlState(error, 'PH422')) return referenceInvalid('caseId');
    return error;
  }

  private async audit(
    tx: TenantTransaction,
    { principal }: Caller,
    at: CaseRef,
    action: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: 'incident',
      recordId: at.incidentId,
      after: { caseId: at.caseId },
    });
  }
}
