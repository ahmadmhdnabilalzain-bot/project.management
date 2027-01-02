/**
 * Whether hints may be made at all (design 5.1, gates 1 to 3 and 8). Asked when a run is requested,
 * again when it runs and again when a hint is read, because a switch can move between them.
 */
import { and, eq } from 'drizzle-orm';
import {
  aiFeatureSettings,
  aiProjectFeatureSettings,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ClientSector } from '../../assistant/gate.js';
import type { CodeCorpusPort } from '../corpus/code-corpus.port.js';
import { HINTS } from '../hints.feature.js';
import type { HintStops } from '../monitoring/stops.js';
import type { HintReviewPort } from '../review/hint-review.port.js';

export interface HintGateDependencies {
  readonly sector: ClientSector;
  readonly stops: HintStops;
  readonly corpus: CodeCorpusPort;
  readonly model: Pick<HintReviewPort, 'processingLocation'>;
}

export const MAX_HINT_FILE_BYTES = 100 * 1024 * 1024;

export async function hintsAreOn(
  tx: TenantTransaction,
  deps: HintGateDependencies,
  projectId: string,
): Promise<boolean> {
  if (deps.stops.all) return false;
  // No outside model, no real clause text: both wait for decisions that have not been taken.
  if (deps.sector !== 'commercial') return false;
  if (deps.model.processingLocation !== 'in_process') return false;
  if (deps.corpus.kind !== 'invented') return false;
  const [tenant] = await tx
    .select({
      enabled: aiFeatureSettings.enabled,
      statementVersion: aiFeatureSettings.statementVersion,
    })
    .from(aiFeatureSettings)
    .where(eq(aiFeatureSettings.feature, HINTS.feature));
  if (tenant?.enabled !== true || tenant.statementVersion !== HINTS.statementVersion) return false;
  const [project] = await tx
    .select({ enabled: aiProjectFeatureSettings.enabled })
    .from(aiProjectFeatureSettings)
    .where(
      and(
        eq(aiProjectFeatureSettings.feature, HINTS.feature),
        eq(aiProjectFeatureSettings.projectId, projectId),
      ),
    );
  return project?.enabled === true;
}
