/**
 * The published as-built drawings of a project, for a module that links them without owning the
 * drawing register. The register provides the answer; while it is switched off, nobody does, and
 * nothing is offered.
 */
import { Module } from '@nestjs/common';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export interface AsBuiltDrawing {
  readonly revisionId: string;
  /** The drawing's number and revision code, as it is printed. */
  readonly name: string;
  readonly disciplineCode: string;
}

/** Who must have drawn it, and who must be able to open it. */
export interface AsBuiltDrawingParties {
  readonly originatorOrgId: string;
  readonly readerOrgId: string;
}

export interface AsBuiltDrawingSource {
  /**
   * Of `revisionIds`, those that are a published revision of an as-built drawing which the
   * originator made, the transaction's company may see and the reader was given. Nothing is said
   * about the others.
   */
  published(
    tx: TenantTransaction,
    projectId: string,
    revisionIds: readonly string[],
    parties: AsBuiltDrawingParties,
  ): Promise<readonly AsBuiltDrawing[]>;
}

export class AsBuiltDrawings implements AsBuiltDrawingSource {
  private source: AsBuiltDrawingSource | undefined;

  provide(source: AsBuiltDrawingSource): void {
    if (this.source !== undefined) throw new Error('As-built drawings already have a source.');
    this.source = source;
  }

  async published(
    tx: TenantTransaction,
    projectId: string,
    revisionIds: readonly string[],
    parties: AsBuiltDrawingParties,
  ): Promise<readonly AsBuiltDrawing[]> {
    if (this.source === undefined || revisionIds.length === 0) return [];
    return this.source.published(tx, projectId, revisionIds, parties);
  }
}

/** One for the application: the drawing register that provides and the modules that link. */
@Module({
  providers: [{ provide: AsBuiltDrawings, useFactory: () => new AsBuiltDrawings() }],
  exports: [AsBuiltDrawings],
})
export class AsBuiltDrawingsModule {}
