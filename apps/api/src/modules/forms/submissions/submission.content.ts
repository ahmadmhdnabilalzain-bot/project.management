import { FORM_SUBMISSION_LIMITS } from '@pm/contracts';
import { type CompiledForm, createFormCompiler } from '@pm/forms';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import {
  answerFileIds,
  answerLocations,
  answerTexts,
  type Answers,
  checkAnswers,
} from './submission.answers.js';
import { answersRefused, badReference } from './submission.errors.js';
import type { Submission, SubmissionRepository } from './submission.repository.js';

/** Room for what `jsonb` adds when the database measures the same document. */
const BYTES_ALLOWED = Math.floor(FORM_SUBMISSION_LIMITS.valuesBytes * 0.8);

export interface CheckedContent {
  readonly values: Record<string, unknown>;
  /** The node the form is about, from its primary location answer. */
  readonly locationNodeId: string | null;
  readonly locationPath: string | null;
  /** Every place any answer names, the primary one included. */
  readonly placePaths: readonly string[];
  readonly files: readonly { readonly id: string; readonly sha256: string; fileName: string }[];
}

type FormSource = Pick<Submission, 'versionId' | 'versionStatus' | 'document'>;

/**
 * Judges the answers of one form: the engine's rules, the money wall, and that every location and
 * file it points at is this project's and this form's.
 */
export class SubmissionContent {
  private readonly compiler = createFormCompiler();

  constructor(
    private readonly repository: Pick<SubmissionRepository, 'locationPaths' | 'files'>,
    private readonly moneyGuard: Pick<MoneyGuard, 'check'>,
  ) {}

  /** The words of a correction are read by the money wall like any answer. */
  checkReason(reason: string): void {
    this.moneyGuard.check('reason', reason);
  }

  compiled({ versionId, versionStatus, document }: FormSource): CompiledForm {
    return this.compiler.compile({ versionId, state: versionStatus, definition: document });
  }

  async check(
    tx: TenantTransaction,
    form: FormSource & { readonly id: string; readonly projectId: string },
    input: Answers,
    mode: 'draft' | 'lock',
    at: Date,
  ): Promise<CheckedContent> {
    const compiled = this.compiled(form);
    const { values, issues } = checkAnswers(compiled, input, mode, at);
    if (issues.length > 0) throw answersRefused(issues);
    if (Buffer.byteLength(JSON.stringify(values)) > BYTES_ALLOWED) {
      throw answersRefused([{ path: ['values'], code: 'too_long' }]);
    }
    const { definition } = compiled;
    for (const { field, text } of answerTexts(definition, values)) {
      this.moneyGuard.check(field, text);
    }
    const location = await this.location(tx, form.projectId, definition, values);
    const files = await this.files(tx, form.id, answerFileIds(definition, values), mode);
    return { values, files, ...location };
  }

  private async location(
    tx: TenantTransaction,
    projectId: string,
    definition: CompiledForm['definition'],
    values: Answers,
  ): Promise<Pick<CheckedContent, 'locationNodeId' | 'locationPath' | 'placePaths'>> {
    const chosen = answerLocations(definition, values);
    // Pins have no check of their own here yet.
    if (chosen.some((one) => one.drawingPinId !== undefined)) throw badReference('drawing pin');
    const ids = [...new Set(chosen.map((one) => one.lbsNodeId))];
    const paths = await this.repository.locationPaths(tx, projectId, ids);
    if (paths.size !== ids.length) throw badReference('location');
    const primary = chosen.find((one) => one.primary)?.lbsNodeId ?? null;
    return {
      locationNodeId: primary,
      locationPath: primary === null ? null : (paths.get(primary) ?? null),
      placePaths: [...paths.values()],
    };
  }

  private async files(
    tx: TenantTransaction,
    submissionId: string,
    ids: readonly string[],
    mode: 'draft' | 'lock',
  ): Promise<CheckedContent['files']> {
    const found = await this.repository.files(tx, submissionId, ids);
    if (found.length !== ids.length) throw badReference('file');
    if (mode === 'draft') return [];
    return found.map(({ id, status, sha256, fileName }) => {
      if (status !== 'clean' || sha256 === null) {
        throw badReference('file, which has not passed its check yet,');
      }
      return { id, sha256, fileName };
    });
  }
}
