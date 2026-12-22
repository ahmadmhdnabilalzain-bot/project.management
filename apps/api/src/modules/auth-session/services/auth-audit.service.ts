import { storeKeys } from '../domain/keys.js';
import {
  type AuthAuditEvent,
  type AuthAuditSink,
  TENANT_CHAIN_EVENTS,
  type TenantAuditChain,
  UNAUTHENTICATED_EVENTS,
} from '../ports/auth-audit.port.js';
import type { SessionStore } from '../ports/session-store.port.js';

const WINDOW_MS = 60_000;
/** Most address-and-event pairs whose suppressed count is kept; the oldest is dropped beyond it. */
export const MAX_SUPPRESSED_TALLIES = 10_000;

/**
 * Emits auth events. Events an unauthenticated caller can trigger are written at most
 * once per address, event and minute (ADR-0011 D11); the next one that is written
 * reports how many were suppressed. A store failure never blocks or hides the event:
 * it is written uncapped, because losing an audit record is worse than a repeat.
 */
export class AuthAuditService {
  /** Suppressed counts, kept per process: the cap is a flood guard, not an exact meter. */
  private readonly suppressed = new Map<string, number>();

  constructor(
    private readonly sink: AuthAuditSink,
    private readonly store: SessionStore,
    private readonly now: () => number = () => Date.now(),
    private readonly chain?: TenantAuditChain,
    private readonly onChainFailure: (error: unknown, event: AuthAuditEvent) => void = () =>
      undefined,
  ) {}

  /** Records an event that evidence will point to. `true` only when it is in the tenant chain. */
  async recordEvidence(event: AuthAuditEvent): Promise<boolean> {
    this.sink.record(event);
    return this.appendToTenantChain(event);
  }

  async record(event: AuthAuditEvent): Promise<void> {
    if (!UNAUTHENTICATED_EVENTS.has(event.name)) {
      this.sink.record(event);
      await this.appendToTenantChain(event);
      return;
    }
    const windowIndex = Math.floor(this.now() / WINDOW_MS);
    const key = storeKeys.auditCap(event.name, event.ipHash, windowIndex);
    const tally = `${event.name}:${event.ipHash}`;
    try {
      const count = await this.store.incrementWindow(key, (windowIndex + 2) * WINDOW_MS);
      if (count > 1) {
        this.countSuppressed(tally);
        return;
      }
    } catch {
      this.sink.record(event);
      return;
    }
    const repeats = this.suppressed.get(tally);
    this.suppressed.delete(tally);
    this.sink.record(repeats === undefined ? event : { ...event, repeatCount: repeats });
  }

  private countSuppressed(tally: string): void {
    const count = this.suppressed.get(tally);
    if (count === undefined && this.suppressed.size >= MAX_SUPPRESSED_TALLIES) {
      const oldest = this.suppressed.keys().next();
      if (oldest.done !== true) {
        this.suppressed.delete(oldest.value);
      }
    }
    this.suppressed.set(tally, (count ?? 0) + 1);
  }

  /** Once a tenant is known the event also goes to its audit chain. A failure is reported, never silent. */
  private async appendToTenantChain(event: AuthAuditEvent): Promise<boolean> {
    if (
      this.chain === undefined ||
      event.tenantId === undefined ||
      event.tenantId === null ||
      !TENANT_CHAIN_EVENTS.has(event.name)
    ) {
      return false;
    }
    try {
      await this.chain.record(event.tenantId, event);
      return true;
    } catch (error) {
      this.onChainFailure(error, event);
      return false;
    }
  }
}
