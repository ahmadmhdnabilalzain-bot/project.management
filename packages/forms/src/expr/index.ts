export type { BinaryOp, Node, ParsedExpr, Scalar, UnaryOp, Value } from './ast.js';
export { EXPR_ERROR_CODES, ExprError, type ExprErrorCode } from './errors.js';
export {
  createStepMeter,
  evaluate,
  evaluateCondition,
  type EvaluateOptions,
  type ExprEnv,
  type ExprLookup,
  type StepMeter,
} from './evaluate.js';
export { FUNCTION_NAMES } from './functions.js';
export {
  DEFAULT_EXPR_LIMITS,
  exprLimitsSchema,
  parseExprLimits,
  type ExprLimits,
} from './limits.js';
export { parse } from './parser.js';
export { collectRefs, orderByDependencies, type DependencyOrder, type RefUse } from './deps.js';
export { formatCivilDate, isCivilDate, parseCivilDate } from './civil-date.js';
export {
  checkExpr,
  describeType,
  resultFits,
  type ExprScope,
  type ExprType,
  type ScalarType,
} from './typecheck.js';
