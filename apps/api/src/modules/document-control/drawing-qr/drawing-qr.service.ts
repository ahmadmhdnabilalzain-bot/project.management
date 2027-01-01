/**
 * What a scanned drawing QR code leads to (spec 02 R-34). It answers only a signed-in person whose
 * role and scope let them view that revision now, by the same grant the register reads. Everyone
 * else, and every unknown code, gets one and the same answer.
 */
import type { DrawingScan } from '@pm/contracts';
import { decide, type DecideOptions, type Permission } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { securityEvent } from '../../../platform/logging/security-event.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { SeatReader } from '../../platform/notifications/seat-reader.js';
import { notFound } from '../register/drawing.errors.js';
import * as drawings from '../register/drawing.repository.js';
import { revisionContext } from '../register/drawing.resource.js';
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
  readonly logger: { warn(object: Record<string, unknown>, message: string): void };
}

/** Both are needed: one to use a QR code, one to see the drawing it names. */
const NEEDED: readonly Permission[] = ['qr_code:scan', 'drawing:view'];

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
    if (seat === undefined) return undefined;
    const { projectId, revisionId } = target;
    return this.deps.database.withScope(seat.scope, async (tx) => {
      // Row security shows the revision only to a company that holds a grant on it.
      const [row] = await drawings.selectRevisionWithDrawing(tx, revisionId).limit(1);
      const context = await revisionContext(tx, { projectId }, revisionId);
      if (row === undefined || context === undefined) return undefined;
      const resource = { ...context, assignedOrgId: caller.orgId };
      const may = NEEDED.every(
        (permission) =>
          decide({ principal: seat.principal, permission, resource, options: this.deps.policy })
            .effect === 'allow',
      );
      if (!may) return undefined;
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'qr.scanned',
        recordType: DRAWING_REVISION_RECORD_TYPE,
        recordId: revisionId,
        after: { drawingId: row.drawing.id },
      });
      return { projectId, drawingId: row.drawing.id, revisionId };
    });
  }
}
