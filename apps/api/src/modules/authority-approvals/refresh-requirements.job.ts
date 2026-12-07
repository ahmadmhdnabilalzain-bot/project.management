import type { Database } from '../../platform/database/database.js';
import type {
  AuthorityRequirementGenerator,
  RefreshRequirementsInput,
  RefreshRequirementsResult,
} from './authority-requirement.generator.js';

/**
 * The generator job (authority design §2.4). One run opens a transaction scoped to the project and
 * calls the generator in it, so a failure rolls back the rows and the numbers together.
 *
 * Its triggers are E-06 `rule_pack.published`, E-07 participants joining or leaving, and a change of
 * a project attribute. None of those events exists yet, so nothing calls the job on its own: the
 * slice that adds each event registers its subscription to `run`. Until then the command
 * `POST /authority-requirements:refresh` (AA-2) is the other caller.
 */
export class RefreshAuthorityRequirementsJob {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly generator: Pick<AuthorityRequirementGenerator, 'refresh'>,
  ) {}

  run(input: RefreshRequirementsInput): Promise<RefreshRequirementsResult> {
    return this.database.withScope({ tenantId: input.tenantId, projectId: input.projectId }, (tx) =>
      this.generator.refresh(tx, input),
    );
  }
}
