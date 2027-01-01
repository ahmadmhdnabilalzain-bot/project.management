import type {
  MeetingActionDetailResponse,
  MeetingDetailResponse,
  MeetingSeriesResponse,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  DEFAULT_IDEMPOTENCY_OPTIONS,
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import { MeetingConflictError } from '../site.errors.js';
import type { MeetingDetail } from './meeting-reader.js';
import { toDetail } from './meeting-view.js';
import type { MeetingService } from './meeting.service.js';

export interface MeetingCommand {
  readonly principal: Principal;
  readonly projectId: string;
  readonly routeTemplate: string;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: unknown;
  readonly status: 200 | 201;
  /** Logged once the change is committed: never for a replay or a rolled back transaction. */
  readonly committed?: string;
}

/** What a command on minutes answers with: read after the commit, with the row version if any. */
export interface MinutesAnswer<Body> {
  readonly read: () => Promise<Body>;
  readonly versionOf?: (body: Body) => number | undefined;
}

export interface MeetingCommandResponse<Body = MeetingDetailResponse> {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Body;
}

/** Kept instead of an answer too large to store: a repeat then reads the meeting again. */
interface Pointer {
  readonly readAgain: string;
}

const isPointer = (body: unknown): body is Pointer =>
  typeof body === 'object' && body !== null && 'readAgain' in body;

const answerOf = (detail: MeetingDetail) => ({
  body: toDetail(detail),
  etag: formatRowVersionEtag(detail.meeting.rowVersion),
});

/** What the database refused because another request got there first. */
function conflictOf(error: unknown): unknown {
  if (isUniqueViolation(error, 'meeting_series_code_uq')) {
    return MeetingConflictError.codeTaken(error);
  }
  if (isUniqueViolation(error, 'meetings_occurrence_uq')) {
    return new MeetingConflictError('The series already has a meeting on that date.', error);
  }
  return error;
}

/**
 * Every POST on meetings runs once per `Idempotency-Key` (docs/api/conventions.md section 4). The
 * key row and the change commit together, in the scope of the caller's company, so two companies
 * never share a stored answer.
 */
export class MeetingCommands {
  constructor(
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly meetings: Pick<MeetingService, 'get'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async run(
    command: MeetingCommand,
    work: (tx: TenantTransaction) => Promise<MeetingDetail>,
    authorise: (tx: TenantTransaction) => Promise<unknown>,
  ): Promise<MeetingCommandResponse> {
    const { principal, projectId } = command;
    let fresh: ReturnType<typeof answerOf> | undefined;
    const result = await this.once(
      command,
      async (tx) => {
        fresh = answerOf(await work(tx));
        const size = Buffer.byteLength(JSON.stringify(fresh.body), 'utf8');
        return {
          status: command.status,
          headers: { etag: fresh.etag, 'content-type': 'application/json' },
          body:
            size > DEFAULT_IDEMPOTENCY_OPTIONS.maxBodyBytes
              ? { readAgain: fresh.body.id }
              : fresh.body,
        };
      },
      authorise,
    );
    const { status, body } = result.response;
    const replayed = result.replayed ? { 'idempotent-replayed': 'true' } : {};
    if (fresh !== undefined && !result.replayed) {
      if (command.committed !== undefined) {
        this.logger.info({ projectId, meetingId: fresh.body.id }, command.committed);
      }
      return { status, headers: { etag: fresh.etag }, body: fresh.body };
    }
    if (isPointer(body)) {
      const now = answerOf(await this.meetings.get(principal, projectId, body.readAgain));
      return { status, headers: { etag: now.etag, ...replayed }, body: now.body };
    }
    return {
      status,
      headers: { ...result.response.headers, ...replayed },
      body: body as MeetingDetailResponse,
    };
  }

  /** A command on a series. Its answer is small, so it is always stored whole. */
  async runOnSeries(
    command: MeetingCommand,
    work: (tx: TenantTransaction) => Promise<MeetingSeriesResponse>,
    authorise: (tx: TenantTransaction) => Promise<unknown>,
  ): Promise<MeetingCommandResponse<MeetingSeriesResponse>> {
    const result = await this.once(
      command,
      async (tx) => {
        const body = await work(tx);
        const etag = formatRowVersionEtag(body.rowVersion);
        return {
          status: command.status,
          headers: { etag, 'content-type': 'application/json' },
          body,
        };
      },
      authorise,
    );
    const { status, headers } = result.response;
    const body = result.response.body as MeetingSeriesResponse;
    if (result.replayed) {
      return { status, headers: { ...headers, 'idempotent-replayed': 'true' }, body };
    }
    if (command.committed !== undefined) {
      const { projectId } = command;
      this.logger.info({ projectId, meetingSeriesId: body.id }, command.committed);
    }
    return { status, headers: { etag: formatRowVersionEtag(body.rowVersion) }, body };
  }

  /**
   * A command on issued or draft minutes. They can outgrow the store of repeated requests, so only
   * a pointer is stored and the answer is read again after the commit, within the caller's own
   * rights, for the first request and for a repeat.
   */
  async runOnMinutes<Body>(
    command: MeetingCommand,
    work: (tx: TenantTransaction) => Promise<unknown>,
    authorise: (tx: TenantTransaction) => Promise<unknown>,
    { read, versionOf }: MinutesAnswer<Body>,
  ): Promise<MeetingCommandResponse<Body>> {
    const result = await this.once(
      command,
      async (tx) => {
        await work(tx);
        return {
          status: command.status,
          headers: { 'content-type': 'application/json' },
          body: command.pathParams,
        };
      },
      authorise,
    );
    return this.answer(command, result, await read(), versionOf);
  }

  /** A step of an action. An answer too large to store is repeated without its history. */
  async runOnAction(
    command: MeetingCommand,
    work: (tx: TenantTransaction) => Promise<MeetingActionDetailResponse>,
    authorise: (tx: TenantTransaction) => Promise<unknown>,
  ): Promise<MeetingCommandResponse<MeetingActionDetailResponse>> {
    let fresh: MeetingActionDetailResponse | undefined;
    const result = await this.once(
      command,
      async (tx) => {
        fresh = await work(tx);
        const size = Buffer.byteLength(JSON.stringify(fresh), 'utf8');
        return {
          status: command.status,
          headers: { 'content-type': 'application/json' },
          body: size > DEFAULT_IDEMPOTENCY_OPTIONS.maxBodyBytes ? { ...fresh, history: [] } : fresh,
        };
      },
      authorise,
    );
    const body = fresh ?? (result.response.body as MeetingActionDetailResponse);
    return this.answer(command, result, body, (action) => action.rowVersion);
  }

  /** The reply of a command: a repeat is marked, a first run is logged. */
  private answer<Body>(
    command: MeetingCommand,
    result: { readonly replayed: boolean; readonly response: { readonly status: number } },
    body: Body,
    versionOf?: (body: Body) => number | undefined,
  ): MeetingCommandResponse<Body> {
    const { status } = result.response;
    const version = versionOf?.(body);
    const headers: Record<string, string> =
      version === undefined ? {} : { etag: formatRowVersionEtag(version) };
    if (result.replayed) {
      return { status, headers: { ...headers, 'idempotent-replayed': 'true' }, body };
    }
    if (command.committed !== undefined) {
      const { projectId, pathParams } = command;
      this.logger.info({ projectId, ...pathParams }, command.committed);
    }
    return { status, headers, body };
  }

  /** Runs `handler` once per key, the key row and the change in one transaction. */
  private async once(
    command: MeetingCommand,
    handler: Parameters<IdempotencyService['execute']>[1],
    authorise: (tx: TenantTransaction) => Promise<unknown>,
  ) {
    const { principal, projectId, headers } = command;
    const { tenantId, userId, orgId } = principal;
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    return this.idempotency
      .execute(
        {
          tenantId,
          userId,
          key,
          fingerprint: fingerprintRequest({
            method: 'POST',
            routeTemplate: command.routeTemplate,
            pathParams: command.pathParams,
            body: command.body,
          }),
          scope: { tenantId, projectId, partyOrgId: orgId },
        },
        handler,
        authorise,
      )
      .catch((error: unknown) => {
        throw conflictOf(error);
      });
  }
}
