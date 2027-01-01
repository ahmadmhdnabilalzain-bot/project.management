import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { CodeBasisController } from './code-basis.controller.js';
import { CodeBasisRepository } from './code-basis.repository.js';
import { CodeBasisService } from './code-basis.service.js';

/** Hints on submittals (M20). So far: the codes a project is built to. */
@Module({
  controllers: [CodeBasisController],
  providers: [
    {
      provide: CodeBasisService,
      inject: [Database, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        logger: PinoLogger,
      ): CodeBasisService => {
        logger.setContext(CodeBasisService.name);
        return new CodeBasisService(database, new CodeBasisRepository(), audit, logger);
      },
    },
  ],
})
export class HintsModule {}
