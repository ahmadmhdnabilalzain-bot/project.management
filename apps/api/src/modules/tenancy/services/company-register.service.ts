/** The register of companies (P-INSTALL). The policy guard has decided who reaches it. */
import { Inject, Injectable } from '@nestjs/common';
import { isRecordOnlyOrganisation } from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { Company, CompanyList, CreateCompany, ListQuery } from '../company.contract.js';
import {
  CompanyPeopleRepository,
  type CompanyRow,
} from '../repositories/company-people.repository.js';
import { cursorList, type PeopleActor, readPage, requireCompany } from './company-access.js';
import { OrganisationService } from './organisation.service.js';

const COMPANIES = cursorList('companies', 'id');

export function toCompany(row: CompanyRow): Company {
  return {
    id: row.id,
    legalNameEn: row.legalNameEn,
    legalNameAr: row.legalNameAr,
    tradeLicenceNo: row.tradeLicenceNo,
    licenceExpiry: row.licenceExpiry,
    emirate: row.emirate as Company['emirate'],
    trn: row.trn,
    partyTypes: row.partyTypes as Company['partyTypes'],
    isHost: row.tenantOwned,
    canSignIn: !isRecordOnlyOrganisation(row.partyTypes as Company['partyTypes']),
  };
}

@Injectable()
export class CompanyRegisterService {
  constructor(
    @Inject(Database) readonly database: Database,
    @Inject(CompanyPeopleRepository) private readonly people: CompanyPeopleRepository,
    @Inject(OrganisationService) private readonly register: OrganisationService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(CursorSigner) readonly cursors: CursorSigner,
    @InjectPinoLogger(CompanyRegisterService.name) private readonly logger: PinoLogger,
  ) {}

  listCompanies(actor: PeopleActor, query: ListQuery): Promise<CompanyList> {
    const only = actor.isHostAdmin ? undefined : actor.orgId;
    return readPage<Company>(
      this,
      {
        cursor: COMPANIES,
        tenantId: actor.tenantId,
        filters: { only },
        query,
        positionOf: (company) => company.id,
      },
      async (tx, page) => (await this.people.companies(tx, only, page)).map(toCompany),
    );
  }
  async createIn(tx: TenantTransaction, actor: PeopleActor, fields: CreateCompany) {
    const organisation = await this.register.createIn(
      tx,
      { tenantId: actor.tenantId, actorUserId: actor.userId },
      { ...fields, parentOrgId: null },
    );
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: 'organisation.created',
      recordType: 'organisation',
      recordId: organisation.id,
      after: { partyTypes: organisation.partyTypes },
    });
    this.logger.info(
      { tenantId: actor.tenantId, organisationId: organisation.id, actorUserId: actor.userId },
      'Company put on record',
    );
    const row = await requireCompany(this.people, tx, organisation.id);
    return toCompany(row);
  }
}
