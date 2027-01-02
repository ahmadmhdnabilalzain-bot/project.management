/** The programme's next weeks, with the blockers the caller may see on them. */
import type { LookAhead } from '@pm/contracts';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Blockers, BlockerViewer } from '../blockers/index.js';
import { heldByOthers } from './held.queries.js';
import { lookAhead, windowEnd } from './look-ahead.js';
import type { ProgrammeCaller, ProgrammeService } from './programme.service.js';

export class LookAheadService {
  constructor(
    private readonly deps: {
      readonly programmes: ProgrammeService;
      readonly blockers: Blockers;
      readonly clock: Clock;
    },
  ) {}

  async get(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    viewer: BlockerViewer,
    weeks: number,
  ): Promise<LookAhead> {
    const { programmes, blockers, clock } = this.deps;
    const programme = await programmes.get(tx, caller, viewer.projectId);
    const from = programme.dataDate ?? dubaiDateOf(clock.now());
    const to = windowEnd(from, weeks);
    const due = programme.activities.filter((a) => a.status !== 'done' && a.earlyStart <= to);
    const open = await blockers.openOnWork(tx, viewer, [...new Set(due.map((a) => a.wbsNodeId))]);
    const held = programme.isOwnCompanyView ? await heldByOthers(tx, viewer.projectId) : undefined;
    return lookAhead({
      programme,
      from,
      weeks,
      blockers: open,
      ...(held === undefined ? {} : { heldByOthers: held }),
    });
  }
}
