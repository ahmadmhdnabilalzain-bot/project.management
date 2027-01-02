/** Drafts, checklist answers, new attempts and comment actions (design 04 §3.1). */
import type {
  CreateInspectionRequest,
  EditInspectionRequest,
  InspectionStatus,
  MaterialRequest,
  PutChecklistRequest,
  PutCommentActionsRequest,
} from '@pm/contracts';
import { decide, disciplineKey, type Permission } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { QualityNumbering } from '../quality.numbering.js';
import type { InspectionChecklists } from './checklist.port.js';
import { hasResult, takesNewAttempt } from './domain/rules.js';
import {
  anywhereResource,
  may,
  offeredMaterials,
  permissionOf,
  recordTypeOf,
} from './inspection.access.js';
import {
  actionNotOpen,
  alreadyDecided,
  inspectionForbidden,
  notEditable,
  referenceInvalid,
} from './inspection.errors.js';
import type { InspectionFiles } from './inspection.files.js';
import type { Caller, InspectionReads } from './inspection.read.js';
import type { InspectionRepository, StoredRequest } from './inspection.repository.js';

type Touched = Omit<Parameters<InspectionRepository['update']>[2], 'updatedBy' | 'updatedAt'>;

export interface InspectionDependencies {
  readonly repository: InspectionRepository;
  readonly reads: InspectionReads;
  readonly numbering: QualityNumbering;
  readonly files: Pick<InspectionFiles, 'open'>;
  readonly checklists: InspectionChecklists;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

/** A change names the request, the version read and who asks. */
export interface Change {
  readonly caller: Caller;
  readonly id: string;
  readonly expectedRowVersion: number;
}

export class InspectionService {
  constructor(private readonly deps: InspectionDependencies) {}

  /** Whether the caller may raise a request anywhere: asked before a stored answer is replayed. */
  assertMayCreate({ principal, projectId, kind }: Caller): void {
    const permission = permissionOf('wir:create', kind);
    const resource = anywhereResource(principal, projectId, permission);
    if (decide({ principal, permission, resource }).effect !== 'allow') {
      throw inspectionForbidden();
    }
  }

  async create(
    tx: TenantTransaction,
    caller: Caller,
    input: CreateInspectionRequest & { readonly material?: MaterialRequest | undefined },
  ): Promise<string> {
    const { principal, projectId, kind = 'work' } = caller;
    const { repository, checklists, numbering, clock } = this.deps;
    // Requests are raised by a contractor or a subcontractor (design 04 §3.1).
    if (principal.partyType !== 'contractor' && principal.partyType !== 'subcontractor') {
      throw inspectionForbidden();
    }
    const locationPath = await repository.locationPath(tx, projectId, input.locationNodeId);
    if (locationPath === null) throw referenceInvalid('locationNodeId');
    const disciplineCode = disciplineKey(input.disciplineCode);
    const record = {
      kind,
      ownerOrgId: principal.orgId,
      disciplineCode,
      locationPath,
    };
    if (!may(principal, projectId, 'wir:create', record)) throw inspectionForbidden();
    if (!(await repository.isWbsNode(tx, projectId, input.wbsNodeId))) {
      throw referenceInvalid('wbsNodeId');
    }
    this.deps.moneyGuard.checkAll({ noItpReason: input.noItpReason, notes: input.notes });
    const { material } = input;
    if (material !== undefined) await this.assertDelivery(tx, caller, material);
    const id = randomUUID();
    const { formatted: ref } = await numbering.allocate(tx, projectId, recordTypeOf(kind));
    const at = clock.now();
    const owner = { tenantId: principal.tenantId, projectId };
    await repository.insert(tx, {
      ...owner,
      id,
      ref,
      kind,
      ownerOrgId: principal.orgId,
      disciplineCode,
      wbsNodeId: input.wbsNodeId,
      locationNodeId: input.locationNodeId,
      noItpReason: input.noItpReason,
      createdBy: principal.userId,
      updatedBy: principal.userId,
      createdAt: at,
      updatedAt: at,
    });
    if (material !== undefined) {
      await repository.saveMaterial(tx, { ...owner, requestId: id }, material);
    }
    const template = await checklists.genericFor(tx, projectId, disciplineCode, kind);
    const attemptId = randomUUID();
    await repository.insertAttempt(
      tx,
      {
        ...owner,
        id: attemptId,
        requestId: id,
        attemptNo: 1,
        notes: input.notes ?? null,
        lang: input.lang,
      },
      template.map((item, position) => ({ ...owner, ...item, attemptId, position })),
    );
    await this.deps.files.open(tx, principal, { ...owner, id: attemptId }, kind);
    await this.record(tx, caller, id, 'wir.created', { ref });
    return id;
  }

  async edit(
    tx: TenantTransaction,
    change: Change,
    patch: EditInspectionRequest & { readonly material?: MaterialRequest | undefined },
  ): Promise<void> {
    const { request } = await this.owned(tx, change, 'wir:edit');
    this.assertDraft(request);
    const { repository, moneyGuard } = this.deps;
    const { projectId } = change.caller;
    // Once sent, the place and the activity say which inspection this is.
    const moves = [patch.locationNodeId, patch.wbsNodeId, patch.material].some(
      (value) => value !== undefined,
    );
    if (request.currentAttemptNo > 1 && moves) throw notEditable();
    moneyGuard.checkAll({ noItpReason: patch.noItpReason, notes: patch.notes ?? undefined });
    if (patch.locationNodeId !== undefined) {
      const locationPath = await repository.locationPath(tx, projectId, patch.locationNodeId);
      if (locationPath === null) throw referenceInvalid('locationNodeId');
      if (!may(change.caller.principal, projectId, 'wir:edit', { ...request, locationPath })) {
        throw inspectionForbidden();
      }
    }
    if (
      patch.wbsNodeId !== undefined &&
      !(await repository.isWbsNode(tx, projectId, patch.wbsNodeId))
    ) {
      throw referenceInvalid('wbsNodeId');
    }
    const attempt = await repository.attempt(tx, request);
    if (patch.notes !== undefined || patch.lang !== undefined) {
      await repository.updateAttempt(tx, attempt.id, {
        ...(patch.notes === undefined ? {} : { notes: patch.notes }),
        ...(patch.lang === undefined ? {} : { lang: patch.lang }),
      });
    }
    if (patch.material !== undefined) {
      await this.assertDelivery(tx, change.caller, patch.material);
      const { tenantId, id: requestId } = request;
      await repository.saveMaterial(tx, { tenantId, projectId, requestId }, patch.material);
    }
    const { notes: _notes, lang: _lang, material: _material, ...header } = patch;
    // The request schema has no `undefined` values: an absent field is an absent key.
    await this.touch(tx, change.caller, request.id, header as Touched);
    await this.record(tx, change.caller, request.id, 'wir.edited', {
      changed: Object.keys(patch),
    });
  }

  /** The requester answers a draft; the inspector answers once the inspection is scheduled. */
  async putChecklist(
    tx: TenantTransaction,
    change: Change,
    input: PutChecklistRequest,
  ): Promise<void> {
    const { principal } = change.caller;
    const { request } = await this.held(tx, change);
    const status = request.status as InspectionStatus;
    const asRequester = principal.orgId === request.ownerOrgId;
    if (hasResult(status)) throw alreadyDecided();
    if (asRequester ? status !== 'draft' : status !== 'scheduled') throw notEditable();
    this.assertMay(change.caller, asRequester ? 'wir:edit' : 'wir:inspect', request);
    if (!asRequester && principal.orgId !== request.counterpartOrgId) throw inspectionForbidden();
    const attempt = await this.deps.repository.attempt(tx, request);
    const items = new Map(
      (await this.deps.repository.items(tx, attempt.id)).map((item) => [item.itemKey, item]),
    );
    for (const [index, answer] of input.items.entries()) {
      const item = items.get(answer.itemKey);
      if (!item) throw referenceInvalid('itemKey');
      if (answer.answer === 'na' && !answer.naReason) {
        throw new RequestValidationError([
          { path: `items.${String(index)}.naReason`, message: 'Say why it does not apply.' },
        ]);
      }
      this.deps.moneyGuard.checkAll({ naReason: answer.naReason, comment: answer.comment });
      await this.deps.repository.updateItem(
        tx,
        item.id,
        asRequester
          ? { requesterAnswer: answer.answer, requesterNaReason: answer.naReason ?? null }
          : {
              inspectorAnswer: answer.answer,
              inspectorNaReason: answer.naReason ?? null,
              inspectorComment: answer.comment ?? null,
            },
      );
    }
    await this.touch(tx, change.caller, request.id, {});
    await this.record(tx, change.caller, request.id, 'wir.checklist_answered', {
      items: input.items.length,
    });
  }

  /** After a return or a rejection: the next attempt, with the same questions unanswered. */
  async newAttempt(tx: TenantTransaction, change: Change): Promise<void> {
    const { request } = await this.owned(tx, change, 'wir:submit');
    if (!takesNewAttempt(request.status as InspectionStatus)) throw notEditable();
    const { repository } = this.deps;
    const previous = await repository.attempt(tx, request);
    const attemptNo = request.currentAttemptNo + 1;
    const owner = { tenantId: request.tenantId, projectId: request.projectId };
    const attemptId = randomUUID();
    const items = await repository.items(tx, previous.id);
    await repository.insertAttempt(
      tx,
      {
        ...owner,
        id: attemptId,
        requestId: request.id,
        attemptNo,
        notes: previous.notes,
        lang: previous.lang,
      },
      items.map(({ itemKey, position, textEn, textAr, mandatory }) => ({
        ...owner,
        attemptId,
        itemKey,
        position,
        textEn,
        textAr,
        mandatory,
      })),
    );
    await this.deps.files.open(
      tx,
      change.caller.principal,
      { ...owner, id: attemptId },
      request.kind,
    );
    await this.touch(tx, change.caller, request.id, {
      status: 'draft',
      currentAttemptNo: attemptNo,
    });
    await this.record(tx, change.caller, request.id, 'wir.attempt_started', { attemptNo });
  }

  /** The inspector's drafted actions; they are issued with an approval with comments. */
  async putCommentActions(
    tx: TenantTransaction,
    change: Change,
    input: PutCommentActionsRequest,
  ): Promise<void> {
    const { request } = await this.inspected(tx, change, 'wir:inspect');
    if (request.status !== 'scheduled') throw notEditable();
    const attempt = await this.deps.repository.attempt(tx, request);
    for (const action of input.actions) this.deps.moneyGuard.checkAll({ text: action.text });
    await this.deps.repository.replaceDraftActions(
      tx,
      attempt.id,
      input.actions.map((action) => ({
        ...action,
        tenantId: request.tenantId,
        projectId: request.projectId,
        attemptId: attempt.id,
      })),
    );
    await this.touch(tx, change.caller, request.id, {});
    await this.record(tx, change.caller, request.id, 'wir.comment_actions_drafted', {
      actions: input.actions.length,
    });
  }

  async completeAction(tx: TenantTransaction, change: Change, actionId: string): Promise<void> {
    const { request } = await this.owned(tx, change, 'wir:edit');
    const { action } = await this.issuedAction(tx, request, actionId);
    if (action.status !== 'open') throw actionNotOpen();
    await this.deps.repository.updateAction(tx, action.id, {
      status: 'done',
      doneBy: change.caller.principal.userId,
      doneAt: this.deps.clock.now(),
    });
    await this.touch(tx, change.caller, request.id, {});
    await this.record(tx, change.caller, request.id, 'wir.comment_action_done', { actionId });
  }

  async acceptAction(tx: TenantTransaction, change: Change, actionId: string): Promise<void> {
    const { request } = await this.inspected(tx, change, 'wir:approve');
    const { action, actions } = await this.issuedAction(tx, request, actionId);
    if (action.status !== 'done') throw actionNotOpen();
    if (action.doneBy === change.caller.principal.userId) throw inspectionForbidden();
    await this.deps.repository.updateAction(tx, action.id, {
      status: 'accepted',
      acceptedBy: change.caller.principal.userId,
      acceptedAt: this.deps.clock.now(),
    });
    const allAccepted = actions.every((one) => one.id === action.id || one.status === 'accepted');
    await this.touch(
      tx,
      change.caller,
      request.id,
      allAccepted && request.status === 'approved_with_comments' ? { status: 'approved' } : {},
    );
    await this.record(tx, change.caller, request.id, 'wir.comment_action_accepted', { actionId });
  }

  private async issuedAction(tx: TenantTransaction, request: StoredRequest, actionId: string) {
    // Actions belong to the attempt that was approved with them, which is the current one.
    const attempt = await this.deps.repository.attempt(tx, request);
    const actions = (await this.deps.repository.actions(tx, attempt.id)).filter(
      (one) => one.issuedAt !== null,
    );
    const action = actions.find((one) => one.id === actionId);
    if (!action) throw referenceInvalid('actionId');
    return { action, actions };
  }

  /** The approval named must be one the caller may pick, and no text may carry a price. */
  private async assertDelivery(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    material: MaterialRequest,
  ): Promise<void> {
    const { materialSubmittalId, quantity: _quantity, damageFound: _found, ...texts } = material;
    this.deps.moneyGuard.checkAll(texts);
    if (materialSubmittalId === undefined) return;
    const found = await this.deps.repository.approvedMaterials(tx, projectId, {
      id: materialSubmittalId,
    });
    if ((offeredMaterials(principal, projectId, found) ?? []).length === 0) {
      throw referenceInvalid('materialSubmittalId');
    }
  }

  /** The request, locked, at the version the caller read. */
  async held(tx: TenantTransaction, { caller, id, expectedRowVersion }: Change) {
    const found = await this.deps.reads.visible(tx, caller, id, { lock: true });
    if (!found.isInvolved) throw inspectionForbidden();
    assertRowVersionMatches(expectedRowVersion, found.request.rowVersion);
    return found;
  }

  private async owned(tx: TenantTransaction, change: Change, permission: Permission) {
    const found = await this.held(tx, change);
    if (change.caller.principal.orgId !== found.request.ownerOrgId) throw inspectionForbidden();
    this.assertMay(change.caller, permission, found.request);
    return found;
  }

  private async inspected(tx: TenantTransaction, change: Change, permission: Permission) {
    const found = await this.held(tx, change);
    if (change.caller.principal.orgId !== found.request.counterpartOrgId) {
      throw inspectionForbidden();
    }
    this.assertMay(change.caller, permission, found.request);
    return found;
  }

  private assertMay(
    { principal, projectId }: Caller,
    permission: Permission,
    request: StoredRequest,
  ): void {
    if (!may(principal, projectId, permission, request)) throw inspectionForbidden();
  }

  private assertDraft(request: StoredRequest): void {
    if (hasResult(request.status as InspectionStatus)) throw alreadyDecided();
    if (request.status !== 'draft') throw notEditable();
  }

  private touch(
    tx: TenantTransaction,
    { principal }: Caller,
    id: string,
    changes: Touched,
  ): Promise<void> {
    return this.deps.repository.update(tx, id, {
      ...changes,
      updatedBy: principal.userId,
      updatedAt: this.deps.clock.now(),
    });
  }

  /** Actions are named `wir.*` here and written as `mir.*` for a material inspection. */
  private async record(
    tx: TenantTransaction,
    { principal, kind }: Caller,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: action.replace(/^wir/, recordTypeOf(kind)),
      recordType: recordTypeOf(kind),
      recordId: id,
      after,
    });
  }
}
