/** The ports the engine is built from. Both are the `WorkflowRegistry`; a test may replace them. */
export const WORKFLOW_MODULE_REGISTRY = Symbol('WORKFLOW_MODULE_REGISTRY');
export const WORKFLOW_ASSIGNEE_RESOLVER = Symbol('WORKFLOW_ASSIGNEE_RESOLVER');
export const WORKFLOW_SIGNATURE_VERIFIER = Symbol('WORKFLOW_SIGNATURE_VERIFIER');
