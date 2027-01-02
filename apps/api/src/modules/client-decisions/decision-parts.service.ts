/**
 * The parts of a decision: its options, the records it is linked to and the roles of its files.
 * Every change goes through the decision's own lock, right and state, and moves its row version.
 */
import {
  type CreateDecisionFileRequest,
  type CreateDecisionLinkRequest,
  type CreateDecisionOptionRequest,
  MAX_DECISION_OPTIONS,
  type UpdateDecisionOptionRequest,
} from '@pm/contracts';
import { and, eq, ne } from 'drizzle-orm';
import { retireUpload } from '../attachments/retire-upload.js';
import type { UncheckedObject } from '../attachments/retired-objects.js';
import {
  clientDecisionFiles,
  clientDecisionLinks,
  clientDecisionOptions,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { badReference, invalidField, notFound, pricedFileRefused } from './decision.errors.js';
import type { Decision } from './decision.model.js';
import { assertReadable, linkKindOf } from './decision.references.js';
import type { DecisionRepository } from './decision.repository.js';
import type { DecisionService, DecisionTarget, DecisionWithParts } from './decision.service.js';

/** Roles that show one option, and so name it. */
const OPTION_ROLES: ReadonlySet<string> = new Set(['option_image', 'option_datasheet']);

interface Labels {
  readonly labelEn: string | null;
  readonly labelAr: string | null;
}

function assertLabel({ labelEn, labelAr }: Labels): void {
  if (!labelEn && !labelAr) throw invalidField('Give the option a label.');
}

export class DecisionPartsService {
  constructor(
    private readonly decisions: DecisionService,
    private readonly repository: DecisionRepository,
    /** A file's role and the sends are compared by time, so both carry this clock. */
    private readonly clock: Clock,
  ) {}

  async addOptionIn(
    tx: TenantTransaction,
    target: DecisionTarget,
    body: CreateDecisionOptionRequest,
  ): Promise<DecisionWithParts> {
    const before = await this.decisions.locked(tx, target);
    const labels = { labelEn: body.labelEn ?? null, labelAr: body.labelAr ?? null };
    assertLabel(labels);
    const taken = new Set((await this.repository.options(tx, target.id)).map((o) => o.optionNo));
    const optionNo = Array.from({ length: MAX_DECISION_OPTIONS }, (_, index) => index + 1).find(
      (candidate) => !taken.has(candidate),
    );
    if (optionNo === undefined) {
      throw invalidField(`A decision has at most ${MAX_DECISION_OPTIONS} options.`);
    }
    if (body.recommended) await this.clearRecommended(tx, target.id);
    await tx.insert(clientDecisionOptions).values({
      ...this.partOf(target),
      ...labels,
      optionNo,
      description: body.description ?? null,
      lang: body.lang,
      recommended: body.recommended ?? false,
    });
    return this.decisions.touched(tx, target, 'client_decision.option_added', before);
  }

  async updateOption(
    target: DecisionTarget,
    expectedRowVersion: number,
    optionId: string,
    body: UpdateDecisionOptionRequest,
  ): Promise<DecisionWithParts> {
    return this.decisions.inScope(target.caller, target.projectId, async (tx) => {
      const before = await this.decisions.locked(tx, target, expectedRowVersion);
      const stored = await this.optionOf(tx, target.id, optionId);
      assertLabel({
        labelEn: body.labelEn === undefined ? stored.labelEn : body.labelEn,
        labelAr: body.labelAr === undefined ? stored.labelAr : body.labelAr,
      });
      if (body.recommended) await this.clearRecommended(tx, target.id, optionId);
      await tx
        .update(clientDecisionOptions)
        .set(body)
        .where(eq(clientDecisionOptions.id, optionId));
      return this.decisions.touched(tx, target, 'client_decision.option_edited', before);
    });
  }

  async removeOption(target: DecisionTarget, optionId: string): Promise<DecisionWithParts> {
    return this.change(target, 'client_decision.option_removed', async (tx) => {
      await this.optionOf(tx, target.id, optionId);
      // The files stay on the decision; only their role as pictures of this option goes.
      await tx.delete(clientDecisionFiles).where(eq(clientDecisionFiles.optionId, optionId));
      await tx.delete(clientDecisionOptions).where(eq(clientDecisionOptions.id, optionId));
    });
  }

  async addLinkIn(
    tx: TenantTransaction,
    target: DecisionTarget,
    body: CreateDecisionLinkRequest,
  ): Promise<DecisionWithParts> {
    const before = await this.decisions.locked(tx, target);
    const kind = linkKindOf(body.linkedKind);
    await assertReadable(tx, target.principal, target.projectId, kind, body.linkedId);
    const links = await this.repository.links(tx, target.id);
    if (links.some((link) => link.linkedKind === kind && link.linkedId === body.linkedId)) {
      throw invalidField('That record is already linked.');
    }
    await tx.insert(clientDecisionLinks).values({
      ...this.partOf(target),
      linkedKind: kind,
      linkedId: body.linkedId,
      relation: body.relation,
    });
    return this.decisions.touched(tx, target, 'client_decision.link_added', before);
  }

  async removeLink(target: DecisionTarget, linkId: string): Promise<DecisionWithParts> {
    return this.change(target, 'client_decision.link_removed', async (tx) => {
      const removed = await tx
        .delete(clientDecisionLinks)
        .where(
          and(eq(clientDecisionLinks.decisionId, target.id), eq(clientDecisionLinks.id, linkId)),
        )
        .returning({ id: clientDecisionLinks.id });
      if (removed.length === 0) throw notFound();
    });
  }

  async addFileIn(
    tx: TenantTransaction,
    target: DecisionTarget,
    body: CreateDecisionFileRequest,
  ): Promise<DecisionWithParts> {
    const before = await this.decisions.locked(tx, target);
    if (body.containsPrices) throw pricedFileRefused();
    if (!(await this.repository.hasAttachment(tx, target.id, body.attachmentId))) {
      throw badReference('file');
    }
    if (OPTION_ROLES.has(body.role) !== (body.optionId !== undefined)) {
      throw invalidField('A picture or data sheet names its option; another file names none.');
    }
    if (body.optionId !== undefined) {
      const options = await this.repository.options(tx, target.id);
      if (!options.some((option) => option.id === body.optionId)) throw badReference('option');
    }
    const files = await this.repository.files(tx, target.id);
    if (files.some((file) => file.attachmentId === body.attachmentId)) {
      throw invalidField('That file already has a role.');
    }
    await tx.insert(clientDecisionFiles).values({
      ...this.partOf(target),
      attachmentId: body.attachmentId,
      role: body.role,
      optionId: body.optionId ?? null,
      createdAt: this.clock.now(),
    });
    return this.decisions.touched(tx, target, 'client_decision.file_added', before);
  }

  /**
   * Takes a file off the decision and closes its upload: a file left without a role would hold the
   * request back for good. Returns the stored objects to delete once this has committed.
   */
  async removeFile(
    target: DecisionTarget,
    fileId: string,
  ): Promise<DecisionWithParts & { readonly retired: readonly UncheckedObject[] }> {
    let retired: readonly UncheckedObject[] = [];
    const result = await this.change(target, 'client_decision.file_removed', async (tx, before) => {
      const files = await this.repository.files(tx, target.id);
      const { attachmentId } = files.find((file) => file.id === fileId) ?? {};
      // Removing closes the upload, and others go on reading it until the next send.
      if (before.sentContent?.files.some((sent) => sent.attachmentId === attachmentId)) {
        throw invalidField('A file that has gone to the client stays on the record.');
      }
      const [removed] = await tx
        .delete(clientDecisionFiles)
        .where(
          and(eq(clientDecisionFiles.decisionId, target.id), eq(clientDecisionFiles.id, fileId)),
        )
        .returning({ attachmentId: clientDecisionFiles.attachmentId });
      if (removed === undefined) throw notFound();
      retired = await retireUpload(tx, removed.attachmentId);
    });
    return { ...result, retired };
  }

  private async change(
    target: DecisionTarget,
    action: string,
    work: (tx: TenantTransaction, before: Decision) => Promise<void>,
  ): Promise<DecisionWithParts> {
    return this.decisions.inScope(target.caller, target.projectId, async (tx) => {
      const before = await this.decisions.locked(tx, target);
      await work(tx, before);
      return this.decisions.touched(tx, target, action, before);
    });
  }

  private partOf({ caller, projectId, id }: DecisionTarget) {
    return { tenantId: caller.tenantId, projectId, decisionId: id, createdBy: caller.userId };
  }

  private async optionOf(tx: TenantTransaction, decisionId: string, optionId: string) {
    const options = await this.repository.options(tx, decisionId);
    const option = options.find((candidate) => candidate.id === optionId);
    if (option === undefined) throw notFound();
    return option;
  }

  private async clearRecommended(tx: TenantTransaction, decisionId: string, keep?: string) {
    await tx
      .update(clientDecisionOptions)
      .set({ recommended: false })
      .where(
        and(
          eq(clientDecisionOptions.decisionId, decisionId),
          eq(clientDecisionOptions.recommended, true),
          keep === undefined ? undefined : ne(clientDecisionOptions.id, keep),
        ),
      );
  }
}
