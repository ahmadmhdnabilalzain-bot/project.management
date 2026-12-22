import type { z } from 'zod';
import type { CompiledForm } from '../compile/compile.js';
import type { FormSection } from '../dsl/definition.js';
import { ANSWER_CODES, type AnswerCode } from './codes.js';
import { answerIssue, IssueList } from './issue.js';
import { uuid, type Leaf } from './leaf-kit.js';
import type { CheckAnswer } from './leaf-options.js';

export interface Row {
  readonly rowId: string;
  /** Canonical answers of this row by field key. */
  readonly values: Map<string, unknown>;
}

/** The answers that passed their leaf schema. What did not is in `issues` and `rejected`. */
export interface Answers {
  readonly fields: Map<string, unknown>;
  readonly rows: Map<string, Row[]>;
  readonly issues: IssueList;
  /** True when the document as a whole was not read. */
  refused: boolean;
  /** `pathKey` of every answer that was refused, so it is not also reported as missing. */
  readonly rejected: Set<string>;
}

export const pathKey = (path: readonly (string | number)[]): string => path.join('.');

type Path = readonly (string | number)[];
type Plain = Record<string, unknown>;

const isPlainObject = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isEmpty = (value: unknown): boolean =>
  value === '' || (Array.isArray(value) && value.length === 0);

/** Strict structure (design §3.2 step 1): known keys only, each value through its leaf. */
export function readAnswers(compiled: CompiledForm, input: unknown): Answers {
  const answers: Answers = {
    fields: new Map(),
    rows: new Map(),
    issues: new IssueList(compiled.limits.maxIssues),
    rejected: new Set(),
    refused: false,
  };
  const refused = documentProblem(compiled, input);
  if (refused !== undefined || !isPlainObject(input)) {
    answers.issues.push(answerIssue(refused ?? ANSWER_CODES.invalid, ['values']));
    answers.refused = true;
    return answers;
  }
  for (const [key, value] of Object.entries(input)) {
    const node = compiled.nodes.get(key);
    if (node?.kind === 'section' && node.section.repeat !== undefined) {
      readRows(compiled, node.section, value, answers);
    } else if (node?.kind === 'field' && node.section.repeat === undefined) {
      readField(compiled, key, value, ['values', key], answers.fields, answers);
    } else {
      answers.issues.push(answerIssue(ANSWER_CODES.unknown, ['values', key]));
    }
  }
  checkAttachmentTotal(compiled, answers);
  return answers;
}

function checkAttachmentTotal(compiled: CompiledForm, answers: Answers): void {
  const rows = [...answers.rows.values()].flat().map((row) => row.values);
  const total = [answers.fields, ...rows]
    .flatMap((values) => [...values])
    .reduce((sum, [key, value]) => sum + attachmentsIn(compiled, key, value), 0);
  const limit = compiled.limits.maxSubmissionAttachments;
  if (total > limit) {
    answers.issues.push(answerIssue(ANSWER_CODES.attachmentCount, ['values'], { limit }));
  }
}

function attachmentsIn(compiled: CompiledForm, key: string, value: unknown): number {
  const node = compiled.nodes.get(key);
  if (node?.kind !== 'field') return 0;
  if (node.field.type === 'attachment') return (value as readonly string[]).length;
  return node.field.type === 'check' ? ((value as CheckAnswer).photos?.length ?? 0) : 0;
}

function documentProblem(compiled: CompiledForm, input: unknown): AnswerCode | undefined {
  if (!isPlainObject(input)) return ANSWER_CODES.invalid;
  let json: string;
  try {
    json = JSON.stringify(input);
  } catch {
    // A cycle or a bigint: not an answers document.
    return ANSWER_CODES.invalid;
  }
  const bytes = new TextEncoder().encode(json).length;
  return bytes > compiled.limits.maxAnswersBytes ? ANSWER_CODES.tooLarge : undefined;
}

function readField(
  compiled: CompiledForm,
  key: string,
  value: unknown,
  path: Path,
  into: Map<string, unknown>,
  answers: Answers,
): void {
  const node = compiled.nodes.get(key);
  // A computed value is the server's: whatever the client sent is replaced (design §2.5.5).
  if (node?.kind === 'field' && node.field.type === 'computed') return;
  const leaf: Leaf | undefined = compiled.leaves.get(key);
  if (leaf === undefined) {
    answers.issues.push(answerIssue(ANSWER_CODES.unknown, path));
    return;
  }
  const parsed = leaf.safeParse(value, { jitless: true });
  if (parsed.success) {
    if (!isEmpty(parsed.data)) into.set(key, parsed.data);
    return;
  }
  answers.rejected.add(pathKey(path));
  answers.issues.push(answerIssue(codeOf(parsed.error.issues[0]), path));
}

function codeOf(found: z.core.$ZodIssue | undefined): AnswerCode {
  if (found?.code === 'unrecognized_keys') return ANSWER_CODES.unknown;
  if (found?.code !== 'custom') return ANSWER_CODES.invalid;
  return (found.params?.['answerCode'] as AnswerCode | undefined) ?? ANSWER_CODES.invalid;
}

function readRows(
  compiled: CompiledForm,
  section: FormSection,
  value: unknown,
  answers: Answers,
): void {
  const path = ['values', section.key] as const;
  if (!Array.isArray(value)) {
    answers.issues.push(answerIssue(ANSWER_CODES.invalid, path));
    return;
  }
  const max = section.repeat?.max ?? 0;
  const earlier = [...answers.rows.values()].reduce((total, rows) => total + rows.length, 0);
  if (value.length > max || earlier + value.length > compiled.limits.maxSubmissionRows) {
    const limit = Math.min(max, compiled.limits.maxSubmissionRows);
    answers.issues.push(answerIssue(ANSWER_CODES.rowsTooMany, path, { limit }));
    return;
  }
  const rows: Row[] = [];
  const seen = new Set<string>();
  value.forEach((row: unknown, index) => {
    const read = readRow(compiled, section, row, [...path, index], answers);
    if (read === undefined) return;
    if (seen.has(read.rowId)) {
      answers.issues.push(answerIssue(ANSWER_CODES.rowDuplicate, [...path, read.rowId]));
      return;
    }
    seen.add(read.rowId);
    rows.push(read);
  });
  answers.rows.set(section.key, rows);
}

function readRow(
  compiled: CompiledForm,
  section: FormSection,
  row: unknown,
  at: Path,
  answers: Answers,
): Row | undefined {
  const id = uuid.safeParse(isPlainObject(row) ? row['rowId'] : undefined, { jitless: true });
  if (!isPlainObject(row) || !id.success) {
    answers.issues.push(answerIssue(ANSWER_CODES.invalid, at));
    return undefined;
  }
  const values = new Map<string, unknown>();
  for (const [key, value] of Object.entries(row)) {
    if (key === 'rowId') continue;
    const path = ['values', section.key, id.data, key] as const;
    const node = compiled.nodes.get(key);
    if (node?.kind === 'field' && node.section === section) {
      readField(compiled, key, value, path, values, answers);
    } else {
      answers.issues.push(answerIssue(ANSWER_CODES.unknown, path));
    }
  }
  return { rowId: id.data, values };
}
