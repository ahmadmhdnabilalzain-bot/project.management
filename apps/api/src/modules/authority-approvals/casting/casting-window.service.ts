/**
 * Opens a casting window when an inspection passes, and records the pour (authority design §2.6.5,
 * AA-9). The window warns: nothing here refuses a pour, however late.
 */
import type { CastingWindow, CastingWindowCast } from '@pm/contracts';
import { CASTING_WINDOW_KEY, castingWindowEntrySchema, type RuleRegistry } from '@pm/rules';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { assertRowVersionMatches, StaleVersionError } from '../../../platform/concurrency/index.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import {
  castAfter,
  type StoredWindowStatus,
  windowEnd,
  windowState,
} from '../domain/casting-window.js';
import { mayRun } from '../inspections/inspection.access.js';
import type { VisitRow } from '../inspections/inspection.repository.js';
import type { Caller } from '../register/authority.access.js';
import { forbidden, notOpen, requirementNotFound } from '../register/authority.errors.js';
import { jurisdictionOf } from '../register/authority-profile.service.js';
import type { AuthorityRegisterRepository } from '../register/authority-register.repository.js';
import type { CastingWindowRepository, ListedWindow } from './casting-window.repository.js';

export const WINDOW_RECORD_TYPE = 'casting_window';

const PASSES: ReadonlySet<string> = new Set(['passed', 'passed_with_comments']);

export interface CastingWindowDependencies {
  readonly windows: CastingWindowRepository;
  readonly register: Pick<AuthorityRegisterRepository, 'profile'>;
  readonly registry: Pick<RuleRegistry, 'list'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface WindowPage {
  readonly items: CastingWindow[];
  readonly next: InstantPosition | null;
}

const castOnInvalid = (message: string) =>
  new RequestValidationError([{ path: 'castOn', message }]);

export class CastingWindowService {
  constructor(private readonly deps: CastingWindowDependencies) {}

  /** Called with each recorded result, in its transaction. */
  async resultRecorded(
    tx: TenantTransaction,
    caller: Caller,
    visit: VisitRow,
    recorded: { readonly result: string; readonly at: Date },
  ): Promise<void> {
    if (!PASSES.has(recorded.result)) return;
    const rule = await this.ruleFor(tx, caller.projectId, recorded.at);
    if (rule?.entry.inspectionTypes.includes(visit.inspectionType) !== true) return;

    const { windows, audit } = this.deps;
    const { principal, projectId } = caller;
    const id = randomUUID();
    const element = {
      projectId,
      locationNodeId: visit.locationNodeId,
      wbsNodeId: visit.wbsNodeId,
    };
    const earlier = await windows.openOf(tx, element);
    if (earlier !== null) {
      await windows.update(tx, earlier.id, {
        status: 'superseded',
        supersededByWindowId: id,
        updatedBy: principal.userId,
      });
    }
    try {
      await windows.insert(tx, {
        ...element,
        ...rule.pin,
        id,
        tenantId: principal.tenantId,
        inspectionId: visit.id,
        validFrom: recorded.at,
        validUntil: windowEnd(recorded.at, rule.entry.days),
        windowDays: rule.entry.days,
        status: 'open',
        updatedBy: principal.userId,
      });
    } catch (error) {
      // Another result for the same element got there between the read and the insert.
      if (isUniqueViolation(error, 'casting_windows_one_open_uq'))
        throw new StaleVersionError(0, 1);
      throw error;
    }
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'casting_window.opened',
      recordType: WINDOW_RECORD_TYPE,
      recordId: id,
      after: { inspectionId: visit.id, days: rule.entry.days, supersedes: earlier?.id ?? null },
    });
  }

  async list(
    tx: TenantTransaction,
    caller: Caller,
    page: { readonly limit: number; readonly after?: InstantPosition },
  ): Promise<WindowPage> {
    const rows = await this.deps.windows.list(tx, caller.projectId, page);
    const shown = rows.slice(0, page.limit);
    const last = rows.length > page.limit ? shown.at(-1) : undefined;
    return {
      items: shown.map((row) => this.toView(caller, row)),
      next: last === undefined ? null : { at: last.at, id: last.window.id },
    };
  }

  async recordCast(
    tx: TenantTransaction,
    caller: Caller,
    change: { readonly id: string; readonly expectedRowVersion: number },
    input: CastingWindowCast,
  ): Promise<CastingWindow> {
    const { windows, audit, clock } = this.deps;
    const { principal, projectId } = caller;
    const window = await windows.find(tx, projectId, change.id, { lock: true });
    if (window === null) throw requirementNotFound();
    const [listed] = await windows.list(tx, projectId, { limit: 1, id: window.id });
    if (listed === undefined || !mayRun(caller, listed)) throw forbidden();
    assertRowVersionMatches(change.expectedRowVersion, window.rowVersion);
    if (window.status !== 'open') throw notOpen();
    if (input.castOn > dubaiDateOf(clock.now())) {
      throw castOnInvalid('The pour cannot be in the future.');
    }
    if (input.castOn < dubaiDateOf(window.validFrom)) {
      throw castOnInvalid('The pour cannot be before the inspection passed.');
    }
    const castAfterWindow = castAfter(input.castOn, window.validUntil);
    await windows.update(tx, window.id, {
      status: 'cast',
      castOn: input.castOn,
      castAfterWindow,
      updatedBy: principal.userId,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'casting_window.cast_recorded',
      recordType: WINDOW_RECORD_TYPE,
      recordId: window.id,
      after: { castOn: input.castOn, castAfterWindow },
    });
    const [saved] = await windows.list(tx, projectId, { limit: 1, id: window.id });
    if (saved === undefined) throw new Error('A window just written cannot be read back.');
    return this.toView(caller, saved);
  }

  /** No profile or no entry for the jurisdiction means no window (AC-AA-25). */
  private async ruleFor(tx: TenantTransaction, projectId: string, at: Date) {
    const profile = await this.deps.register.profile(tx, projectId);
    if (profile === null) return null;
    const query = { jurisdiction: jurisdictionOf(profile), at: dubaiDateOf(at) };
    const rule = this.deps.registry
      .list('authority.clock', query)
      .find((one) => one.key === CASTING_WINDOW_KEY);
    if (rule === undefined) return null;
    const value = rule.value.type === 'parameters' ? rule.value.value : undefined;
    return {
      entry: castingWindowEntrySchema.parse(value),
      pin: {
        packId: rule.pack.pack_id,
        packVersion: rule.pack.version,
        packContentHash: rule.pack.content_hash,
      },
    };
  }

  private toView(caller: Caller, listed: ListedWindow): CastingWindow {
    const { window, inspectionRef } = listed;
    const now = this.deps.clock.now();
    return {
      id: window.id,
      inspectionId: window.inspectionId,
      inspectionRef,
      locationNodeId: window.locationNodeId,
      wbsNodeId: window.wbsNodeId,
      validFrom: window.validFrom.toISOString(),
      validUntil: window.validUntil.toISOString(),
      windowDays: window.windowDays,
      state: windowState(window.status as StoredWindowStatus, window.validUntil, now),
      castOn: window.castOn,
      castAfterWindow: window.castAfterWindow,
      rowVersion: window.rowVersion,
      mayRecordCast: window.status === 'open' && mayRun(caller, listed),
    };
  }
}
