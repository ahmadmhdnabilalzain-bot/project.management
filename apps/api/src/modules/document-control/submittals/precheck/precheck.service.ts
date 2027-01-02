/**
 * Runs the pre-submission checks of a draft (design 02 §2.4.7). The files are read outside any
 * transaction, and the findings are stored in one of their own, so that a refused submit keeps them.
 */
import { randomUUID } from 'node:crypto';
import type {
  PrecheckFinding,
  PrecheckReport,
  PrecheckSetting,
  PrecheckSettings,
} from '@pm/contracts';
import type { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import type { Database } from '../../../../platform/database/database.js';
import type { RequestScope } from '../../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import {
  canonicalCopyReadiness,
  type MadeCopy,
} from '../../../../platform/documents/jobs/canonical-copy-readiness.js';
import { ObjectTooLargeError, type ObjectStorage } from '../../../../platform/storage/index.js';
import { TYPE_CODES } from '../domain/type-codes.js';
import {
  notAllowed,
  notFound,
  SUBMITTAL_ERROR_REASONS,
  SubmittalError,
} from '../submittal.errors.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from '../submittal.model.js';
import type { SubmittalRepository } from '../submittal.repository.js';
import {
  fileNameConvention,
  type Outcome,
  revisionScheme,
  type Sheet,
  titleBlockPresent,
} from './domain/checks.js';
import { type CheckedDraft, checkedDraft } from './checked-draft.js';
import { checksBusy } from './check-slots.js';
import type { RenderSlots } from '../../../../platform/documents/renderer/render-slots.js';
import * as repository from './precheck.repository.js';
import type { NewResult, UploadedFile } from './precheck.repository.js';
import { MAX_CHECKED_BYTES, sheetsOf } from './sheet-text.js';
import type { SheetTextReader } from '../../../../platform/documents/overlay/sandbox.js';
import type { PinoLogger } from 'nestjs-pino';

/** A file over the limit is not read; any other failure of the store is one. */
function tooLargeIsUnread(error: unknown): null {
  if (error instanceof ObjectTooLargeError) return null;
  throw error;
}

const READ_DEADLINE_MS = 60_000;

/** Stored with every finding, so that a change of the rules is seen. */
export const RULES_VERSION = 1;

export interface PrecheckDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly submittals: Pick<SubmittalRepository, 'find'>;
  readonly storage: Pick<ObjectStorage, 'readBytes'>;
  readonly reader: SheetTextReader;
  /** One drawing is held and read at a time, and few wait (`checkSlots`). */
  readonly slots: Pick<RenderSlots, 'run'>;
  readonly logger: Pick<PinoLogger, 'warn'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

export interface PrecheckTarget {
  readonly caller: SubmittalCaller;
  readonly scope: RequestScope;
  readonly projectId: string;
  readonly submittalId: string;
  readonly access: SubmittalAccess;
}

interface Plan {
  readonly draft: Submittal;
  readonly settings: readonly PrecheckSetting[];
  readonly files: readonly (UploadedFile & {
    readonly role: string;
    /** The copy a reviewer will read, once made. */
    readonly copyKey: string | null;
  })[];
  readonly registered: string | null;
  readonly previous: string | null;
  readonly codes: { project: string | null; organisation: string | null };
}

const needsSheets = (settings: readonly PrecheckSetting[]) =>
  settings.some((setting) => setting.checkKey !== 'file_name_convention');

function outcomeFor(
  setting: PrecheckSetting,
  plan: Plan,
  file: Plan['files'][number],
  sheets: readonly Sheet[],
): Outcome | null {
  const isDrawing = file.role === 'primary';
  if (setting.checkKey === 'title_block_present') {
    const { fields, regions } = setting.params;
    return isDrawing ? titleBlockPresent(sheets, fields, regions) : null;
  }
  if (setting.checkKey === 'revision_scheme') {
    const { scheme, regions } = setting.params;
    const context = { scheme, registered: plan.registered, previous: plan.previous };
    return isDrawing ? revisionScheme(sheets, context, regions) : null;
  }
  const pattern = setting.params.patterns[plan.draft.kind];
  const { project, organisation } = plan.codes;
  if (pattern === undefined || project === null || organisation === null) return null;
  return fileNameConvention(pattern, file.filename, {
    PROJ: project,
    ORG: organisation,
    DISC: plan.draft.disciplineCode ?? '',
    TYPE: TYPE_CODES[plan.draft.kind],
  });
}

export class PrecheckService {
  constructor(private readonly deps: PrecheckDependencies) {}

  /** A dry run, asked for by the person preparing the draft. */
  async run(target: PrecheckTarget): Promise<PrecheckReport> {
    const plan = await this.plan(target, (draft) => target.access.mayEdit(draft));
    if (plan === null) {
      throw new SubmittalError(SUBMITTAL_ERROR_REASONS.stateInvalid, 'Only a draft is checked.');
    }
    await this.store(target, plan, 'dry_run');
    return this.read(target, plan.draft.revisionNo);
  }

  /**
   * The run of a submit: stored, and handed to the submit to hold its locked draft against. A
   * submittal that is no draft is not checked: the replay of an earlier answer speaks for it.
   */
  async forSubmit(target: PrecheckTarget): Promise<CheckedDraft> {
    const plan = await this.plan(target, (draft) => target.access.maySubmit(draft));
    if (plan === null) return checkedDraft(null);
    const findings = await this.store(target, plan, 'submit');
    return checkedDraft({
      rowVersion: plan.draft.rowVersion,
      fileIds: plan.draft.files.map((file) => file.attachmentId),
      // A PDF whose copy was not made yet has not been looked at. No other file gets a copy:
      // its checks say that it is not checkable.
      unread:
        needsSheets(plan.settings) &&
        plan.files.some(
          (file) =>
            file.role === 'primary' &&
            file.contentType === 'application/pdf' &&
            file.copyKey === null,
        ),
      findings,
    });
  }

  async read(target: PrecheckTarget, revisionNo?: number): Promise<PrecheckReport> {
    return this.scoped(target, async (tx) => {
      const found = await this.visible(tx, target);
      const revision =
        revisionNo === undefined || revisionNo === found.revisionNo
          ? found.revisionId
          : await repository.revisionIdOf(tx, found.id, revisionNo);
      if (revision === null) throw notFound();
      const draft = revision === found.revisionId && found.state === 'draft' ? found : null;
      const rows = await repository.lastRun(tx, revision, await this.stillSaid(tx, found, draft));
      return {
        ranAt: rows[0]?.runAt.toISOString() ?? null,
        data: rows.map((row) => ({
          checkKey: row.checkKey,
          result: row.result,
          severity: row.severity,
          attachmentId: row.attachmentId,
          filename: row.filename,
          sheetRef: row.sheetRef,
          detailCode: row.detailCode as PrecheckFinding['detailCode'],
          found: row.foundValue,
          expected: row.expectedValue,
        })),
      };
    });
  }

  /**
   * Which stored rows may still be shown. A run with no findings stores no row, so the latest run
   * with rows may be an old one: on a draft only rows of a file still attached and a check still
   * asked of the kind count, and on a sent revision only rows of a submit.
   */
  private async stillSaid(
    tx: TenantTransaction,
    found: Submittal,
    draft: Submittal | null,
  ): Promise<repository.RunFilter> {
    if (draft === null) return { runKind: 'submit' };
    const settings = await repository.settingsOf(tx, draft.projectId);
    return {
      attachmentIds: draft.files.map((file) => file.attachmentId),
      checkKeys: settings
        .filter((setting) => setting.enabled && setting.kinds.includes(found.kind))
        .map((setting) => setting.checkKey),
    };
  }

  settings(target: Pick<PrecheckTarget, 'caller' | 'projectId'>): Promise<PrecheckSettings> {
    return this.scoped(target, async (tx) => ({
      data: [...(await repository.settingsOf(tx, target.projectId))],
    }));
  }

  save(
    target: Pick<PrecheckTarget, 'caller' | 'projectId'>,
    setting: PrecheckSetting,
  ): Promise<PrecheckSetting> {
    const { caller, projectId } = target;
    return this.scoped(target, async (tx) => {
      const before = (await repository.settingsOf(tx, projectId)).find(
        (each) => each.checkKey === setting.checkKey,
      );
      await repository.saveSetting(tx, { ...caller, projectId }, setting);
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'precheck_setting.saved',
        recordType: 'project',
        recordId: projectId,
        before,
        after: setting,
      });
      return setting;
    });
  }

  private scoped<T>(
    { caller, projectId }: Pick<PrecheckTarget, 'caller' | 'projectId'>,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const { tenantId, orgId: partyOrgId } = caller;
    return this.deps.database.withScope({ tenantId, projectId, partyOrgId }, work);
  }

  private async visible(
    tx: TenantTransaction,
    { projectId, submittalId, access }: PrecheckTarget,
  ): Promise<Submittal> {
    const found = await this.deps.submittals.find(tx, projectId, submittalId);
    if (found === null || !access.mayView(found)) throw notFound();
    return found;
  }

  private plan(
    target: PrecheckTarget,
    mayRun: (draft: Submittal) => boolean,
  ): Promise<Plan | null> {
    return this.scoped(target, async (tx) => {
      const draft = await this.visible(tx, target);
      if (!mayRun(draft)) throw notAllowed();
      if (draft.state !== 'draft') return null;
      const settings = (await repository.settingsOf(tx, target.projectId)).filter(
        (setting) => setting.enabled && setting.kinds.includes(draft.kind),
      );
      const uploads = await repository.filesByIds(
        tx,
        draft.files.map((file) => file.attachmentId),
      );
      // One upload at a time: asked together, one that still waits would hide the copies made.
      const copies: MadeCopy[] = [];
      for (const file of uploads) {
        const readiness = await canonicalCopyReadiness(tx, [file.id]);
        if (readiness.answer === 'made') copies.push(...readiness.copies);
      }
      const copyFiles = await repository.filesByIds(
        tx,
        copies.map((copy) => copy.copyAttachmentId),
      );
      const roles = new Map(draft.files.map((file) => [file.attachmentId, file.role]));
      return {
        draft,
        settings,
        files: uploads.map((file) => {
          const copy = copies.find((each) => each.attachmentId === file.id);
          return {
            ...file,
            role: roles.get(file.id) ?? 'supporting',
            copyKey:
              copyFiles.find((each) => each.id === copy?.copyAttachmentId)?.storageKey ?? null,
          };
        }),
        registered:
          draft.drawingRef === null
            ? null
            : await repository.registeredMarking(tx, {
                projectId: target.projectId,
                drawingRef: draft.drawingRef,
                ownRevisionId: draft.revisionId,
              }),
        previous: await repository.previousMarking(tx, draft.id, draft.revisionNo),
        codes: await repository.codesOf(tx, target.projectId, draft.ownerOrgId),
      };
    });
  }

  /** Reads what it must, runs every enabled check on every file, and keeps what it found. */
  private async store(
    target: PrecheckTarget,
    plan: Plan,
    runKind: 'dry_run' | 'submit',
  ): Promise<readonly PrecheckFinding[]> {
    const runId = randomUUID();
    const rows: NewResult[] = [];
    const findings: PrecheckFinding[] = [];
    for (const file of plan.files) {
      const sheets = await this.sheetsFor(plan, file);
      for (const setting of plan.settings) {
        const outcome = outcomeFor(setting, plan, file, sheets);
        if (outcome === null) continue;
        const { found, expected, ...rest } = outcome;
        const { checkKey, severity } = setting;
        findings.push({
          checkKey,
          severity,
          attachmentId: file.id,
          filename: file.filename,
          found,
          expected,
          ...rest,
        });
        rows.push({
          tenantId: target.caller.tenantId,
          projectId: target.projectId,
          submittalRevisionId: plan.draft.revisionId,
          runId,
          runKind,
          attachmentId: file.id,
          fileSha256: file.sha256 ?? '',
          checkKey,
          severity,
          foundValue: found,
          expectedValue: expected,
          rulesVersion: RULES_VERSION,
          runBy: target.caller.userId,
          ...rest,
        });
      }
    }
    await this.scoped(target, async (tx) => {
      // A draft changed or sent meanwhile takes no findings: they would speak for other files.
      const { revisionId, rowVersion } = plan.draft;
      if (await repository.isStillTheDraft(tx, revisionId, rowVersion)) {
        await repository.record(tx, rows);
      }
    });
    return findings;
  }

  /**
   * The words of a drawing, read from the copy a reviewer reads. Nothing is fetched when no check
   * would look: a file that cannot be read has no sheets, and its checks say so.
   */
  private async sheetsFor(plan: Plan, file: Plan['files'][number]): Promise<readonly Sheet[]> {
    const { role, copyKey } = file;
    if (role !== 'primary' || copyKey === null || !needsSheets(plan.settings)) return [];
    // Covers the wait for a turn as well as the work of it.
    const deadline = AbortSignal.timeout(READ_DEADLINE_MS);
    const { sheets, fault, error } = await this.deps.slots
      .run(deadline, async () => {
        const bytes = await this.deps.storage
          .readBytes(copyKey, MAX_CHECKED_BYTES, deadline)
          .catch(tooLargeIsUnread);
        return bytes === null
          ? { sheets: [], fault: null, error: undefined }
          : sheetsOf(bytes, this.deps.reader, deadline);
      })
      .catch((error: unknown) => {
        throw deadline.aborted ? checksBusy() : error;
      });
    if (fault !== null) {
      this.deps.logger.warn(
        { attachmentId: file.id, fault, err: error },
        'A drawing could not be read for its checks',
      );
    }
    return sheets;
  }
}
