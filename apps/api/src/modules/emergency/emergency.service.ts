import type {
  CreateEmergencyEntry,
  EmergencyEntryBody,
  EmergencyPlanView,
  EmergencyTarget,
  ReorderEmergencyEntries,
  UpdateEmergencyPlan,
} from '@pm/contracts';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type EmergencyViewer, type Standing, standingOf } from './emergency.access.js';
import { phoneHash, record } from './emergency.audit.js';
import {
  emergencyNotFound,
  planEmpty,
  planExists,
  referenceInvalid,
  reorderIncomplete,
} from './emergency.errors.js';
import type { EntryRow } from './emergency.repository.js';
import { SUGGESTED_LISTS, suggestedExternals } from './emergency.suggestions.js';
import { EmergencyWrites } from './emergency.writes.js';

/** A confirmed plan is looked at again after this long (product default, design section 2.2). */
const REVIEW_DAYS = 90;

/** What a line stores about what it calls; the fields of the other kinds are cleared. */
function targetColumns(target: EmergencyTarget) {
  const none = {
    positionId: null,
    participantId: null,
    contactName: null,
    externalId: null,
    phone: null,
    phoneBasis: null,
  };
  return { ...none, ...target };
}

/**
 * The emergency contact tree (design `docs/design/emergency-contact-tree.md`). Every method runs
 * in the caller's scoped transaction; every write answers with the tree as it then stands.
 */
export class EmergencyService extends EmergencyWrites {
  async view(tx: TenantTransaction, viewer: EmergencyViewer): Promise<EmergencyPlanView> {
    const standing = await standingOf(this.deps.repository, tx, viewer);
    return this.tree(tx, viewer, standing);
  }

  async setUp(tx: TenantTransaction, viewer: EmergencyViewer): Promise<EmergencyPlanView> {
    const standing = await this.assertEditor(tx, viewer);
    const { repository, audit } = this.deps;
    const own = this.ownership(viewer);
    const plan = await repository.insertPlan(tx, own);
    if (plan === undefined) throw planExists();
    const externals = await repository.insertExternals(
      tx,
      suggestedExternals().map((external) => ({ ...own, ...external })),
    );
    await repository.insertEntries(
      tx,
      SUGGESTED_LISTS.flatMap(([emergencyKind, codes]) =>
        codes.map((code, index) => {
          const external = externals.find(({ publicNumberCode }) => publicNumberCode === code);
          if (external === undefined) throw new Error(`No suggested service for ${code}.`);
          return {
            ...own,
            emergencyKind,
            callOrder: index + 1,
            entryKind: 'external',
            externalId: external.id,
            labelEn: external.labelEn,
            labelAr: external.labelAr,
            status: 'suggested',
          };
        }),
      ),
    );
    await record(audit, tx, viewer, 'emergency.plan_changed', 'emergency_plan', plan.id, {
      change: 'set_up',
    });
    return this.tree(tx, viewer, standing);
  }

  async updatePlan(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    expectedRowVersion: number,
    patch: UpdateEmergencyPlan,
  ): Promise<EmergencyPlanView> {
    const { standing, plan } = await this.edit(tx, viewer);
    assertRowVersionMatches(expectedRowVersion, plan.rowVersion);
    this.deps.moneyGuard.checkAll({ ...patch });
    await this.deps.repository.changePlan(tx, plan, {
      ...patch,
      ...this.stamp(viewer),
      changedSinceConfirmation: plan.status === 'confirmed',
    });
    await record(this.deps.audit, tx, viewer, 'emergency.plan_changed', 'emergency_plan', plan.id, {
      change: 'site',
    });
    return this.tree(tx, viewer, standing);
  }

  async confirm(tx: TenantTransaction, viewer: EmergencyViewer): Promise<EmergencyPlanView> {
    const { standing, plan } = await this.edit(tx, viewer);
    const { repository, audit, clock } = this.deps;
    const entries = await repository.entries(tx, viewer.projectId);
    if (entries.length === 0) throw planEmpty();
    for (const entry of entries.filter(({ status }) => status === 'suggested')) {
      await repository.changeEntry(tx, entry, { status: 'active', ...this.stamp(viewer) });
    }
    const now = clock.now();
    const nextReviewOn = addDays(dubaiDateOf(now), REVIEW_DAYS);
    await repository.changePlan(tx, plan, {
      status: 'confirmed',
      confirmedAt: now,
      confirmedBy: viewer.principal.userId,
      nextReviewOn,
      changedSinceConfirmation: false,
      ...this.stamp(viewer),
    });
    await record(audit, tx, viewer, 'emergency.plan_confirmed', 'emergency_plan', plan.id, {
      nextReviewOn,
    });
    return this.tree(tx, viewer, standing);
  }

  async createEntry(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    input: CreateEmergencyEntry,
  ): Promise<EmergencyPlanView> {
    const { standing, plan } = await this.edit(tx, viewer);
    const { repository, audit } = this.deps;
    const { target, ...words } = input;
    this.assertWords(words);
    await this.assertTarget(tx, viewer, standing, target);
    const last = await repository.lastOrder(tx, viewer.projectId, input.emergencyKind);
    const [entry] = await repository.insertEntries(tx, [
      { ...this.ownership(viewer), ...words, ...targetColumns(target), callOrder: last + 1 },
    ]);
    if (entry === undefined) throw new Error('The line was not written.');
    await this.markChanged(tx, viewer, plan);
    await record(audit, tx, viewer, 'emergency.entry_created', 'emergency_entry', entry.id, {
      emergencyKind: entry.emergencyKind,
      phoneSha256: phoneHash(entry.phone),
    });
    return this.tree(tx, viewer, standing);
  }

  async updateEntry(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    entryId: string,
    expectedRowVersion: number,
    input: EmergencyEntryBody,
  ): Promise<EmergencyPlanView> {
    const { standing, plan } = await this.edit(tx, viewer);
    const entry = await this.entry(tx, viewer, entryId);
    assertRowVersionMatches(expectedRowVersion, entry.rowVersion);
    const { target, ...words } = input;
    this.assertWords(words);
    await this.assertTarget(tx, viewer, standing, target);
    const columns = targetColumns(target);
    await this.deps.repository.changeEntry(tx, entry, {
      ...words,
      ...columns,
      ...this.stamp(viewer),
    });
    await this.markChanged(tx, viewer, plan);
    await record(
      this.deps.audit,
      tx,
      viewer,
      'emergency.entry_changed',
      'emergency_entry',
      entryId,
      {
        rowVersion: entry.rowVersion + 1,
        ...(columns.phone === entry.phone
          ? {}
          : {
              phoneSha256Before: phoneHash(entry.phone),
              phoneSha256After: phoneHash(columns.phone),
            }),
      },
    );
    return this.tree(tx, viewer, standing);
  }

  async retireEntry(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    entryId: string,
    reason: string,
  ): Promise<EmergencyPlanView> {
    const { standing, plan } = await this.edit(tx, viewer);
    const entry = await this.entry(tx, viewer, entryId);
    this.deps.moneyGuard.checkAll({ reason });
    await this.deps.repository.changeEntry(tx, entry, {
      status: 'retired',
      retiredReason: reason,
      ...this.stamp(viewer),
    });
    await this.markChanged(tx, viewer, plan);
    await record(
      this.deps.audit,
      tx,
      viewer,
      'emergency.entry_retired',
      'emergency_entry',
      entryId,
    );
    return this.tree(tx, viewer, standing);
  }

  async reorder(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    { emergencyKind, entryIds }: ReorderEmergencyEntries,
  ): Promise<EmergencyPlanView> {
    const { standing, plan } = await this.edit(tx, viewer);
    const { repository, audit } = this.deps;
    const onList = (await repository.entries(tx, viewer.projectId)).filter(
      (entry) => entry.emergencyKind === emergencyKind,
    );
    const named = new Set(entryIds);
    const whole =
      named.size === entryIds.length &&
      onList.length === entryIds.length &&
      onList.every(({ id }) => named.has(id));
    if (!whole) throw reorderIncomplete();
    await repository.reorder(tx, entryIds, this.stamp(viewer));
    await this.markChanged(tx, viewer, plan);
    await record(audit, tx, viewer, 'emergency.reordered', 'emergency_plan', plan.id, {
      emergencyKind,
      entryIds,
    });
    return this.tree(tx, viewer, standing);
  }

  private async entry(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    id: string,
  ): Promise<EntryRow> {
    const entries = await this.deps.repository.entries(tx, viewer.projectId);
    const entry = entries.find((one) => one.id === id);
    if (entry === undefined) throw emergencyNotFound();
    return entry;
  }

  private async assertTarget(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    standing: Standing,
    target: EmergencyTarget,
  ): Promise<void> {
    if (target.entryKind === 'position') {
      const seats = await this.deps.chart.seats(tx, viewer.projectId);
      if (!seats.some(({ id }) => id === target.positionId)) throw referenceInvalid('positionId');
      return;
    }
    if (target.entryKind === 'named_contact') {
      this.deps.moneyGuard.checkAll({ contactName: target.contactName });
      if (!standing.companies.some((one) => one.participantId === target.participantId)) {
        throw referenceInvalid('participantId');
      }
      return;
    }
    const externals = await this.deps.repository.externals(tx, viewer.projectId);
    if (!externals.some(({ id }) => id === target.externalId)) throw referenceInvalid('externalId');
  }
}
