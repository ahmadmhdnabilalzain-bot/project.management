/**
 * The nightly verification of chat's hash chains (ADR-0020 D2, threat C-T5). It reads as
 * `pm_auditor`, which can change nothing, and it never repairs: a broken chain is counted, logged
 * with its place and no word of its messages, recorded, and stays for a person (runbook
 * `chat-chain-verification.md`).
 */
import { metrics } from '@opentelemetry/api';
import { sql } from 'drizzle-orm';
import { chatChainChecks } from '../../../platform/database/schema/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { KeyPort } from '../../../platform/crypto/key-port.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { defineJob, type JobContext } from '../../../platform/jobs/define-job.js';
import {
  createCounter,
  type TypedCounter,
} from '../../../platform/telemetry/metrics/instruments.js';
import { ChatKeys } from '../chat.keys.js';
import { checkChain, type ChainCheckDependencies, type ChainOutcome } from './chain-check.js';
import { CHAIN_SOURCES, type ChainSource, dueChains } from './chain-sources.js';

export const CHAT_CHAIN_JOB = 'chat.chain-verification';

const HOUR_MS = 3_600_000;
const BATCH = { chains: 50, entries: 500 } as const;

export class ChatChainFailedError extends Error {
  readonly code = 'CHAT_CHAIN_FAILED';

  constructor(broken: number, errors: number) {
    super(
      `${String(broken)} chat chain(s) failed their verification and ${String(errors)} could not be read.`,
    );
    this.name = 'ChatChainFailedError';
  }
}

export interface ChatChainDependencies {
  /** The worker's own login: reads the wrapped key and records what was checked. */
  readonly database: Database;
  /** The `pm_auditor` login: reads the chains. */
  readonly auditor: Database;
  readonly keys: KeyPort;
  readonly logger: EventLogger;
  readonly failures?: TypedCounter<'pm.chat.chain.verify.failures'>;
  readonly batch?: { readonly chains: number; readonly entries: number };
  readonly now?: () => Date;
}

export interface ChatChainSummary extends Record<string, number> {
  checked: number;
  entries: number;
  broken: number;
  errors: number;
}

async function record(
  database: Database,
  tenantId: string,
  source: ChainSource,
  chainId: string,
  { entries, fault }: ChainOutcome,
  checkedAt: Date,
): Promise<void> {
  const found = {
    chainKind: source.kind,
    checkedAt,
    entries,
    fault: fault?.kind ?? null,
    faultChainNo: fault?.chainNo ?? null,
    faultMessageId: fault?.messageId ?? null,
  };
  await database.withTenant(tenantId, (tx) =>
    tx
      .insert(chatChainChecks)
      .values({ tenantId, chainId, ...found })
      .onConflictDoUpdate({
        target: [chatChainChecks.tenantId, chatChainChecks.chainId],
        set: found,
      }),
  );
}

/** One chain: verified, recorded and, when it is broken, raised. */
async function verifyOne(
  { database, logger, failures, now = () => new Date() }: ChatChainDependencies,
  check: ChainCheckDependencies,
  source: ChainSource,
  chainId: string,
  summary: ChatChainSummary,
): Promise<void> {
  const outcome = await checkChain(check, source, chainId);
  await record(database, check.tenantId, source, chainId, outcome, now());
  summary.checked += 1;
  summary.entries += outcome.entries;
  const { fault } = outcome;
  if (fault === null) return;
  summary.broken += 1;
  failures?.add(1, { 'pm.chat.fault': fault.kind });
  logger.error(
    {
      event: 'chat.chain.failed',
      code: 'CHAT_CHAIN_FAILED',
      tenantId: check.tenantId,
      chainKind: source.kind,
      chainId,
      fault: fault.kind,
      chainNo: fault.chainNo,
      messageId: fault.messageId,
    },
    'a chat chain failed its verification: see the runbook chat-chain-verification.md',
  );
}

async function verifySource(
  dependencies: ChatChainDependencies,
  check: ChainCheckDependencies,
  source: ChainSource,
  run: { readonly startedAt: Date; readonly signal: AbortSignal },
  summary: ChatChainSummary,
): Promise<void> {
  const { auditor, logger, batch = BATCH } = dependencies;
  /** A chain that cannot be read is not recorded, so it must not be offered again in this run. */
  const unreadable: string[] = [];
  /** Asked anew each time: the signal changes between two chains. */
  const stopped = (): boolean => run.signal.aborted;
  while (!stopped()) {
    const due = await auditor.withTenant(check.tenantId, (tx) =>
      dueChains(tx, source, run.startedAt, unreadable, batch.chains),
    );
    if (due.length === 0) return;
    for (const chainId of due) {
      if (stopped()) return;
      try {
        await verifyOne(dependencies, check, source, chainId, summary);
      } catch (error) {
        unreadable.push(chainId);
        summary.errors += 1;
        logger.error(
          { err: error, code: 'CHAT_CHAIN_UNREADABLE', chainKind: source.kind, chainId },
          'a chat chain could not be verified',
        );
      }
    }
  }
}

export async function verifyChatChains(
  dependencies: ChatChainDependencies,
  signal: JobContext['signal'],
): Promise<ChatChainSummary> {
  const { database, auditor, keys, logger, batch = BATCH, now = () => new Date() } = dependencies;
  const summary: ChatChainSummary = { checked: 0, entries: 0, broken: 0, errors: 0 };
  const startedAt = now();
  const found = await auditor.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  const tenantId = found.rows[0]?.id ?? null;
  if (tenantId === null) {
    logger.warn({ job: CHAT_CHAIN_JOB }, 'no single tenant: no chat chain verified');
    return summary;
  }
  const key = await database.withTenant(tenantId, (tx) =>
    new ChatKeys(keys).existing(tx, tenantId),
  );
  const check = { auditor, tenantId, key, batch: batch.entries };
  for (const source of CHAIN_SOURCES) {
    await verifySource(dependencies, check, source, { startedAt, signal }, summary);
  }
  if (signal.aborted) {
    logger.warn(
      { code: 'CHAT_CHAIN_VERIFICATION_STOPPED', ...summary },
      'stopped before the end: the chains left over come first next time',
    );
  }
  return summary;
}

export const chatChainJob = defineJob({
  name: CHAT_CHAIN_JOB,
  module: 'chat',
  everyMs: 24 * HOUR_MS,
  timeLimitMs: 6 * HOUR_MS,
  usesAuditLogin: true,
  create: ({ database, audit, keys, logger }) => {
    if (audit === undefined || 'unavailable' in audit) {
      return { unavailable: audit?.unavailable ?? 'this process has no audit login' };
    }
    if (keys === undefined || keys === null) {
      return { unavailable: 'this process has no key provider (CRYPTO_KEY_PROVIDER)' };
    }
    const failures = createCounter(metrics.getMeter('pm.chat'), 'pm.chat.chain.verify.failures');
    const dependencies = { database, auditor: audit.database, keys, logger, failures };
    return {
      run: async ({ signal }) => {
        const summary = await verifyChatChains(dependencies, signal);
        if (summary.broken > 0 || summary.errors > 0) {
          throw new ChatChainFailedError(summary.broken, summary.errors);
        }
        return summary;
      },
    };
  },
});
