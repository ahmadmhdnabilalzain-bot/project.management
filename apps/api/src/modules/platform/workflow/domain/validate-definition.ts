import { createHash } from 'node:crypto';
import { canonicalizeJson, isAccessModeAllowed, PARTY_TYPES, partyClassOf } from '@pm/contracts';
import {
  MAX_CONDITION_DEPTH,
  MAX_CONDITION_NODES,
  type Condition,
  conditionPaths,
  measureCondition,
  parsePath,
  pathProblem,
} from './conditions.js';
import {
  type FlatStep,
  type WorkflowDefinition,
  definitionSchema,
  flattenSteps,
  stepOutcomePermissions,
} from './definition.js';
import { WORKFLOW_RULES, WorkflowRuleError, type WorkflowIssue } from './errors.js';

/** Where the catalogue of known `resource:action` strings comes from (spec 01 §3.3, R-34). */
export interface PermissionCatalogue {
  has(permission: string): boolean;
}

export interface ValidateOptions {
  /** When given, every permission named by the definition must be in it. */
  readonly catalogue?: PermissionCatalogue;
}

/**
 * Party types and classes whose people can never log in (RULINGS §14), so a step assigned to one
 * could never be acted on. A class is here when none of its types allows a login.
 */
const PARTIES_WITHOUT_LOGIN: ReadonlySet<string> = (() => {
  const withLogin = new Set(PARTY_TYPES.filter((type) => isAccessModeAllowed(type, 'user')));
  const classesWithLogin = new Set([...withLogin].map(partyClassOf));
  return new Set(
    PARTY_TYPES.filter((type) => !withLogin.has(type)).flatMap((type) => [
      type,
      ...(classesWithLogin.has(partyClassOf(type)) ? [] : [partyClassOf(type)]),
    ]),
  );
})();

const ACTOR_NOT_SUBMITTER = 'instance.submitter';
const ACTOR_NOT_STEP = /^step:([a-z][A-Za-z0-9]*)\.actor$/;

/** The hash stored with a published version, so a later edit is detectable. */
export function definitionHash(definition: WorkflowDefinition): string {
  return createHash('sha256').update(canonicalizeJson(definition), 'utf8').digest('hex');
}

/**
 * Validates a template definition at publish time (ADR-0014 D2, D3, D9). Collects every problem
 * and throws one `TEMPLATE_INVALID` listing them, so an author fixes the template in one pass.
 */
export function validateDefinition(
  raw: unknown,
  options: ValidateOptions = {},
): WorkflowDefinition {
  const parsed = definitionSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalid(
      parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  const definition = parsed.data;
  const issues = definitionIssues(definition, options);
  if (issues.length > 0) {
    throw invalid(issues);
  }
  return definition;
}

function invalid(issues: readonly WorkflowIssue[]): WorkflowRuleError {
  return new WorkflowRuleError(
    WORKFLOW_RULES.templateInvalid,
    'The workflow template is not valid.',
    { issueCount: issues.length },
    { issues },
  );
}

function definitionIssues(
  definition: WorkflowDefinition,
  options: ValidateOptions,
): readonly WorkflowIssue[] {
  const flat = flattenSteps(definition);
  const issues: WorkflowIssue[] = [];
  const add = (path: string, message: string): void => {
    issues.push({ path, message });
  };
  checkKeys(definition, flat, add);
  checkGroups(definition, add);
  const commercial = new Set(definition.commercialFacts);
  for (const entry of flat) {
    const where = `stages.${String(entry.stageIndex)}.${entry.step.key}`;
    checkStep(entry, flat, commercial, where, add);
    checkCatalogue(entry, options.catalogue, where, add);
  }
  checkDeemed(definition, flat, add);
  return issues;
}

type Add = (path: string, message: string) => void;

function checkCatalogue(
  entry: FlatStep,
  catalogue: PermissionCatalogue | undefined,
  where: string,
  add: Add,
): void {
  if (catalogue === undefined) return;
  for (const permission of stepOutcomePermissions(entry.step).values()) {
    if (!catalogue.has(permission)) {
      add(where, `permission "${permission}" is not in the permission catalogue`);
    }
  }
}

function checkKeys(definition: WorkflowDefinition, flat: readonly FlatStep[], add: Add): void {
  const seen = new Set<string>();
  const claim = (key: string, path: string): void => {
    if (seen.has(key)) {
      add(path, `the key "${key}" is used twice`);
    }
    seen.add(key);
  };
  for (const entry of flat) claim(entry.step.key, `step ${entry.step.key}`);
  for (const stage of definition.stages) {
    if ('group' in stage) claim(stage.group.key, `group ${stage.group.key}`);
  }
}

function checkGroups(definition: WorkflowDefinition, add: Add): void {
  for (const stage of definition.stages) {
    if (!('group' in stage)) continue;
    const { group } = stage;
    if (typeof group.join === 'object' && group.join.nOfM > group.steps.length) {
      add(`group ${group.key}`, 'nOfM is larger than the number of steps in the group');
    }
    if (group.outcomeRank !== undefined) {
      const rank = group.outcomeRank;
      if (new Set(rank).size !== rank.length) {
        add(`group ${group.key}`, 'outcomeRank repeats an outcome');
      }
      const used = new Set(group.steps.flatMap((step) => [...stepOutcomePermissions(step).keys()]));
      for (const outcome of [...used].filter((o) => !(rank as readonly string[]).includes(o))) {
        add(`group ${group.key}`, `outcomeRank does not rank "${outcome}"`);
      }
    }
  }
}

function checkStep(
  entry: FlatStep,
  flat: readonly FlatStep[],
  commercial: ReadonlySet<string>,
  where: string,
  add: Add,
): void {
  const { step } = entry;
  const earlier = new Map(
    flat.filter((other) => other.stageIndex < entry.stageIndex).map((o) => [o.step.key, o]),
  );
  if (step.when !== undefined) {
    checkCondition(step.when, earlier, commercial, `${where}.when`, add);
  }
  for (const ref of step.constraints?.actorNot ?? []) {
    const stepRef = ACTOR_NOT_STEP.exec(ref)?.[1];
    if (ref !== ACTOR_NOT_SUBMITTER && (stepRef === undefined || !earlier.has(stepRef))) {
      add(
        `${where}.constraints`,
        `"${ref}" must be instance.submitter or step:<key>.actor of an earlier step`,
      );
    }
  }
  const party = step.assigneeRule.kind === 'role' ? step.assigneeRule.partyType : undefined;
  if (party !== undefined && PARTIES_WITHOUT_LOGIN.has(party)) {
    add(`${where}.assigneeRule`, `"${party}" has no login, so it cannot be assigned a step`);
  }
  if (step.signatureRequired && step.allowDeemed) {
    add(where, 'a step that needs a signature cannot allow a deemed outcome');
  }
  if (step.allowDeemed && step.sla?.deemedAfter === undefined) {
    add(where, 'allowDeemed needs sla.deemedAfter');
  }
}

function checkCondition(
  condition: Condition,
  earlier: ReadonlyMap<string, FlatStep>,
  commercial: ReadonlySet<string>,
  where: string,
  add: Add,
): void {
  const { depth, nodes } = measureCondition(condition);
  if (depth > MAX_CONDITION_DEPTH)
    add(where, `the condition is nested deeper than ${String(MAX_CONDITION_DEPTH)}`);
  if (nodes > MAX_CONDITION_NODES)
    add(where, `the condition has more than ${String(MAX_CONDITION_NODES)} nodes`);
  const paths = conditionPaths(condition);
  let readsSteps = false;
  let readsCommercial = false;
  for (const path of paths) {
    const problem = pathProblem(path);
    if (problem !== null) {
      add(where, `${path}: ${problem}`);
      continue;
    }
    const { root, segments } = parsePath(path);
    readsSteps ||= root === 'steps';
    readsCommercial ||= root === 'commercial' || root === 'threshold';
    checkRoot(root, segments, earlier, commercial, `${where} ${path}`, add);
  }
  if (readsSteps && readsCommercial) {
    add(where, 'a condition cannot mix steps paths with commercial or threshold paths');
  }
  if (readsCommercial) {
    checkCommercialUse(condition, where, add);
  }
}

function checkRoot(
  root: string,
  segments: readonly string[],
  earlier: ReadonlyMap<string, FlatStep>,
  commercial: ReadonlySet<string>,
  where: string,
  add: Add,
): void {
  if (root === 'steps' && !earlier.has(segments[0] ?? '')) {
    add(where, 'a steps path must name a step in an earlier stage');
  }
  if (root === 'facts' && commercial.has(segments.join('.'))) {
    add(where, 'a commercial fact must be read through commercial.*, never facts.*');
  }
  if (root === 'commercial' && !commercial.has(segments.join('.'))) {
    add(where, 'the fact is not declared in commercialFacts');
  }
}

/** A template holds no amount: a commercial path is compared only with a threshold path (D9). */
function checkCommercialUse(condition: Condition, where: string, add: Add): void {
  if ('and' in condition || 'or' in condition) {
    for (const child of 'and' in condition ? condition.and : condition.or) {
      checkCommercialUse(child, where, add);
    }
    return;
  }
  if ('not' in condition) {
    checkCommercialUse(condition.not, where, add);
    return;
  }
  if ('in' in condition) {
    if (conditionPaths(condition).some((path) => path.startsWith('commercial.'))) {
      add(where, 'a commercial fact cannot be compared with a literal list');
    }
    return;
  }
  const paths = conditionPaths(condition);
  const touchesCommercial = paths.some((path) => path.startsWith('commercial.'));
  const onlyThreshold = paths
    .filter((path) => !path.startsWith('commercial.'))
    .every((p) => p.startsWith('threshold.'));
  if (touchesCommercial && (paths.length !== 2 || !onlyThreshold)) {
    add(where, 'a commercial fact is compared only with a threshold path, never a literal');
  }
}

function checkDeemed(definition: WorkflowDefinition, flat: readonly FlatStep[], add: Add): void {
  const deemed = flat.filter((entry) => entry.step.allowDeemed);
  if (deemed.length === 0) return;
  if (definition.financial) {
    add('financial', 'a financial template never allows a deemed outcome');
  }
  if (definition.deemedBasis === undefined) {
    add('deemedBasis', 'allowDeemed needs a deemedBasis of template or contract');
  }
}
