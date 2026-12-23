import type { EmirateCode } from '@pm/rules';

/**
 * The emirate whose rules a project follows. No project records it yet (authority design,
 * question T-5), so the answer is `null` and only the federal rules are searched unless an
 * emirate is named. The slice that stores it binds its own source here.
 */
export class ProjectEmirateSource {
  emirateOf(_tenantId: string, _projectId: string): Promise<EmirateCode | null> {
    return Promise.resolve(null);
  }
}
