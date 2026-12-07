import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoggerModule } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { Database } from '../../platform/database/database.js';
import { OrganisationService } from './services/organisation.service.js';
import { ParticipantService } from './services/participant.service.js';
import { ProjectMemberService } from './services/project-member.service.js';
import { UserService } from './services/user.service.js';
import { TenancyModule } from './tenancy.module.js';

/** Stands in for the global DatabaseModule so the module graph resolves without a connection. */
@Global()
@Module({
  providers: [{ provide: Database, useValue: createStub<Database>({}) }],
  exports: [Database],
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
