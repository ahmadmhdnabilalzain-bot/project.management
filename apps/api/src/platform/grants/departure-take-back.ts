/**
 * What a module takes back when a company leaves a project: records that would otherwise wait for
 * a person of that company forever. A module registers one handler per record type; the removal of
 * a company runs them in its own transaction.
 */
import { Injectable, Module } from '@nestjs/common';
import { asParty, type PartyBinding } from '../database/party-binding.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { asSystemWriter } from './system-writer.js';

/** A record that goes back to its author before it is handed over. */
export interface TakeBackRecord {
  readonly recordType: string;
  readonly recordId: string;
  /** Its number, when it has one. No title and no content: the host holds no grant on it yet. */
  readonly reference: string | null;
}

export interface TakeBack {
  readonly projectId: string;
  readonly recordId: string;
  readonly orgId: string;
  /** The person who removes the company. */
  readonly actorUserId: string;
}

/** A review another company has open on a record of the leaving one. */
export interface OpenReview {
  readonly organisationId: string;
  /** The record's number. A record under review has one. */
  readonly reference: string | null;
}

/** Every method runs in the leaving company's party scope. */
export interface DepartureTakeBack {
  readonly recordType: string;
  list(
    transaction: TenantTransaction,
    orgId: string,
  ): Promise<readonly Omit<TakeBackRecord, 'recordType'>[]>;
  /** The record lock of every path on the record. */
  lock(transaction: TenantTransaction, recordId: string): Promise<void>;
  /** After `lock`: does nothing when the record no longer qualifies. */
  /** False where the record had moved on by itself, so nothing was changed. */
  takeBack(transaction: TenantTransaction, command: TakeBack): Promise<boolean>;
  /** The reviews other companies have open on records of the leaving one, by record number. */
  openReviews(transaction: TenantTransaction, orgId: string): Promise<readonly OpenReview[]>;
}

/** Something of the leaving company that a removal leaves in place: how many, for the host. */
export type LeftBehindCount = (
  transaction: TenantTransaction,
  projectId: string,
  orgId: string,
) => Promise<number>;

export type LeftBehindKind = 'openBlockers' | 'rfisAwaitingAnswer' | 'openInspections';

@Injectable()
export class DepartureTakeBacks {
  private readonly counts = new Map<LeftBehindKind, LeftBehindCount>();
  private readonly handlers = new Map<string, DepartureTakeBack>();

  countAs(kind: LeftBehindKind, count: LeftBehindCount): void {
    this.counts.set(kind, count);
  }

  /**
   * Counted in the leaving company's scope: the host holds no grant on most of what is counted, and
   * only the number leaves this call. Zero when no module counts that kind.
   */
  async leftBehind(
    kind: LeftBehindKind,
    tx: TenantTransaction,
    leaving: PartyBinding,
    projectId: string,
  ): Promise<number> {
    const count = this.counts.get(kind);
    if (count === undefined) return 0;
    return asParty(tx, leaving, (scoped) => count(scoped, projectId, leaving.partyOrgId));
  }

  register(handler: DepartureTakeBack): void {
    this.handlers.set(handler.recordType, handler);
  }

  /**
   * The record numbers each company is reviewing, read in the leaving company's scope. None of
   * these companies receives its records.
   */
  async reviewsOpen(
    tx: TenantTransaction,
    leaving: PartyBinding,
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    if (this.handlers.size === 0) return new Map();
    return asParty(tx, leaving, async (scoped) => {
      const found: OpenReview[] = [];
      for (const handler of this.handlers.values()) {
        found.push(...(await handler.openReviews(scoped, leaving.partyOrgId)));
      }
      return new Map(
        [...Map.groupBy(found, (review) => review.organisationId)].map(([id, reviews]) => [
          id,
          reviews.flatMap((review) => review.reference ?? []).sort(),
        ]),
      );
    });
  }

  async list(tx: TenantTransaction, leaving: PartyBinding): Promise<TakeBackRecord[]> {
    if (this.handlers.size === 0) return [];
    return asParty(tx, leaving, async (scoped) => {
      const found: TakeBackRecord[] = [];
      for (const { recordType, list } of [...this.handlers.values()].map((handler) => ({
        recordType: handler.recordType,
        list: handler.list.bind(handler),
      }))) {
        const records = await list(scoped, leaving.partyOrgId);
        found.push(...records.map((record) => ({ recordType, ...record })));
      }
      return found;
    });
  }

  /** All record locks first, so the caller takes the project's grant lock after them. */
  async lock(
    tx: TenantTransaction,
    leaving: PartyBinding,
    records: readonly TakeBackRecord[],
  ): Promise<void> {
    if (records.length === 0) return;
    await asParty(tx, leaving, async (scoped) => {
      for (const { recordType, recordId } of records) {
        await this.handler(recordType).lock(scoped, recordId);
      }
    });
  }

  async takeBack(
    tx: TenantTransaction,
    leaving: PartyBinding,
    records: readonly TakeBackRecord[],
    by: { readonly projectId: string; readonly actorUserId: string },
  ): Promise<TakeBackRecord[]> {
    if (records.length === 0) return [];
    return asParty(tx, leaving, (scoped) =>
      // A company suspended earlier writes no shared record: this is the server closing its work.
      asSystemWriter(scoped, 'participant_removal', async () => {
        const changed: TakeBackRecord[] = [];
        for (const record of records) {
          const done = await this.handler(record.recordType).takeBack(scoped, {
            ...by,
            recordId: record.recordId,
            orgId: leaving.partyOrgId,
          });
          if (done) changed.push(record);
        }
        return changed;
      }),
    );
  }

  private handler(recordType: string): DepartureTakeBack {
    const handler = this.handlers.get(recordType);
    if (handler === undefined) throw new Error(`Nothing takes back a ${recordType}.`);
    return handler;
  }
}

@Module({ providers: [DepartureTakeBacks], exports: [DepartureTakeBacks] })
export class DepartureTakeBacksModule {}
