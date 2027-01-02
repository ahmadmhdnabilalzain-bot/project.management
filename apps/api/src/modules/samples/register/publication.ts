/**
 * Writes the register when a sample is approved (design material samples 3.2), in the decision's
 * own transaction: what fails here keeps no decision.
 */
import { DEFAULT_SUBMITTAL_OUTCOME_CODES } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { SubmittalReviewRepository } from '../../document-control/index.js';
import { mayTakeThePlaceOf } from '../domain/sample-rules.js';
import { lineOfEntry, takesANewVersion } from './replacement.js';
import { recordCustody } from './custody/custody.record.js';
import { isGone } from './custody/custody.rules.js';
import type { CustodyRepository } from './custody/custody.repository.js';
import type { SampleRepository } from '../sample.repository.js';
import type { ApprovedRevision, EntryRow, RegisterRepository } from './register.repository.js';

interface CustodySeed {
  readonly entry: { readonly id: string; readonly tenantId: string; readonly projectId: string };
  readonly revisionId: string;
  readonly holderOrganisationId: string;
  readonly userId: string;
  readonly seq: number;
}

export interface PublicationDependencies {
  readonly samples: Pick<SampleRepository, 'find' | 'log'>;
  readonly custody: CustodyRepository;
  readonly register: RegisterRepository;
  readonly reviews: Pick<SubmittalReviewRepository, 'roundsOf'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info' | 'warn'>;
}

/**
 * The answer the register records. Two reviews can run side by side and the worse one counts, so it
 * is the latest of those that gave the revision its outcome, not merely the latest.
 */
export async function decisionOf(
  reviews: PublicationDependencies['reviews'],
  tx: TenantTransaction,
  { revisionId, outcome }: Pick<ApprovedRevision, 'revisionId' | 'outcome'>,
) {
  const steps = (await reviews.roundsOf(tx, [revisionId])).get(revisionId) ?? [];
  const decided = steps
    .filter((step) => step.outcome === outcome && step.decidedById !== null)
    .sort((a, b) => Number(b.decidedAt) - Number(a.decidedAt));
  const [last] = decided;
  if (last?.decidedAt == null || last.decidedById === null) {
    throw new Error(`No decision closed the approved revision ${revisionId}.`);
  }
  return {
    at: last.decidedAt,
    userId: last.decidedById,
    organisationId: last.organisationId,
    letter: last.codeLetter,
  };
}

export class SamplePublication {
  constructor(private readonly dependencies: PublicationDependencies) {}

  async publish(tx: TenantTransaction, submittalId: string): Promise<void> {
    const { register, samples, logger } = this.dependencies;
    const revision = await register.approvedRevision(tx, submittalId);
    if (revision === null) throw new Error(`The sample ${submittalId} is not approved.`);
    const sample = await samples.find(tx, revision.revisionId);
    // Sent while the samples module was switched off: there is nothing to put in the register.
    if (sample === null) {
      logger.warn({ submittalId }, 'Approved sample has no details; not added to the register');
      return;
    }
    const existing = await register.lockBySubmittal(tx, submittalId);
    if (existing !== null && !takesANewVersion(existing)) {
      logger.warn(
        { submittalId, approvedSampleId: existing.id, status: existing.status },
        'A register entry that no longer stands takes no new version',
      );
      return;
    }
    if (await register.hasVersionOf(tx, revision.revisionId)) return;
    await this.write(tx, { submittalId, revision, sample, existing });
  }

  /** A later revision was rejected: the approval of the earlier one no longer holds. */
  async endOnRejection(
    tx: TenantTransaction,
    { submittalId, userId }: { readonly submittalId: string; readonly userId: string },
  ): Promise<void> {
    const { register, audit, clock, logger } = this.dependencies;
    const entry = await register.lockBySubmittal(tx, submittalId);
    // Never approved, or already replaced or withdrawn: there is no approval left to end.
    if (entry?.status !== 'current') return;
    const revisionId = await register.latestRejectedRevision(tx, submittalId);
    if (revisionId === null) throw new Error(`No rejected revision of the sample ${submittalId}.`);
    const at = clock.now();
    await register.change(
      tx,
      entry.id,
      { status: 'withdrawn', endedByRevisionId: revisionId, withdrawnAt: at, withdrawnBy: userId },
      at,
    );
    await audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: 'approved_sample.ended_by_rejection',
      recordType: 'approved_sample',
      recordId: entry.id,
      after: { submittalId, revisionId },
    });
    logger.info({ submittalId, approvedSampleId: entry.id }, 'Approval ended by a rejection');
  }

  private async write(
    tx: TenantTransaction,
    {
      submittalId,
      revision,
      sample,
      existing,
    }: {
      readonly submittalId: string;
      readonly revision: ApprovedRevision;
      readonly sample: NonNullable<Awaited<ReturnType<SampleRepository['find']>>>;
      readonly existing: EntryRow | null;
    },
  ): Promise<void> {
    const { register, reviews, audit, clock, logger } = this.dependencies;
    const decision = await decisionOf(reviews, tx, revision);
    const { tenantId, projectId } = revision;
    const entryId = existing?.id ?? randomUUID();
    const versionId = randomUUID();
    const at = clock.now();
    if (existing === null) {
      await register.insert(tx, {
        id: entryId,
        tenantId,
        projectId,
        submittalId,
        ref: revision.ref,
        categoryCode: sample.categoryCode,
        systemCode: sample.systemCode,
        disciplineCode: revision.disciplineCode,
        responsibleOrgId: sample.responsibleOrganisationId,
        submittedByOrgId: revision.ownerOrgId,
        appliesProjectWide: sample.appliesProjectWide,
        currentVersionId: versionId,
        createdAt: at,
        updatedAt: at,
      });
    }
    const versionNo = existing === null ? 1 : await register.nextVersionNo(tx, entryId);
    await register.insertVersion(tx, {
      id: versionId,
      tenantId,
      projectId,
      approvedSampleId: entryId,
      versionNo,
      sourceRevisionId: revision.revisionId,
      sourceRevisionNo: revision.revisionNo,
      outcome: revision.outcome,
      outcomeLetter: decision.letter ?? DEFAULT_SUBMITTAL_OUTCOME_CODES[revision.outcome],
      approvedAt: decision.at,
      approvedOn: dubaiDateOf(decision.at),
      approvedByOrgId: decision.organisationId,
      approvedBy: decision.userId,
      materialNameEn: sample.materialNameEn,
      materialNameAr: sample.materialNameAr,
      manufacturer: sample.manufacturer,
      modelRef: sample.model,
      colourFinish: sample.colourFinish,
      supplierName: sample.supplierName,
      countryOfOrigin: sample.countryOfOrigin,
      boqItemRef: sample.boqItemRef,
      specSection: revision.specSection,
      createdAt: at,
    });
    if (existing === null) {
      const places = sample.appliesProjectWide ? [] : sample.usageLocationNodeIds;
      await register.replaceAreas(tx, { tenantId, projectId, id: entryId }, places);
      await this.seedCustody(tx, {
        entry: { id: entryId, tenantId, projectId },
        revisionId: revision.revisionId,
        holderOrganisationId: sample.responsibleOrganisationId,
        userId: decision.userId,
        seq: 1,
      });
    } else {
      // A newer approval speaks for itself, and revives an entry that a rejection had ended.
      await register.change(
        tx,
        entryId,
        {
          currentVersionId: versionId,
          categoryCode: sample.categoryCode,
          systemCode: sample.systemCode,
          disciplineCode: revision.disciplineCode,
          responsibleOrgId: sample.responsibleOrganisationId,
          appliesProjectWide: sample.appliesProjectWide,
          status: 'current',
          endedByRevisionId: null,
          withdrawnAt: null,
          withdrawnBy: null,
        },
        at,
      );
      const places = sample.appliesProjectWide ? [] : sample.usageLocationNodeIds;
      await register.replaceAreas(tx, { tenantId, projectId, id: entryId }, places);
      if (isGone(existing)) {
        await this.reopenCustody(tx, {
          entry: { id: entryId, tenantId, projectId },
          revisionId: revision.revisionId,
          holderOrganisationId: sample.responsibleOrganisationId,
          userId: decision.userId,
        });
      }
    }
    await audit.record(tx, {
      actorType: 'user',
      actorId: decision.userId,
      action: 'approved_sample.published',
      recordType: 'approved_sample',
      recordId: entryId,
      after: { submittalId, revisionNo: revision.revisionNo, versionNo },
    });
    logger.info({ submittalId, approvedSampleId: entryId, versionNo }, 'Approved sample published');
    if (sample.replacesSubmittalId !== null) {
      await this.supersede(tx, sample.replacesSubmittalId, entryId, decision.userId);
    }
  }

  /**
   * The first place of the sample is where it was last handed in, if anyone said. Returns whether
   * anyone did.
   */
  private async seedCustody(tx: TenantTransaction, seed: CustodySeed): Promise<boolean> {
    const { samples, custody, register, clock } = this.dependencies;
    const handedIn = (await samples.log(tx, seed.revisionId)).at(-1);
    if (handedIn === undefined) return false;
    await recordCustody(
      { custody, register },
      tx,
      seed.entry,
      {
        eventKind: 'recorded',
        placeKind: 'other',
        placeText: handedIn.location,
        placeLocationNodeId: null,
        holderOrganisationId: seed.holderOrganisationId,
        note: null,
      },
      { userId: seed.userId, at: clock.now(), seq: seed.seq },
    );
    return true;
  }

  /**
   * A new version comes with a new physical sample, so a log that was closed for the old one opens
   * again: at the place the new one was handed in, or nowhere yet. What was logged stays.
   */
  private async reopenCustody(tx: TenantTransaction, seed: Omit<CustodySeed, 'seq'>) {
    const { custody, register, clock } = this.dependencies;
    const last = (await custody.log(tx, seed.entry.id)).at(-1);
    if (await this.seedCustody(tx, { ...seed, seq: (last?.seq ?? 0) + 1 })) return;
    await register.change(
      tx,
      seed.entry.id,
      {
        custodyState: null,
        custodyPlaceText: null,
        custodyHolderOrgId: null,
        custodyRecordedAt: null,
      },
      clock.now(),
    );
  }

  /**
   * The entry that now stands for the sample named, locked: another replacement approved first has
   * taken its place, and the later approval takes that one's, so that both never stay current.
   */
  private async standingIn(
    tx: TenantTransaction,
    namedSubmittalId: string,
    entryId: string,
  ): Promise<EntryRow | null> {
    const { register } = this.dependencies;
    let found = await register.lockBySubmittal(tx, namedSubmittalId);
    while (found?.status === 'superseded' && found.supersededBySampleId !== null) {
      if (found.supersededBySampleId === entryId) return null;
      found = await register.lock(tx, found.supersededBySampleId);
    }
    return found?.id === entryId ? null : found;
  }

  /** The new approval takes the place of the one it names, if one still stands for it. */
  private async supersede(
    tx: TenantTransaction,
    replacedSubmittalId: string,
    entryId: string,
    userId: string,
  ): Promise<void> {
    const { register, audit, clock, logger } = this.dependencies;
    const old = await this.standingIn(tx, replacedSubmittalId, entryId);
    const replacement = await register.find(tx, entryId);
    if (
      old?.status !== 'current' ||
      replacement === null ||
      !mayTakeThePlaceOf(
        await lineOfEntry(register, tx, old),
        await lineOfEntry(register, tx, replacement),
      )
    ) {
      logger.warn(
        { approvedSampleId: entryId, replacedSubmittalId },
        'The sample to be replaced no longer stands or differs; nothing is superseded',
      );
      return;
    }
    const at = clock.now();
    await register.change(tx, old.id, { status: 'superseded', supersededBySampleId: entryId }, at);
    await register.change(tx, entryId, { replacesSampleId: old.id }, at);
    await audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: 'approved_sample.superseded',
      recordType: 'approved_sample',
      recordId: old.id,
      after: { supersededBySampleId: entryId },
    });
  }
}
