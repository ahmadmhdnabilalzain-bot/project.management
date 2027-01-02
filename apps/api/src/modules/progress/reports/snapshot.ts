import { type ProgressSnapshot, SNAPSHOT_SCHEMA } from '@pm/contracts';
import { canonicalJson, sha256Hex } from '../../../platform/audit/canonical-json.js';

/** What is sealed, before it is put in its one order. */
export type SnapshotContent = Omit<ProgressSnapshot, 'schema'>;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The claim layer in the order it is hashed in (design §5.3): nodes by path then id, points by
 * scope then date. The order never depends on a query plan, so the stored rows give the same bytes.
 */
export function sealedSnapshot(content: SnapshotContent): ProgressSnapshot {
  return {
    ...content,
    schema: SNAPSHOT_SCHEMA,
    nodes: [...content.nodes].sort(
      (a, b) => byText(a.path, b.path) || byText(a.wbsNodeId, b.wbsNodeId),
    ),
    points: [...content.points].sort(
      (a, b) => byText(a.scopeNodeId, b.scopeNodeId) || byText(a.weekEnding, b.weekEnding),
    ),
  };
}

/** SHA-256 of the canonical JSON (RFC 8785) of the sealed content. */
export function snapshotHash(snapshot: ProgressSnapshot): string {
  return sha256Hex(canonicalJson(snapshot));
}
