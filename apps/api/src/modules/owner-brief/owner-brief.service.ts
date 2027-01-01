import {
  BRIEF_SECTION_WIDGETS,
  type BriefSection,
  type OwnerBrief,
  type OwnerBriefQuery,
  PROBLEM_CODES,
} from '@pm/contracts';
import { decide, type Principal } from '@pm/policy';
import type {
  BriefRequest,
  BriefSections,
  AnyBriefSectionSource,
  BriefViewer,
} from '../../platform/briefs/brief-sections.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { Clock } from '../../platform/events/clock.js';
import { briefPeriodFrom } from './brief-week.js';

export interface BriefLogger {
  error(context: object, message: string): void;
}

export interface OwnerBriefDependencies {
  readonly sections: BriefSections;
  readonly clock: Clock;
  readonly logger: BriefLogger;
}

/** Puts the brief together from the sections the modules registered, in the reader's scope. */
export class OwnerBriefService {
  constructor(private readonly deps: OwnerBriefDependencies) {}

  async read(viewer: BriefViewer, query: OwnerBriefQuery): Promise<OwnerBrief> {
    const sources = this.deps.sections.registered();
    this.assertReader(viewer, sources);
    const request: BriefRequest = { ...query, now: this.deps.clock.now() };
    return {
      projectId: viewer.projectId,
      periodFrom: briefPeriodFrom(request.now),
      periodTo: request.now.toISOString(),
      scope: 'visible_to_you',
      sections: await Promise.all(sources.map((source) => this.section(source, viewer, request))),
    };
  }

  /** Whoever lacks one section's permission gets no brief, never a thinner one (design 7.5). */
  private assertReader(
    { principal, projectId }: BriefViewer,
    sources: readonly AnyBriefSectionSource[],
  ): void {
    const mayRead = (source: AnyBriefSectionSource) =>
      decide({
        principal,
        permission: source.permission,
        resource: { tenantId: principal.tenantId, projectId },
      }).effect === 'allow';
    if (!isOwnerSide(principal) || !sources.every(mayRead)) {
      throw new DomainError(PROBLEM_CODES.forbidden, 403, 'The brief is for the owner side.');
    }
  }

  private async section(
    source: AnyBriefSectionSource,
    viewer: BriefViewer,
    request: BriefRequest,
  ): Promise<BriefSection> {
    const head = {
      id: source.id,
      widgetId: BRIEF_SECTION_WIDGETS[source.id],
      computedAt: request.now.toISOString(),
    };
    try {
      const body = await source.read(viewer, request);
      // The registry types each source's body by its id, which this mapping cannot restate.
      return { ...head, status: body === null ? 'empty' : 'ok', body } as BriefSection;
    } catch (error) {
      this.deps.logger.error(
        { err: error, sectionId: source.id, projectId: viewer.projectId },
        'A section of the owner brief failed.',
      );
      return { ...head, status: 'failed', body: null };
    }
  }
}

/**
 * The developer and its PMC (design 7.3). Both are of the developer class, as is the cost
 * consultant, who is not a recipient until question Q-CD6 is answered.
 */
const isOwnerSide = ({ partyType, partyTypeId }: Principal): boolean =>
  partyType === 'developer' && partyTypeId !== 'cost_consultant';
