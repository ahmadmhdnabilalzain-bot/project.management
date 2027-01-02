/**
 * What a scanned drawing QR code leads to (spec 02 R-34). It is decided exactly as the register
 * decides a read: the same question to the policy, the same database scope and the grant on the
 * revision. A print whose drawing a person can open in the register can be checked by that person.
 * Everyone else, and every unknown code, gets one and the same answer.
 */
import type { DrawingScan, ModuleSwitches } from '@pm/contracts';
import { decide, type DecideOptions } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { securityEvent } from '../../../platform/logging/security-event.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { SeatReader } from '../../platform/notifications/seat-reader.js';
import { notFound } from '../register/drawing.errors.js';
import * as drawings from '../register/drawing.repository.js';
import { registerContext } from '../register/drawing.resource.js';
import { DRAWING_REVISION_RECORD_TYPE } from '../register/drawings.schema.js';
import { findScanTarget, type ScanTarget } from './drawing-qr.repository.js';
import { isScanToken, scanTokenHash } from './scan-token.js';

export interface DrawingScanCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

export interface DrawingScanDependencies {
  readonly database: Pick<Database, 'withTenant' | 'withScope'>;
  readonly seatOf: SeatReader;
  readonly audit: AuditWriter;
  readonly policy: DecideOptions;
  /** The scan's own route belongs to no module, so the drawings' switch is asked here. */
  readonly switches: Pick<ModuleSwitches, 'isResourceEnabled'>;
  readonly logger: { warn(object: Record<string, unknown>, message: string): void };
}

export class DrawingScanService {
  constructor(private readonly deps: DrawingScanDependencies) {}

  async scan(caller: DrawingScanCaller, token: string): Promise<DrawingScan> {
    const found = isScanToken(token) ? await this.locate(caller, token) : undefined;
    const shown = found === undefined ? undefined : await this.open(caller, found);
    if (shown === undefined) {
      // Never the token itself: it opens a drawing to whoever may see it.
      securityEvent(this.deps.logger, 'qr.verification_failed', {
        userId: caller.userId,
        reason: found === undefined ? 'unknown' : 'denied',
      });
      throw notFound();
    }
    return shown;
  }

  /** The code's target and the caller's seat on its project, if they hold one for this company. */
  private locate(caller: DrawingScanCaller, token: string) {
    const { tenantId, userId, orgId } = caller;
    return this.deps.database.withTenant(tenantId, async (tx) => {
      const target = await findScanTarget(tx, scanTokenHash(token));
      if (target === undefined) return undefined;
      const seat = await this.deps.seatOf(tx, { tenantId, userId, projectId: target.projectId });
      return seat?.principal.orgId === orgId ? { target, seat } : { target, seat: undefined };
    });
  }

  private async open(
    caller: DrawingScanCaller,
    { target, seat }: { target: ScanTarget; seat: SeatPrincipal | undefined },
  ): Promise<DrawingScan | undefined> {
    const { projectId, revisionId } = target;
    // A seat is held only on a company that still takes part, which the register asks too.
    if (seat === undefined || !this.mayReadRegister(seat, projectId)) return undefined;
    const { tenantId, userId, orgId } = caller;
    return this.deps.database.withScope({ tenantId, projectId, partyOrgId: orgId }, async (tx) => {
      // Row security shows the revision only to a company that holds a grant on it.
      const [row] = await drawings.selectRevisionWithDrawing(tx, revisionId).limit(1);
      if (row === undefined) return undefined;
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: userId,
        action: 'qr.scanned',
        recordType: DRAWING_REVISION_RECORD_TYPE,
        recordId: revisionId,
        after: { drawingId: row.drawing.id },
      });
      return { projectId, drawingId: row.drawing.id, revisionId };
    });
  }

  /** The register's routes ask this, of the register as a whole: no trade and no area. */
  private mayReadRegister({ principal }: SeatPrincipal, projectId: string): boolean {
    if (!this.deps.switches.isResourceEnabled('drawing')) return false;
    const resource = registerContext(principal, projectId);
    const { policy: options } = this.deps;
    return decide({ principal, permission: 'drawing:view', resource, options }).effect === 'allow';
  }
}
