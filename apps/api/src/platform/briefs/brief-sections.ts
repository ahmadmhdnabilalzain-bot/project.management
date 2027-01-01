import { BRIEF_SECTION_IDS, type BriefSection, type BriefSectionId } from '@pm/contracts';
import type { Permission, Principal } from '@pm/policy';

export interface BriefViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

export interface BriefRequest {
  readonly topN: number;
  readonly lookAheadDays: number;
  readonly now: Date;
}

export type BriefBody<Id extends BriefSectionId> = NonNullable<
  Extract<BriefSection, { id: Id }>['body']
>;

export interface BriefSectionSource<Id extends BriefSectionId = BriefSectionId> {
  readonly id: Id;
  /** The permission the screen of the same figures asks for. */
  readonly permission: Permission;
  /**
   * Reads in the viewer's own scope, through the module's own visibility rules, in a transaction
   * of its own: a section that fails takes no other with it. `null` means nothing to report.
   */
  read(viewer: BriefViewer, request: BriefRequest): Promise<BriefBody<Id> | null>;
}

/** A source of any one section. */
export type AnyBriefSectionSource = {
  [Id in BriefSectionId]: BriefSectionSource<Id>;
}[BriefSectionId];

/**
 * Each module that has a section of the brief registers it at start-up. A module that is switched
 * off never starts, so its section is left out rather than shown empty.
 */
export class BriefSections {
  private readonly sources = new Map<BriefSectionId, AnyBriefSectionSource>();

  register(source: AnyBriefSectionSource): void {
    if (this.sources.has(source.id)) {
      throw new Error(`A brief section "${source.id}" is already registered.`);
    }
    this.sources.set(source.id, source);
  }

  /** The registered sections in print order, whatever order the modules started in. */
  registered(): readonly AnyBriefSectionSource[] {
    return BRIEF_SECTION_IDS.flatMap((id) => this.sources.get(id) ?? []);
  }
}
