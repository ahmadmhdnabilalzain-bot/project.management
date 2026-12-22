import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Row security trusts the party settings of a request scope as they come, so the code that may
 * bind them is a reviewed list. Adding a file here is a security decision: say why.
 */
const SOURCE = fileURLToPath(new URL('../../', import.meta.url));

const WITH_SCOPE_CALLERS = [
  // The mechanism itself.
  'platform/database/database.ts',
  'platform/database/scope-transaction.ts',
  'platform/database/tenant-transaction.ts',
  // Tenant and project of the route; writes add the acting organisation (see below).
  'modules/attendance-devices/attendance-device.service.ts',
  // System contexts: device ingest, a job, the timer sweeper. No user, so no party binding.
  'modules/attendance-devices/attendance-ingest.service.ts',
  // Device ingest while attendance is off: reads the one device its key names, writes nothing.
  'modules/attendance-devices/disabled-ingest.service.ts',
  'modules/attendance-devices/ingest-audit.ts',
  'modules/authority-approvals/refresh-requirements.job.ts',
  // Submittals, class GRT: tenant and project of the route, and the principal's organisation.
  'modules/document-control/submittals/submittal-draft.service.ts',
  // One person's feed: binds the principal's organisation and own user key (see below).
  'modules/platform/notifications/feed/notification-feed.ts',
  'modules/platform/workflow/timer-sweeper.ts',
  // An event consumer: tenant and project of the verified envelope. No user, so no party binding.
  'platform/events/consumers/run-consumer.ts',
  // A project command's transaction: tenant, project and party exactly as its caller passed them.
  'platform/idempotency/idempotency.service.ts',
  // Tenant and project of the route, no party binding. Changing and previewing a pattern check
  // first that the caller's organisation is the project's main contractor.
  'platform/numbering/numbering-scheme.service.ts',
];

const PARTY_BINDING_FILES = [
  'modules/auth-session/domain/participation.ts', // the factory
  'platform/database/scope-transaction.ts',
  // Binds the organisation of the principal the factory built, never one from the request.
  'modules/attendance-devices/attendance-device.service.ts',
  // Binds the organisation of the authenticated principal, nothing from the request: on reads
  // and edits directly, on create through the idempotency transaction.
  'modules/document-control/submittals/submittal-draft.service.ts',
  'modules/document-control/submittals/submittal.commands.ts',
  // Passes on the scope its caller built, so a create and its key commit together.
  'platform/idempotency/idempotency.service.ts',
  // Binds the organisation and user of the authenticated principal, nothing from the request.
  'modules/platform/notifications/feed/notification-feed.ts',
  // The engine's own columns and the scope it is handed; it takes no scope from a caller's input.
  'modules/platform/workflow/service-support.ts',
  'modules/platform/workflow/persistence/schema/timer-tables.ts',
  'modules/platform/workflow/persistence/row-writers.ts',
  'modules/platform/workflow/persistence/instance-repository.ts',
  'modules/platform/workflow/timer-sweeper.ts',
];

function filesMatching(pattern: RegExp): string[] {
  return readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !/\.test(-support)?\.ts$/.test(name))
    .filter((name) => pattern.test(readFileSync(join(SOURCE, name), 'utf8')))
    .map((name) => relative(SOURCE, join(SOURCE, name)).replaceAll('\\', '/'))
    .sort();
}

describe('who may bind a request scope', () => {
  it('only reviewed files open a scoped transaction', () => {
    expect(filesMatching(/\bwithScope(<[^(]*)?\(/)).toEqual([...WITH_SCOPE_CALLERS].sort());
  });

  it('only the factory and the engine name the party bindings', () => {
    expect(filesMatching(/\b(partyOrgId|principalKeys)\b/)).toEqual(
      [...PARTY_BINDING_FILES].sort(),
    );
  });
});
