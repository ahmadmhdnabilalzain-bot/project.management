import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { MoneyGuard } from '../../src/platform/money-guard/index.js';
import { ProjectStages } from '../../src/platform/project-stages/project-stages.js';

export const realProjectStages = (): ProjectStages =>
  new ProjectStages(new AuditWriter(), new MoneyGuard({ warn: () => undefined }));
