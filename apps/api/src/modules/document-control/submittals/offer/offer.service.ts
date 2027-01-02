import type { SaveOffer, SubmittalComparison } from '@pm/contracts';
import { dubaiDateOf } from '../../../../platform/calendar/civil-date.js';
import type { Clock } from '../../../../platform/events/clock.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { ENDED_STATES } from '../domain/review-view.js';
import type { DraftTarget, SubmittalDraftService } from '../submittal-draft.service.js';
import { badReference, SUBMITTAL_ERROR_REASONS, SubmittalError } from '../submittal.errors.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from '../submittal.model.js';
import { changesBetween, compare, resultOf } from './domain/comparison.js';
import { offerWarnings } from './domain/warnings.js';
import {
  earlierOfferRevision,
  offerOfRevision,
  pinRequirements,
  replaceOffer,
  snapshotOf,
} from './offer.repository.js';
import { requirementsOf } from './offer.requirements.js';

const NOTHING_OFFERED: SubmittalComparison = {
  offer: null,
  requirements: null,
  result: null,
  warnings: [],
  changes: null,
  decided: null,
};

/** The offer of a material submittal, and how it stands against the requirements. */
export class SubmittalOfferService {
  constructor(
    private readonly drafts: Pick<SubmittalDraftService, 'changeDraft' | 'readRevision'>,
    private readonly clock: Clock,
  ) {}

  async save(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    target: DraftTarget,
    offer: SaveOffer,
  ): Promise<Submittal> {
    return this.drafts.changeDraft(caller, projectId, access, target, async (tx, draft) => {
      if (draft.kind !== 'mas') {
        throw new SubmittalError(
          SUBMITTAL_ERROR_REASONS.referenceInvalid,
          'Only a material submittal makes an offer against requirements.',
        );
      }
      if ((await requirementsOf(tx, projectId, offer.systemId, null)) === null) {
        throw badReference('system');
      }
      const scope = {
        tenantId: caller.tenantId,
        projectId,
        submittalRevisionId: draft.revisionId,
      };
      await replaceOffer(tx, scope, offer);
    });
  }

  comparison(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    target: { readonly id: string; readonly revisionId: string },
  ): Promise<SubmittalComparison> {
    return this.drafts.readRevision(caller, projectId, access, target, async (tx, found) =>
      comparisonOf(tx, found, this.clock.now()),
    );
  }
}

/** A draft is compared with what is in force; a sent round with what was pinned for it. */
const pinOf = (state: string, pinnedId: string | null) => (state === 'draft' ? null : pinnedId);

const sentAt = (found: Submittal) =>
  found.revisions.find((revision) => revision.id === found.revisionId)?.submittedAt;

async function comparisonOf(
  tx: TenantTransaction,
  found: Submittal,
  now: Date,
): Promise<SubmittalComparison> {
  const current = await offerOfRevision(tx, found.revisionId);
  if (current === null) {
    // Said aloud, so that an empty comparison is not read as one without findings.
    return found.kind === 'mas'
      ? { ...NOTHING_OFFERED, warnings: [{ kind: 'nothing_offered' }] }
      : NOTHING_OFFERED;
  }
  const { systemId, requirementRevisionId } = current.stored;
  const requirements = await requirementsOf(
    tx,
    found.projectId,
    systemId,
    pinOf(found.state, requirementRevisionId),
  );
  if (requirements === null) throw new Error(`System ${systemId} has no issued requirements.`);
  const { system, revision, body } = requirements;
  const compared = compare(body, current.offer);
  // A material has one consultant review, so what it recorded is told once the round has ended.
  const told = ENDED_STATES.has(found.state) ? await snapshotOf(tx, found.revisionId) : null;
  return {
    offer: {
      ...current.offer,
      systemCode: system.systemCode,
      nameEn: revision.nameEn,
      nameAr: revision.nameAr,
    },
    requirements: {
      revisionNo: revision.revisionNo,
      orEqual: body.orEqual,
      clauses: body.clauses,
      makers: body.makers,
      certificates: body.certificates,
    },
    result: told?.comparison ?? resultOf(compared),
    warnings: offerWarnings({
      clauses: body.clauses,
      result: resultOf(compared),
      required: body.certificates,
      offered: current.offer.certificates,
      asOf: dubaiDateOf(sentAt(found) ?? now),
    }),
    changes: await changesSince(tx, found, systemId, compared),
    decided: told === null ? null : { reasons: told.reasons, acceptedEqual: told.acceptedEqual },
  };
}

async function changesSince(
  tx: TenantTransaction,
  found: Submittal,
  systemId: string,
  compared: ReturnType<typeof compare>,
): Promise<SubmittalComparison['changes']> {
  const earlierId = await earlierOfferRevision(tx, found.id, found.revisionNo, systemId);
  const earlier = earlierId === null ? null : await offerOfRevision(tx, earlierId);
  if (earlier === null) return null;
  const { requirementRevisionId } = earlier.stored;
  const requirements = await requirementsOf(tx, found.projectId, systemId, requirementRevisionId);
  if (requirements === null) return null;
  return changesBetween(compare(requirements.body, earlier.offer), compared);
}

/** At the submit, while the revision is still a draft: the requirements in force are kept with it. */
export async function pinOffer(
  tx: TenantTransaction,
  projectId: string,
  revisionId: string,
): Promise<void> {
  const found = await offerOfRevision(tx, revisionId);
  if (found === null) return;
  const requirements = await requirementsOf(tx, projectId, found.stored.systemId, null);
  if (requirements === null) {
    throw new Error(`System ${found.stored.systemId} has no issued requirements.`);
  }
  await pinRequirements(tx, revisionId, requirements.revision.id);
}

/** A new revision starts from what was offered before; its requirements are pinned at its submit. */
export async function copyOffer(
  tx: TenantTransaction,
  from: string,
  to: {
    readonly tenantId: string;
    readonly projectId: string;
    readonly submittalRevisionId: string;
  },
): Promise<void> {
  const found = await offerOfRevision(tx, from);
  if (found !== null) await replaceOffer(tx, to, found.offer);
}
