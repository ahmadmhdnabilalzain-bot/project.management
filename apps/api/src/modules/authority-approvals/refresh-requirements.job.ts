import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type {
  AuthorityRequirementGenerator,
  RefreshRequirementsInput,
  RefreshRequirementsResult,
} from './authority-requirement.generator.js';
import type { AuthorityWaiverService } from './register/authority-waiver.service.js';

export interface RequestedBy {
  readonly userId: string;
  readonly scope: RequestScope;
}

/**
 * The generator job (authority design §2.4). One run opens a transaction scoped to the project and
 * calls the generator in it, so a failure rolls back the rows and the numbers together.
 *
 * Its triggers are E-06 `rule_pack.published`, E-07 participants joining or leaving, and a change of
 * a project attribute. None of those events exists yet, so nothing calls the job on its own: the
 * slice that adds each event registers its subscription to `run`. Until then a save of the project
 * facts and the refresh command (AA-2) call it.
 */
export class RefreshAuthorityRequirementsJob {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly generator: Pick<AuthorityRequirementGenerator, 'refresh'>,
    private readonly waivers: Pick<AuthorityWaiverService, 'lapseMoved'>,
  ) {}

  /**
   * `by` is the person who asked for the run. Their scope is bound, because closing a waiver's open
   * step needs the company, and a waiver that lapses is recorded as theirs. A run that no person
   * asked for, which needs an event that does not exist yet, must first be given a system writer.
   */
  run(input: RefreshRequirementsInput, by?: RequestedBy): Promise<RefreshRequirementsResult> {
    const { tenantId, projectId } = input;
    return this.database.withScope(by?.scope ?? { tenantId, projectId }, (tx) =>
      this.generator.refresh(tx, input, (ids) =>
        this.waivers.lapseMoved(tx, projectId, ids, by?.userId ?? null),
      ),
    );
  }
}
