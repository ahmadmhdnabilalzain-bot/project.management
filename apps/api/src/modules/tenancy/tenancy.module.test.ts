import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoggerModule } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { createStub } from '../../../test/support/create-stub.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { PersonDataKeys } from '../../platform/crypto/person-data-keys.js';
import { Database } from '../../platform/database/database.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { ProjectStages } from '../../platform/project-stages/project-stages.js';
import { OrganisationService } from './services/organisation.service.js';
import { ParticipantService } from './services/participant.service.js';
import { ProjectMemberService } from './services/project-member.service.js';
import { UserService } from './services/user.service.js';
import { TenancyModule } from './tenancy.module.js';

/** Stands in for the global database, project-stage, audit and crypto and grant modules so the module graph resolves without a connection. */
@Global()
@Module({
  providers: [
    { provide: Database, useValue: createStub<Database>({}) },
    { provide: ProjectStages, useValue: createStub<ProjectStages>({}) },
    { provide: PersonDataKeys, useValue: createStub<PersonDataKeys>({}) },
    { provide: AuditWriter, useValue: createStub<AuditWriter>({}) },
    { provide: RecordGrantService, useValue: createStub<RecordGrantService>({}) },
    { provide: CursorSigner, useValue: createStub<CursorSigner>({}) },
    { provide: APP_CONFIG, useValue: createStub<AppConfig>({}) },
  ],
  exports: [
    Database,
    ProjectStages,
    PersonDataKeys,
    AuditWriter,
    RecordGrantService,
    CursorSigner,
    APP_CONFIG,
  ],
})
class FakeDatabaseModule {}

describe('TenancyModule', () => {
  it('wires every service with its repositories, database and logger', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        LoggerModule.forRoot({ pinoHttp: { level: 'silent' } }),
        FakeDatabaseModule,
        TenancyModule,
      ],
    }).compile();

    expect(moduleRef.get(OrganisationService)).toBeInstanceOf(OrganisationService);
    expect(moduleRef.get(UserService)).toBeInstanceOf(UserService);
    expect(moduleRef.get(ParticipantService)).toBeInstanceOf(ParticipantService);
    expect(moduleRef.get(ProjectMemberService)).toBeInstanceOf(ProjectMemberService);
  });
});
