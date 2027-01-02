/** The comment cycle of issued minutes (design 03 §3.6). */
import { randomUUID } from 'node:crypto';
import type { AddMinutesCommentRequest, ResolveMinutesCommentRequest } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import type { Database } from '../../../../platform/database/database.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../../platform/grants/index.js';
import { assertProject } from '../../meetings/meeting-reader.js';
import { assertMayWrite } from '../../site-access.js';
import type { SiteSettingsRepository } from '../../site-settings.repository.js';
import { ProjectNotFoundError } from '../../site.errors.js';
import type { MinutesRepository, MinutesRow } from '../minutes.repository.js';
import {
  CommentItemError,
  CommentResolvedError,
  CommentWindowClosedError,
  NotTheAnswererError,
  NotTheCommenterError,
} from './comment.errors.js';
import type { CommentRow, CommentsRepository } from './comments.repository.js';

export interface CommentsDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly minutes: MinutesRepository;
  readonly comments: CommentsRepository;
  readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly now: () => Date;
}

/** Whether minutes still take comments: issued, not approved, and inside the window. */
export const takesComments = (
  row: Pick<MinutesRow, 'status' | 'commentWindowClosesAt'>,
  now: Date,
): boolean =>
  row.status === 'issued_for_comment' &&
  row.commentWindowClosesAt !== null &&
  now <= row.commentWindowClosesAt;

export class MinutesComments {
  constructor(private readonly deps: CommentsDependencies) {}

  /** A company that was given the minutes, may write, and did not issue them. */
  async assertMayAdd(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    minutesId: string,
  ): Promise<MinutesRow> {
    await assertProject(this.deps.settings, tx, projectId);
    await assertMayWrite(tx, projectId, principal.orgId);
    const row = await this.deps.minutes.issued(tx, projectId, { minutesId });
    if (row === undefined) throw new ProjectNotFoundError();
    if (row.ownerOrgId === principal.orgId) throw new NotTheCommenterError();
    return row;
  }

  async add(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    minutesId: string,
    { itemKey, text, language }: AddMinutesCommentRequest,
  ): Promise<void> {
    await this.deps.comments.lockMinutes(tx, minutesId);
    // Read after the lock: a comment that waited for the approval now sees it.
    const row = await this.assertMayAdd(tx, principal, projectId, minutesId);
    const now = this.deps.now();
    if (!takesComments(row, now)) throw new CommentWindowClosedError();
    if (itemKey !== null) {
      // Only an item the company was given: the others do not exist in its scope.
      const items = await this.deps.minutes.items(tx, row.id);
      if (!items.some((item) => item.itemKey === itemKey.toLowerCase())) {
        throw new CommentItemError();
      }
    }
    const id = randomUUID();
    const names = await this.deps.minutes.personNames(tx, [principal.userId]);
    await this.deps.comments.insert(tx, {
      id,
      tenantId: row.tenantId,
      projectId,
      ownerOrgId: principal.orgId,
      chairOrgId: row.ownerOrgId,
      minutesId: row.id,
      itemKey,
      body: text,
      lang: language,
      byUserId: principal.userId,
      byName: names.get(principal.userId) ?? '',
      createdAt: now,
    });
    for (const [orgId, grantRole] of [
      [principal.orgId, 'originator'],
      [row.ownerOrgId, 'reviewer'],
    ] as const) {
      await this.deps.grants.grant(
        tx,
        { userId: principal.userId },
        { recordType: 'minutes_comment', recordId: id, orgId, grantRole },
      );
    }
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'minutes.comment_added',
      recordType: 'minutes_comment',
      recordId: id,
      after: { minutesId: row.id, itemKey },
    });
  }

  /** Only the company that issued the minutes, while it may write. */
  async assertMayResolve(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    commentId: string,
  ): Promise<CommentRow> {
    await assertProject(this.deps.settings, tx, projectId);
    await assertMayWrite(tx, projectId, principal.orgId);
    const comment = await this.deps.comments.find(tx, projectId, commentId);
    if (comment === undefined) throw new ProjectNotFoundError();
    if (comment.chairOrgId !== principal.orgId) throw new NotTheAnswererError();
    return comment;
  }

  /** The `PATCH`: no key, so it opens its own transaction. Gives the id of the minutes. */
  async resolve(
    principal: Principal,
    projectId: string,
    commentId: string,
    answer: ResolveMinutesCommentRequest,
  ): Promise<string> {
    const scope = { tenantId: principal.tenantId, projectId, partyOrgId: principal.orgId };
    return this.deps.database.withScope(scope, (tx) =>
      this.answer(tx, principal, projectId, commentId, answer),
    );
  }

  private async answer(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    commentId: string,
    { status, note }: ResolveMinutesCommentRequest,
  ): Promise<string> {
    const comment = await this.assertMayResolve(tx, principal, projectId, commentId);
    const answered = await this.deps.comments.resolve(tx, comment.id, {
      status,
      resolutionNote: note,
      resolvedBy: principal.userId,
      resolvedAt: this.deps.now(),
    });
    if (!answered) throw new CommentResolvedError();
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'minutes.comment_resolved',
      recordType: 'minutes_comment',
      recordId: comment.id,
      after: { minutesId: comment.minutesId, status },
    });
    return comment.minutesId;
  }
}
